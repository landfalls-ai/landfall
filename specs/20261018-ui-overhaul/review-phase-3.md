# Pre-merge review: Phase 3 (daily pages)

Branch `20261018-ui-overhaul-p3` at `a08a838b`, rebased on `origin/dev` `dafaadb9`. Two commits:
`77f6dd4e` (server-side open/closed filter and search) and `a08a838b` (Home, incident list, declare
dialog). Reviewed against spec US4 and FR-020 to FR-022, research R8, `contracts/api-query-params.md`,
`contracts/routes-and-aliases.md`, `review/agent-pages-org.md` and spec 639 FR-009/FR-010.

## What was run

| Check | Result |
|---|---|
| `jest` org-ui (71 suites, 773 tests) | pass |
| `jest` core-api `incident-list-filter.spec.ts` | pass |
| `jest` edge `org-pages.spec.tsx`, `proxy-allowlist.spec.ts` | pass |
| `jest` full: warroom-ui (156 suites, 1745 tests), web (22 suites, 259 tests), edge (95 suites, 1041 tests) | pass |
| `nx typecheck` org-ui, core-api, contracts, warroom-ui, web, edge | pass |
| `nx lint` org-ui (eslint; the others are placeholders) | pass |
| Integration `incidents-list.integration-spec.ts` (Docker) | all 3 tests pass, including the new open/closed/search/400 case. The suite still reports "failed to run": `NatsError: CONNECTION_DRAINING` thrown from `NatsEventBus.onModuleDestroy` during `afterAll` (`libs/events/src/nats-event-bus.ts:122`). Pre-existing teardown flake, unrelated to this change. |
| Prisma probe (read-only `findMany` with the generated client against the local DB) | `number: 2147483648` and `number: 99999999999` throw `PrismaClientUnknownRequestError` ("Unable to fit integer value into an INT4"); a 120-digit value throws `PrismaClientValidationError`. See finding 1. |
| Browser (Vite :5198 from this worktree, local API :3002 running older server code that ignores the new params; headless Chromium, harness user) | List: 24 rows, 14 fully visible at 1366x768, headers Title/Severity/Status/Age/Category/Source; first request is `/incidents?status=open`. Closed tab writes `&filter=closed`; typing writes `&q=pool` after the debounce with focus kept; 0 `pushState`, 2 `replaceState`. Reload keeps tab and search. Blank-row click, title click and Enter on the title each navigate to the room with exactly one history push. 390px: no horizontal overflow, two-line cards. Home: `h1` "Home", KPIs `OPEN 9 / MTTR 55h 57m / MTTA —`, first-run strip, no "More actions" menu, three panels. Dialog: `aria-label="Declare an incident"`, focus opens on the title input, typed title and description survive "Add details", Esc closes. After "Add details" the focused element is the dialog container (finding 3). Console: only 404s from the older API (`selfmon`, `practice/status`). |

Not run: `nx run edge:build` (electron-vite bundle; research R14 asks for it per phase, CI does not run
it) and the Playwright e2e suites (finding 2 is a static read of them).

## Findings

### 1. MUST-FIX. An all-digit search above 2,147,483,647 is a 500

`apps/core-api/src/incidents/incident-list-filter.ts:33`

```ts
and.push(/^\d+$/.test(q) ? { OR: [byTitle, { number: Number(q) }] } : byTitle);
```

`Incident.number` is a Prisma `Int` (INT4). Any digit string over 10 digits, or any value over
2,147,483,647, is passed straight to Prisma, which throws `PrismaClientUnknownRequestError` (not a
`KnownRequestError`, so `PrismaExceptionFilter` never sees it) or, above 2^63, a
`PrismaClientValidationError`. Both leave the handler as a 500. Verified with the generated client
against the local database.

Failure scenario: a responder pastes an order id or a timestamp-shaped number (`20261018123456`) into
"Search title or number". 300 ms later the list reads "Could not load your incidents." and the API logs
a 500 for a well-formed request. `q` allows 120 characters, so nothing upstream prevents it.

Fix: only add the number arm when the value fits the column, else search the title alone:

```ts
const n = /^\d{1,10}$/.test(q) ? Number(q) : NaN;
const byNumber = Number.isSafeInteger(n) && n <= 2_147_483_647 ? [{ number: n }] : [];
and.push(byNumber.length ? { OR: [byTitle, ...byNumber] } : byTitle);
```

Add a unit case (`q: '99999999999'` yields title-only) and one line in the integration test
(`q=99999999999` is a 200 with no rows). Update the contract's "when all digits" sentence.

### 2. SHOULD-FIX. Two Demo-sandbox e2e tests assert copy this branch removed

`apps/web/test/e2e/practice.e2e.ts:423` and `:432`

```ts
await expect(page.getByTestId('incidents-empty')).toContainText('No incidents yet.');
```

The list now opens on the Open view, whose empty state says "No open incidents"
(`libs/org-ui/src/features/org/IncidentsTab.tsx:322-326`); "No incidents yet" is the All view's. The
same file was updated for the row selector (`tr.ds-table-row`) but not these two assertions, so
"with no incidents, the empty state points at the demo" and "with the feature off ..." fail on the next
local run. The practice flow itself is intact: `practice-empty-prompt` still renders in the Open view
(`IncidentsTab.tsx:437`).

Fix: assert `'No open incidents'` in both tests (the stub returns an empty page for every view).

### 3. SHOULD-FIX. "Add details" drops keyboard focus

`libs/org-ui/src/features/org/DeclareIncidentDialog.tsx:161-184`

The button that reveals the description unmounts itself on click. Nothing moves focus to the textarea
that replaces it, so Radix's FocusScope falls back to the dialog container: confirmed in the browser
(`document.activeElement` is `div[aria-label="Declare an incident"]` right after the click). A keyboard
user presses Tab and lands on the title's InfoTip, then the title input, then Severity, before reaching
the field they just asked for; a screen reader announces the dialog again. `aria-expanded="false"` on a
button that disappears when expanded is also never read as `true`.

Fix: focus the textarea when it appears because of the button. Keep a `revealedByClick` flag (or a
ref) set in the onClick, and in the textarea's mount effect call `focus()` when it is set; leave focus
alone when `initial.description` opened it. Dropping `aria-expanded` (there is no persistent toggle) is
fine; a `aria-controls` pointing at the field id is not needed once focus moves.

### 4. SHOULD-FIX. The unclassified state is not announced (spec 639 FR-010)

`libs/org-ui/src/features/org/IncidentsTab.tsx:298`

```tsx
<span className="od-muted" title={UNCLASSIFIED_TITLE} aria-label="Unclassified">–</span>
```

`aria-label` on a `<span>` with no role is prohibited by ARIA 1.2 and ignored by VoiceOver and NVDA;
`title` is hover-only. A screen-reader user hears "dash" (or nothing) in the Category column, so the
three states FR-010 requires to be distinguishable collapse to two for them. The string-render test only
proves the attribute is present.

Fix: visually hidden text with the DataTable's own helper class:

```tsx
<span className="od-muted" title={UNCLASSIFIED_TITLE}>
  <span aria-hidden="true">–</span>
  <span className="ds-table-sr">Unclassified</span>
</span>
```

(`.ds-table-sr` is defined in `libs/warroom-ui/src/ds/components.css:495`.) Update the regex in
`IncidentsTab.test.tsx:385` accordingly.

### 5. SHOULD-FIX. The full date exists only in a hover tooltip on a non-focusable element

`libs/org-ui/src/features/org/IncidentsTab.tsx:281-285`

```tsx
<Tooltip content={new Date(i.createdAt).toLocaleString()}>
  <time className="od-inc-age" dateTime={i.createdAt}>{shortAge(i.createdAt)}</time>
</Tooltip>
```

Research R12 of this spec: "Tooltip names icon-only buttons only and never holds unique information."
Here the only human-readable full date is the tooltip, and `<time>` takes no focus, so keyboard and
screen-reader users get "1d" and nothing else (the `dateTime` attribute is not read aloud). The review
asked for "date => hover on age" for the pointer, which this does; it did not ask to drop it elsewhere.

Fix: keep the Tooltip for the pointer and add the full date as hidden text inside the `<time>`
(`<span className="ds-table-sr">, {full}</span>`), so the row header reads "1d, 18 Oct 2026 14:02" to a
screen reader. No new tab stop.

### 6. NOTE. `ListIncidentsQuerySchema` is shared with the postmortems list

`apps/core-api/src/postmortems/postmortems.controller.ts:29` validates `GET /o/:slug/postmortems` with
the same schema, so that route now accepts `status` and `q` and silently ignores both (it only passes
`limit` and `cursor` on). Harmless today, misleading to the next caller. Either apply
`incidentListWhere` there too or derive `ListPostmortemsQuerySchema = ListIncidentsQuerySchema.pick({
limit: true, cursor: true })`.

### 7. NOTE. Empty or whitespace `q` is a 400, not "no filter"

`libs/contracts/src/dto/incidents.ts:294`: `z.string().trim().min(1)`. `?q=` and `?q=%20` are rejected.
The web client never sends them (`listIncidents` only sets `q` when the trimmed text is non-empty,
`libs/warroom-ui/src/api/incidents.ts:168`), so no user path reaches it; a hand-edited or
tool-constructed address does. `.transform((s) => s || undefined)` would make it lenient.

### 8. NOTE. Search input has no length cap

`IncidentsTab.tsx:408`. The server rejects `q` over 120 characters; a long paste shows "Could not load
your incidents." for the whole list rather than being clipped. `maxLength={120}` on the input is enough.

### 9. NOTE. Row click reimplements what `DataTable.onRowClick` provides

`IncidentsTab.tsx:381-390` walks to the `<tr>` and clicks `a.od-inc-link`. The reason not to use
`DataTable.onRowClick` is real: it wraps the first cell in a `<button>`, and this cell holds two links
(title, entity), which would nest interactive content. Behaviour is correct (verified: one history push
for blank-row, title and keyboard activation), but the comment should say why the table's own prop was
not used, and `.od-inc .ds-table-row { cursor: pointer }` in `org.css` duplicates what
`ds-table-row--clickable` is for.

### 10. NOTE. Review sketch and R8 disagree on `archived`; R8 wins

`review/agent-pages-org.md` ("archived only under All") versus research R8 and
`ENDED_INCIDENT_STATUSES` (`libs/contracts/src/dto/incidents.ts:269`), which put `archived` in the Closed
view. The implementation follows R8, which is the later and reasoned decision; the review document
should be annotated so nobody "fixes" it back.

### 11. NOTE. `Tabs` as a filter: `role="tab"` without `aria-controls`

`IncidentsTab.tsx:400-407`. Three tabs that filter one table, no `idPrefix`, so no `aria-controls`. Pass
`idPrefix="od-inc"` and give the table region `id={tabPanelId('od-inc', filter)}` (or use `role="radiogroup"`
semantics in a later DS pass). Not blocking.

### 12. NOTE. Edge panel persists the search as its last destination

In the panel the address effect (`IncidentsTab.tsx:355-359`) goes through `patchQuery`
(`apps/edge/src/panel/ui/App.tsx:412`), which calls `writeLastDestination`. The next launch re-opens
Incidents with the last filter and search. The input shows the text, so it is explainable, but it is new
behaviour the Edge record should mention. The query string itself passes the daemon proxy: rows match
the pathname only (`proxy-allowlist.ts:31`) and `proxy-verbs.ts:139-140` forwards `?status=...&q=...`.

### 13. NOTE. Docs page still describes the old Home

`apps/docs/src/pages/Edge.tsx:231` alt text: "a Replay the guided demo card, blurred metric tiles and
breakdowns". The screenshot and its alt text need a retake once this ships (docs-only PR).

### 14. NOTE. CLI follow-up

`external/landfall-cli/internal/client/orgreads.go:115` still lists with `?limit=` and filters open rooms
client-side for `landfall incidents`. It can pass `status=open` once this is deployed (landfall-cli
follow-up, not blocking; no regression since the parameter is optional).

## Checked and found sound

- Tenant isolation: `incidentListWhere` keeps `tenantId` top-level and puts the view and search under
  `AND`; the cursor stays `number < cursor`; `withTenant` is unchanged. Unit test pins the shape.
- Paging with filters: the filter is in the same `where`, ordering is `number desc`, `take: limit + 1`,
  `nextCursor` from the filtered page. No skipped or repeated rows across pages within a view; each
  view has its own cursor because `filter` and `q` are in the query key.
- Case-insensitivity: `equals ... mode: 'insensitive'` server-side; `isEndedIncidentStatus` lower-cases;
  `statusLook` lower-cases; integration test covers `resolved`.
- Validation: `status=bogus` is a 400 (integration test); `limit`/`cursor` unchanged.
- No-param callers: overview service, GitHub repo mapping, `useContextEntities`, the Edge daemon client,
  the Go CLI and every e2e stub send no `status`/`q`; the schema is additive and non-strict (the older
  server on :3002 ignored `status=open` and returned 200). `ENDED_INCIDENT_STATUSES` equals the room
  clock's list (`incidentEnd.ts`) and org-metrics' `DEFAULT_RESOLVED_STATUSES` plus `archived`, and
  org-metrics itself treats `archived` as not open (`metrics.ts:113`), so Home's Open, the Closed view
  and the clock agree. `resolvedStatuses` is never customised outside org-metrics.
- Home: MTTR, MTTA and Open read the same `metrics` fields through `fmtDuration` as before; the
  exclusion count is still the real number (`exclusionNoteText`); `isOpenIncident` moved from a
  substring regex to the shared list (fixes "unresolved" reading as settled). Guided demo: `unknown`
  shows nothing, `first-run` and `in-progress` show the strip, `finished` shows only the "More actions"
  entry; `overviewExtra` suppresses both the strip and the read. Error from `startDemo` surfaces in a
  `Notice`.
- List: URL state via `readQuery`/`writeQuery` in both hosts (web `replaceState`, Edge destination
  patch); `['org-incidents', slug, filter, q]` keeps the two-part prefix the Demo sandbox invalidates
  (`apps/web/src/features/practice/keys.ts:12`, used only with `invalidateQueries`); 300 ms debounce;
  `keepPreviousData` keeps rows while a view loads; `CategoryBadge` shows "Suggested: X" versus "X";
  Self-monitoring and Demo badges kept; banners one line each with the InfoTip; `DeclareIncidentButton`
  has no remaining importer (only a comment in `incident-events.ts:148`).
- Declare dialog: `declareInput` rules unchanged apart from the shorter empty-name copy; `Field` wires
  `id`/`htmlFor`/`aria-required`; `Modal` takes the node title with `label`, so the InfoTip is not part
  of the dialog name; typed description is never hidden again.
- Tests: the suites assert the new copy and the absence of the old; the string-render convention is
  kept; no unit test references removed copy. The only stale assertions are the two e2e lines in
  finding 2.

## Verdict

Not mergeable as is. One server defect (finding 1: a plausible search string returns a 500, and the
Prisma filter cannot catch it) must be fixed first; it is a three-line change with a test. Findings 2
to 5 should land in the same PR: two e2e assertions on removed copy, and three accessibility gaps the
string-render tests cannot see (focus after "Add details", the unannounced Unclassified state, the
hover-only full date), each a few lines. Everything else is a note. With 1 to 5 addressed, and
`nx run edge:build` run once locally as research R14 asks, this phase is ready to merge.

## Disposition

Fixes are in the commit `fix(incidents): phase 3 review fixes` on this branch. One line per finding.

1. Fixed. `apps/core-api/src/incidents/incident-list-filter.ts`: the number arm is added only when the digits are a safe integer from 0 to 2,147,483,647. Unit cases in `incident-list-filter.spec.ts` (the INT4 maximum keeps the arm; 2147483648, 11 digits and 20 digits give the title arm alone). `incidents-list.integration-spec.ts` requests `q=99999999999` and expects a 200 with no rows. `contracts/api-query-params.md` updated.
2. Fixed. `apps/web/test/e2e/practice.e2e.ts`: both assertions now expect `No open incidents`, the Open view's empty state.
3. Fixed. `libs/org-ui/src/features/org/DeclareIncidentDialog.tsx`: a ref and an effect focus the revealed textarea when "Add details" was clicked; a description handed in through `initial` leaves focus on the name. `aria-expanded` is dropped (the button is not a toggle). Not unit-tested for focus itself: `renderToStaticMarkup` runs no effects and the suite has no jsdom; the test asserts the button carries no `aria-expanded`.
4. Fixed. `libs/org-ui/src/features/org/IncidentsTab.tsx`: the Unclassified cell renders a hidden dash and `ds-table-sr` text "Unclassified"; `IncidentsTab.test.tsx` updated.
5. Fixed. `IncidentsTab.tsx`: the Age cell keeps the Tooltip and `dateTime`, and adds the full date as `ds-table-sr` text inside the `<time>`; two tests in `IncidentsTab.test.tsx`.
6. Recorded, not changed. `GET /o/:slug/postmortems` accepts and ignores `status` and `q`. Harmless today; deriving a narrower schema is a separate small change.
7. Fixed. `libs/contracts/src/dto/incidents.ts`: `q` is trimmed and an empty result becomes undefined, so `q=` and `q=%20` list normally. New `libs/contracts/test/list-incidents-query.spec.ts`; the integration test also requests both.
8. Fixed. `IncidentsTab.tsx`: `maxLength={INCIDENT_SEARCH_MAX}` (120, the server limit) on the search input, and an over-long `q` read from the address is clipped to it. Test added.
9. Partly done. A comment on `onRowClick` now says why `DataTable.onRowClick` is not used (it wraps the first cell in a button and this cell holds two links). The `.od-inc .ds-table-row { cursor: pointer }` rule in `org.css` stays: `ds-table-row--clickable` belongs to that same prop, so it cannot be used here.
10. Annotated, no code change. Archived counts as Closed. Research R8 and `ENDED_INCIDENT_STATUSES` win over the "archived only under All" wording in `review/agent-pages-org.md`; do not change it back.
11. Deferred. Three segmented tabs that filter one table, without `aria-controls`. A later design-system pass (a radiogroup or `idPrefix` panels) is the right place; not blocking.
12. Recorded. In the Edge panel the search and view persist as the last destination (`patchQuery` writes it). The Edge verification record should mention it; no code change.
13. Deferred. The Edge docs screenshot and its alt text need a retake once this ships, in a docs-only PR.
14. Deferred. The `landfall incidents` change (pass `status=open`) is a follow-up PR in `landfalls-ai/landfall-cli`, after this is deployed. The parameter is optional, so nothing regresses.
