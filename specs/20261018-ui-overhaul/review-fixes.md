# Pre-merge review: the follow-up fix set (`a76a8ed8`, branch `20261018-ui-overhaul-review-fixes`)

Reviewed 2026-10-18 against `origin/dev...HEAD` (235 files, +5002/-1045) in the worktree
`landfall-worktrees/20261018-ui-overhaul-review-fixes`. Read-only on source; this file is the only
write. Each finding names what was checked, not what the commit message says.

## Findings

### 1. SHOULD-FIX: the second brain's list and map still name a subject by two different rules

`libs/org-ui/src/features/grandbo/mindmap.ts:68` (`subjectLabel`, the Map) tests
`/^incident-[0-9a-f-]{8,}/i` and requires a source incident; `:75` and `:118` (`listGroupLabel`, the
List) test `MACHINE_SUBJECT_KEY = /^(incident|hypothesis-seq)-/i` with no hex requirement. The case
PR #2399 blocked on (a hand-named `other` thought that later gains a source incident) is fixed and
tested (`mindmap.test.ts`, "a name a person chose keeps its own name once an incident backs it"), but
the two predicates are not the same predicate, so the same class of disagreement survives at the
edges:

- A person files a thought as `{ subjectType: 'other', subjectKey: 'incident-review' }` and an
  incident later backs it. The List heads it "Landfall 166" (machine-key branch), the Map calls it
  "incident-review". Same disagreement as #2399, one letter of key away.
- `hypothesis-seq-*` is in the List's machine-key set and not in the Map's. No producer of that key
  exists in `apps/` or `libs/` today (only `incident-<uuid>` is made, `libs/org-memory/src/subject.ts:121`,
  `apps/core-api/src/org-memory/org-learning.service.ts:264`), so this half is latent.

Fix: one exported predicate used by both, for example `isMachineSubjectKey(key)` =
`/^incident-[0-9a-f-]{8,}/i.test(key) || /^hypothesis-seq-\d+$/i.test(key)`, with `subjectLabel` and
`listGroupLabel` both calling it, and the test file asserting the two functions agree on
`incident-review`, `incident-<uuid>`, `hypothesis-seq-27` and `release-process`, with and without a
source.

### 2. NOTE: the email tokens comment states one contrast ratio wrongly

`libs/email-templates/src/tokens.ts:76` says `PAPER_MUTED`, `FOOTER_MUTED` and `FOOTER_FAINT` are
"13.4, 9.8 and 6.2 to 1" against `DEEP_SEA`. Recomputed (WCAG 2.x, same formula the spec uses):
`#dcdcdc` 13.43, `#b9b9b9` 9.39, `#959595` 6.15. The middle figure is 9.4, not 9.8. Every pair is far
above 4.5, so nothing ships wrong; the comment should say 9.4. (`INK_MUTED` on white 6.90, on `SKY`
6.61; `PAPER` on `WARN` 6.10, matching the "6.1" claim; `FOAM` on the band 13.05; `STORM` on white
5.92; `ALL_CLEAR` on white 5.07.)

### 3. NOTE: three of the "storm to shore" names now mean something other than their word

`tokens.ts:24-27, 36-41`: `DEEP_SEA`, `OPEN_WATER`, `CURRENT`, `SIGNAL` and `SHORE` are all `#141414`;
`WATCH` is `#ffffff` (marketing's focus ring), and the amber the stale-integration button needs is the
new `WARN`. Two consequences worth a glance before someone reaches for a token by name:

- `WATCH` as text on any light surface would be invisible. It is used nowhere now (grep of
  `libs/email-templates/src`), so this is a hazard, not a defect. A one-line comment on `WATCH`
  ("white; not an amber, use `WARN`") or removing it would close it.
- The story strip's two cards (`layout.ts:104-116`, `DEEP_SEA` and `SHORE`) and the resolved email's
  hero (`incident-resolved.ts:122`, `SHORE`) are now the same colour as every other dark band. That is
  what a monochrome palette means, and the two cards still differ by their text; recorded so nobody
  reads it as a regression.
- `a { color: SIGNAL }` (`layout.ts:188`) makes body links the same colour as body text. They stay
  distinguishable by the underline (the fallback link sets it explicitly; the rest rely on the
  client's default), which is the app's own convention.

`test/tokens.spec.ts` is a real check, not one bent to pass: it follows every `var(--x)` through the
marketing file into `libs/warroom-ui/src/ds/tokens.css`, compares each brand constant with the hex it
ends at, derives the three dimmed greys by blending over `DEEP_SEA`, asserts a 4.5:1 floor over the
pairs the layout actually draws, and sanity-checks its own contrast function (21:1, 1:1, and the app's
documented 4.74 for `--t3`). It passed in the affected run.

### 4. NOTE: the room's search hides on the stream's emptiness, which is narrower than what search covers

`RoomPanel.tsx:481` passes `searchable={!streamEmpty || feedSubTab !== 'all'}`; `streamEmpty` is
`foldChat(...).empty` (`ChatStream.tsx:146`): nothing in the stream but the declaration line and no
widget being built. The server's search (`apps/core-api/src/edge/room-state.port.ts:67`,
`searchSnippet`) matches any event's `text`, `statement` or `description`, plus artifact filenames. For
every case I could construct the two agree: a chat line, a finding, an artifact and an agent step each
make a stream row. The one gap is an attachment with a description pinned before anyone has spoken
(`context.attached` is a ledger item, not a stream row): search would find it and the bar offers no
search. It is a capability one message away, never lost, and the trade is the empty room's control
count (SC-005). Fine as is; noted because the two definitions can drift apart later.

### 5. NOTE: a muted microphone is two taps from the bar, and the Send button is invisible to assistive technology until there is text

Both are deliberate and both keep the capability reachable; recorded because the brief asked.

- Voice: `CrewFilter.tsx:82-96` (`micOnBar`) draws the microphone only while unmuted or while someone
  speaks. Otherwise joining, muting and unmuting are the "Voice" row of the People popover
  (`RoomBar.tsx:433-440`, `voiceAction`), a `<button>` inside a `role="dialog"` popover, so keyboard
  and touch reach it; the People button is always on the bar (`RoomBar.tsx:678-690`). The demo tools
  that clicked the old bar button were updated (`demos/recording/voice/sync_mics.py`,
  `libs/diagnosis-agent/local-harness/voice/browser.ts`).
- Send: `Composer.tsx:792` sets `hidden` until `hasContent`; `warroom.css:1151` keeps the space
  (`display: grid; visibility: hidden`). Enter still calls `submit` from the textarea's key handler
  (unchanged), and the button appears on the first character, so a screen-reader user who types finds
  it. A user who only wants to send an attachment with no text: `hasContent` counts attachments and
  uploads, so the button is drawn then too.

### 6. NOTE: Edge publishes `--rail-width` only while the rail is mounted

`apps/edge/src/panel/ui/NavRail.tsx:129-131` writes `--rail-width` on `<html>` from a layout effect;
nothing clears it when the rail unmounts (sign-in and onboarding views). The room is never shown in
those views, and the next mount rewrites it, so this has no visible effect. The arithmetic is right:
`contentLeft` = 24 px panel padding + 56/196 px rail (`rail-width.ts:40-42`), which is where the page
and the fixed `.wr-root` start.

## Verified and fine

Security and audit

- `auditWhere` (`apps/core-api/src/audit/audit-query.service.ts:51-76`): the tenant predicate stays
  the first key of the top-level `where`; `routine=hide` adds `OR [targetId null, outcome denied,
  NOT(suffixes)]` and nothing else; with no `routine` the object is unchanged (`audit-where.spec.ts`
  first case pins `{ tenantId, outcome }`). `AuditOutcome` is binary (`allowed`/`denied`,
  `schema.prisma:55`) and the interceptor maps a thrown request to `denied`
  (`audit.interceptor.ts:218`), so the carve-out covers refusals and failures alike. Combined with
  `outcome=allowed` the denied alternative is unsatisfiable, so allowed routine rows are still hidden;
  combined with `outcome=denied` every refusal shows. The new unit test evaluates the generated
  `where` against rows rather than its shape; the integration suite seeds denied rows on three routine
  paths plus one the interceptor itself records (a 400 on a presence heartbeat) and asserts they
  survive `hide` on the list, the paged cursor and the export. Ran it: 11/11 pass.
- `/widget-data` suffix: the only route ending so is `POST /widget-data`
  (`widget-data.controller.ts:32,47`); the contract records that today its interceptor row carries no
  tenant, so the suffix is forward-looking and hides nothing in any organization's log now.
- `ListPostmortemsQuerySchema` (`libs/contracts/src/dto/postmortems.ts`) is `ListIncidentsQuerySchema
  .pick({ limit, cursor })`, not strict; the controller reads only those two; the unit test pins the
  bounds and that `status`/`q` are dropped, not rejected. Guards on the controller are unchanged.
- `LANDFALL_CONTACT_EMAIL` (`libs/contracts/src/contact.ts`) is read by `ENTITLEMENT_MESSAGES`,
  `MEMBER_LIMIT_REACHED_MESSAGE` (server, `invitations.service.ts:65`), its org-ui mirror
  (`api/invitations.ts:47`) and `SCIM_NOT_TURNED_ON` (`ScimSettings.tsx:47`). The SCIM and
  member-limit sentences are character-identical server and client; the SSO message has no client
  copy. `planLanguage.test.tsx` still asserts the literal sentences, so a change to the constant that
  broke identity would fail there. No other `jhonny@landfalls.ai` literal remains in product code
  (the rest are test fixtures and the marketing/privacy config the constant's comment points at).
- Nothing touches suggest-only remediation, the comms approval gate (`CommsPage` is not in the diff),
  credentials or tenant scoping. The e2e `suggest-only.e2e.ts` change is an expectation widened to the
  full suggestion title, not a behaviour change.

War room

- Empty-room control reduction: `emptyRoom.controls.test.tsx` renders the real header, strip, pane
  switch, bar and composer and asserts the exact control list, 15 names at 984 px and 14 at 390 px,
  and that search and the full composer return with the first message. The `⋯` filter menu exists only
  with someone to filter to (`roomBarMenuItems`, `canFilter: roster.length > 1 || summary.length > 0`),
  and the removed "Hide the filter" branch was unreachable (phase-2 finding 11). The composer's InfoTip
  moved into the Beacon popover (`BEACON_ADDRESSING_TIP`), so the sentence is still one tap away.
- `useLiveWidgets.liveCount` is now `ids.length` regardless of Live. Consumers: `CanvasToolbar`
  (returns null at 0, which is the "Live off removed the switch" bug being fixed; the chip itself says
  "not live"), and both hosts' `toolbarShown={liveCount > 0}`. Nothing else reads it; auto-refresh
  is driven by `inCycle`/`live` inside the hook, not by `liveCount`.
- Canvas menu into the pane switch: `canvasMenuPlacement` is pure and tested
  (`CanvasPanel.placement.test.tsx`); the publishing effect keys on what the menu says and its cleanup
  clears the store, so flipping back to the strip (a widget goes live) or unmounting leaves no stale
  menu; `menuInMore` is false for a sub-investigation; the More items are `<button>`s with `disabled`
  honoured (`MenuItemSpec.disabled` exists). `mainWallItems` moved above its first use; typecheck would
  have caught a use-before-declare and did not.
- `paneOnRoute`/`paneOnLoad` (`roomLayout.ts:64-101`) reproduce the previous hook branch for branch,
  plus `chosenByPerson`; `choosePane` sets `roomPaneChosen`, `resetPaneChoice` runs before the route
  decision on a room change, so a tap before the events arrive is kept and the next room starts
  fresh. `MORE_VIEWS` now drives the pane switch (closes PR #2398's DRY note).
- `foldChat` computes the fold once in `RoomPanel` and hands it to `ChatStream`; both read `subTab`
  from the same store in the same render, so the fold and the stream cannot disagree. `useStableSet`
  compares membership and returns the previous instance, which is what makes the memo key honest.
  `isStreamEmpty` stays as a wrapper for its other callers.
- `CategoryBadge compact` at `full` density: the suggestion's "?" is visible and "Suggested:" is in
  the accessible name (`.wr-cat-sr`, `warroom.css:157`), so the chip is not tooltip-only.
- `BusinessImpactPanelBody` returns null for a body without `impact` and tolerates missing
  `entries`/`myReports`; the e2e stubs now answer the route with 404 (feature off) instead of `{}`,
  which is what crashed the room.

Escape layering

- `isInsideInnerLayer(target, layer)` returns true only for a marked layer that is inside the Radix
  content and is not the content itself; with no element it keeps the old behaviour. `Modal`, `Drawer`
  and `Popover` now pass their content ref (Popover merges it with the caller's `contentRef`). None of
  the three portals its content, and the ds `Menu` renders in place, so `contains` is a sound test.
  The marked hand-rolled layers (`SidePanel`, `ResolveControl`, `SeverityControl`,
  `CategoryOverrideControl`) are either around a Radix layer (now correctly ignored: the tip closes,
  the panel stays) or inside one (the pill popover's Resolve line: still yielded to). `layers.test.ts`
  covers both with a small tree stand-in.

Settings, on-call, integrations

- Provider detail keyed by provider (`IntegrationsPanel.tsx:271,284`), so typed values no longer
  carry across providers; `initialAreaWidth()` reads `window.innerWidth` on first paint.
- On-call confirms wait on `mutateAsync` and keep a failure in the dialog (`useConfirmedAction`);
  `archivePolicyM`/`deleteRuleM`/`grantAutoM` errors were removed from the page-level notice at the
  same time, so no error shows twice. The archive question captures the schedule's id and name when it
  opens. `useFocusAfterRemoval` indexes the trigger list in draw order; for routing rules the
  catch-all is drawn last and has no menu, so the index is right. `ArchitectureSourcesView`'s remove
  is `mutateAsync` and rejects, so its new catch shows the reason.
- `linkTabClick` calls `onChange` only on a plain left click; `IncidentsTab` gives its segmented tabs
  `aria-controls` to one `role="tabpanel"`; `Modal.description` renders as Radix `Dialog.Description`
  and `ConfirmDialog` uses it instead of rewriting `aria-describedby`. `WorkflowSettings` keeps the
  stage body in the DOM (`.ss-stage-body` has no author `display`, so `hidden` holds) and shows the
  operation's description as text. `SortableList` hands dnd-kit a null transition under reduced
  motion and the stylesheet repeats it.
- SCIM, domains, guest access and the chat-question grace field say "Could not load" with a Retry
  instead of "Not turned on"/"None"/a default value; "Claim this domain" and "Enable SCIM" are
  outline buttons so the identity provider's next step is the one primary.
- Members: "Invite again" for an expired invitation prefills the address (`row.name` is the email
  for an invitation row, `membersModel.ts:60`) and role; a plausibility check replaces the native
  `type=email` validation the non-native submit skipped.

Edge

- `resolveRailExpanded`: a saved choice wins; otherwise labels from 1280 px, in a room from 1600 px.
  At the default 1160 px window the rail is icons and the page gets 1080 px, above
  `SETTINGS_NAV_COLLAPSE_PX` (960), and `rail-width.spec.ts` sweeps 1100 to 2560. Org pages drop the
  panel's right padding and the shell gap (`edge-panel--flush`, `edge-shell--flush`); rooms and
  Edge-only pages keep theirs. `test/rail-width.spec.ts` imports `DEFAULT_WINDOW_WIDTH` from
  `src/panel/main.ts`, whose Electron bootstrap is inside `bootstrapPanel()`, so the import has no
  side effect; the edge suite passed. `edge:build` passes.

Docs

- Opened `edge/home.jpg`, `edge/incident.jpg`, `mcp-server/integrations-list.jpg`,
  `second-brain/wiki-lesson.jpg`, `second-brain/connect-dialog.jpg`, `identity/sso-okta.jpg`,
  `datadog/connect-panel.jpg`, `widgets/info-panel.png`: every name, address and id is example data
  (Acme, docs.review@example.test, Docs Demo, acme.okta.com, `0oa1example2client3id`,
  `123456789012`, `https://api.landfalls.ai/o/acme/mcp`). Alt text and captions describe what the
  pictures show (four tabs, the room bar, the Connect dialog's tabs, Sign-in and SSO, the Use
  elsewhere menu); the prose drops the Status tab, the Marketplace tab and the five-view second brain,
  which match the product. `docs:build` passes.

e2e

- Each stub change matches a UI change already shipped: the composer's accessible name, the ledger's
  counts moving to chips (T045), the postmortem opening on Summary, the pane switch replacing the
  bottom bar under 720 px, the window select inside the time chip, the audit row's raw action behind a
  `<details>`, and 404s for routes whose hooks read a 404 as "feature off". The `canvas-polish` width
  assertion is loosened from equality to within 6 px with the stated reason (compact tightens the
  wall gap); the invariant it protects, a resized card not taking the extra column, is still asserted
  through `data-custom-h` and the bump counts. I did not run the Playwright suite.

## What was run (all from the worktree)

- `NX_DAEMON=false NX_DB_CACHE=false pnpm nx affected -t lint typecheck test --base=origin/dev --outputStyle=static`:
  11 projects (core-api, docs, edge, web, contracts, org-ui, diagnosis-agent, email-templates, comms,
  integrations, warroom-ui), 383 suites, 4147 tests, all green.
- `pnpm nx run edge:build` and `pnpm nx run docs:build`: both green.
- `NODE_OPTIONS=--max-old-space-size=8192 pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand apps/core-api/test/integration/audit.integration-spec.ts`
  (Testcontainers): 11/11, including "never hides a refusal".
- A small Node script recomputing the WCAG contrast of the email token pairs (finding 2).
- Opened eight of the thirty replaced docs pictures.
- Not run: the Playwright e2e suite, a live browser check (no local API was started).

## Verdict

**Merge.** Nothing in the diff weakens audit, tenant scoping, the comms gate or suggest-only; the
audit filter change is the right one and is pinned by a unit test that evaluates the predicate and an
integration test that ran green here. No capability of the war room became unreachable. Finding 1 is
the one thing I would fix before or straight after merging, since it is the same disagreement PR #2399
blocked on at a different key; findings 2 to 6 are notes.

## Disposition

1. Fixed. One exported test, `isMachineSubjectKey` in `mindmap.ts`, decides for both the map (`subjectLabel`) and the list (`listGroupLabel`): `incident-<hex id>` or `hypothesis-seq-<n>`. A hand-typed `incident-review` keeps its own name in both. `mindmap.test.ts` checks the four keys with and without a source incident.
- Note on the contrast comment: fixed to 9.4:1 (`tokens.ts`).
- Note on `WATCH`: kept, because it mirrors the marketing `--watch` token the test compares; a comment says it is not a warning colour and cautions use `WARN`.
- Note on Edge `--rail-width`: the rail now clears it on unmount (`NavRail.tsx`).
- Notes on monochrome story cards, the search trigger and the two-tap microphone: recorded as intended (the palette follows #2391; search returns with the first chat item; the microphone is reachable by keyboard and touch in the People popover and returns to the bar once unmuted or when someone speaks).
