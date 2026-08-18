# Research: Grandbo Context Lake Explorer

Every decision below was checked against the actual source in this worktree (`git log` HEAD `a03df30`,
`origin/dev`), not re-derived from feature 054's spec/plan alone, per the operator's explicit instruction to
treat specs 079-118 and the live code as ground truth alongside 054.

## R1 — The diagnosis agent's runtime is a separate ESM module, loaded dynamically

**Decision**: All Story 4 tool-wiring work happens in `libs/diagnosis-agent/src/{tools.mjs,runner.mjs}`
(plain ESM `@strands-agents/sdk` code), not in `apps/core-api/src/diagnosis/diagnosis.service.ts` itself.
`diagnosis.service.ts` only builds the `ports` object and calls `loadDiagnosisEngine()` (`esm-loader.ts`) to
get `runInvestigation` — it never talks to the model directly.

**Rationale**: `diagnosis.service.ts:1-4`'s own header states this explicitly ("the agent is the ESM Strands
lib, loaded via a native dynamic import; its tool ports are bound here"). Confirmed structurally:
`buildTools(ctx, ports)` in `tools.mjs` is what turns a `ports.*` object into `tool()` definitions the model
can actually call — `ports` alone reaching `runInvestigation` guarantees nothing is callable.

**Alternatives considered**: None — this is how the existing 8 tools already work; Story 4 reuses the exact
same mechanism rather than inventing a second one.

## R2 — Tenant isolation for the new table/columns: reuse 054's exact RLS shape

**Decision**: `org_memory_citations` is `FORCE ROW LEVEL SECURITY` with the identical
`tenant_id = current_setting('app.tenant_id', true)::uuid` policy `org_memory_events`/`voice_recordings`
already use (`libs/persistence/prisma/migrations/0030_org_memory/migration.sql`), and every read/write goes
through `withTenant()` (`@landfall/persistence`) exactly as `org-memory.repository.ts` already does — never a
bare Prisma call.

**Rationale**: Constitution II + this codebase's own established precedent (0027, 0030, and 0040's
`context_append_idempotency`, which the same research doc for CXI cites as "mirroring
`voice_recordings`'/`org_memory_events`'s existing shape exactly ... copy their policy SQL, don't re-derive
it"). No new isolation model to invent or get wrong.

**Alternatives considered**: A `citedIncidentIds: string[]` denormalized array column on `OrgMemoryEntry`
itself (mirroring `sourceIncidentIds`) — rejected: a citation needs its own `citedAt` timestamp per
(entry, incident) pair for SC-005 ("visible within the same session the citation occurred"), and multiple
citations of the same entry across different incidents need to each be individually addressable/auditable,
which an array-of-ids column cannot express. A small dedicated table costs one migration and mirrors how this
codebase already prefers a new small table over widening a shared/denormalized column for a narrowly-scoped
concern (CXI's own R84 rejected exactly the opposite shortcut for an unrelated idempotency concern, same
reasoning). A second alternative — appending a `memory.entry.cited` row to the existing `org_memory_events`
log instead of a new table — was also considered and rejected; see R16 (senior review S8) for why (per-entry
`seq` contention on a fact that has no revision semantics).

## R3 — Citation write/read surface: extend the existing org-memory controllers, no new controller class

**Decision**: `OrgMemoryReadService` gains `getCitations(tenantId, entryId): Promise<Citation[]>`, called from
`OrgMemoryAdminController.list()`/a new `:entryId` detail route — folded into the existing
`org-memory-admin.controller.ts` and `org-memory-summary.controller.ts` rather than a third controller file.
The write side is `OrgMemoryRepository.recordCitation(tenantId, entryId, incidentId)`, called from
`diagnosis.service.ts`'s new `ports.orgMemory.cite` callback (see R4), never from an HTTP route — a citation is
written only as a side effect of the diagnosis agent actually calling its org-memory tool, not through any
client-reachable endpoint.

**Rationale**: Matches this module's existing pattern of one controller per access pattern
(`OrgMemoryAdminController` = admin mutation, `OrgMemoryIncidentHistoryController`/`OrgMemorySummaryController`
= read surfaces) rather than introducing a fourth controller for a single new read method — `org-memory.module.ts`
already documents `OrgMemoryReadService` as "the one read seam" every consumer shares; citations are read
through that same seam.

**Alternatives considered**: A client-writable "mark as cited" admin action — rejected outright: FR-016
requires citations to never be fabricated/placeholder, and a human-writable citation would immediately
undermine that; citations must be exclusively system-authored from an actual agent tool call.

## R4 — Story 4's real prerequisite: org memory is not wired into the live agent's tool set (verified, not assumed)

**Finding**: `apps/core-api/src/diagnosis/diagnosis.service.ts:380-395` builds `ports.orgMemory.query`, and the
054 spec (Story 2, FR-007) describes the investigating agent as able to call it. But
`libs/diagnosis-agent/src/tools.mjs`'s `buildTools()` — the function that actually turns `ports.*` into
model-callable `tool()` objects passed to `new Agent({ tools: buildTools(ctx, ports), ... })`
(`runner.mjs:20`) — never references `ports.orgMemory` anywhere, and its own `TOOL_NAMES` export (the
"authoritative inventory", per its own header comment) lists exactly 8 tools, none of them org-memory-related.
`libs/diagnosis-agent/test/tools.test.mjs:73-74` asserts `buildTools()`'s actual output matches `TOOL_NAMES`
exactly — this is not a stale doc comment, it is a test-enforced closed set. `SYSTEM_PROMPT`
(`system-prompt.mjs`) never mentions org memory either. **The live Strands diagnosis agent cannot call org
memory today, at all** — the port is built and threaded through for nothing.

**Decision**: This epic fixes it, as a precondition of Story 4 (FR-015) ever producing a real citation. Add
one new tool, `query_org_memory`, to `buildTools()`/`TOOL_NAMES`:

```js
const query_org_memory = tool({
  name: 'query_org_memory',
  description:
    "Look up this organization's own institutional memory (prior incidents' corroborated findings) for a " +
    'topic. Best-effort — absence or failure means nothing is on record, never an error. If you incorporate ' +
    'a returned entry into your findings or hypothesis, you are citing it: that is recorded automatically.',
  inputSchema: z.object({ topic: z.string() }),
  callback: async (i) => {
    const r = await ports.orgMemory.query(ctx, i.topic); // existing best-effort/timeout-wrapped port, unchanged
    return JSON.stringify(r);
  },
});
```

`ports.orgMemory.query` in `diagnosis.service.ts` is extended to append an `org_memory_citations` row (via
`OrgMemoryRepository.recordCitation`) for every entry it returns a non-empty match for — i.e., "cited" is
operationally defined as **the diagnosis agent actually invoked `query_org_memory` and the query matched this
entry**, not a deeper parse of whether the model's final prose mentions it.

**Rationale for that operational definition** (this is a real, load-bearing scope decision, called out rather
than hidden): the codebase has no existing mechanism that inspects a Strands agent's final output text for
which specific tool-result items it "used" versus merely saw — `post_finding`/`raise_hypothesis` accept free
text + a `resource` string (an already-scoped telemetry resource identifier), not a memory-entry id, and nothing
in this codebase's LLM-output handling does the kind of citation-extraction that would be needed to know
precisely. Recording a citation at the tool-call boundary (query issued, entry matched) is: (a) honest — it
never fabricates a citation that didn't happen, satisfying FR-016; (b) consistent with how this same agent
already treats a tool call as the unit of provenance everywhere else (`post_finding` requires a real queried
`resource`; `read_room_activity`'s results are similarly "returned", not further parsed); (c) small — no new
LLM-output-parsing surface to build, test, or get wrong. The gap this leaves (a query that matched but whose
result the model's final answer silently ignored still counts as "cited") is recorded as an accepted edge case
in spec.md's Edge Cases, not swept under the rug.

**Alternatives considered**:
1. *Require the model to explicitly declare which entry id it used, via a second tool
   (`cite_org_memory(entryId)`)* — more precise, but adds a write-shaped tool the model must remember to call
   correctly, doubles the surface a prompt-injection style attack in returned memory content could target
   (the tool result is untrusted-ish org content, same caution `read_room_activity`'s own docstring already
   applies to staged rows), and there's no existing precedent in this codebase for a model self-attesting
   which of its own tool results it "really" used. Rejected for this increment; `query_org_memory`'s docstring
   can be tightened later if query-time recording proves too coarse in practice — noted as a follow-up, not a
   blocker.
2. *Leave `ports.orgMemory` unwired and scope Story 4 to source-incident backlinks only, dropping "cited in"
   entirely* — rejected: FR-015 is an explicit part of the epic (task 3170319150's whole point is "show what
   it has actually influenced"); shipping a Story 4 that can never show anything because the underlying agent
   capability was silently dead would repeat exactly the kind of confidently-wrong, unverified claim the
   constitution's mandatory senior review exists to catch.
3. *Fix this as a separate bug-ticket ahead of this epic, block Story 4 on it* — considered, but the fix is a
   single new tool + one write call in an already-open module, well inside this epic's existing "backend" task
   surface; splitting it into a second PR/feature would only add coordination overhead for no isolation
   benefit (both land in the same module, same PR-review cycle).

**Eval-cassette risk, checked**: `libs/diagnosis-agent/src/eval/cassette.mjs` records/replays at the
*model's* `streamAggregated()` boundary (raw stream events + return value), not at the tool-registry level —
a replayed cassette yields exactly the pre-recorded events regardless of which tools are configured on the
`Agent` at replay time. Adding `query_org_memory` to the tool set does not require re-recording existing
cassettes; only `tools.test.mjs`'s exhaustive `TOOL_NAMES` assertion needs updating (expected — it is designed
to force exactly this kind of change to be explicit, per its own comment: "not mirrored into TOOL_NAMES would
reach the model with every assertion above [failing]").

## R5 — Where the dedicated nav entry actually lives: the persistent `AppRail`, not a page-local tab bar

**Decision**: Add a `RailLink` to `apps/web/src/shell/AppRail.tsx` (glyph + "Grandbo" label), extend
`RailSection` (currently `'home' | 'incidents' | 'integrations' | 'settings' | null`) with `'grandbo'`, and
extend `railSectionFor()` in `shell/railSection.ts`. The destination itself reuses `OrgDashboardPage`'s
existing `?tab=` mechanism (`Tab`/`TAB_IDS`/`TAB_TITLE`, `readTabFromUrl()`) by adding a `'grandbo'` tab,
rather than a wholly separate route/page component.

**Rationale**: `AppRail.tsx`'s own header is explicit and load-bearing here: "the rail is the ONE org
navigation... anything org-scoped (Home, Incidents, Integrations, Settings) belongs HERE — and ONLY here: the
rail is the one org navigation, the dashboard's former duplicate tab row is gone." `OrgDashboardPage.tsx`'s
`od-tabs` nav rendering I initially misread as a second top-level nav is in fact the Settings page's own
*sub-section* switcher (`SettingsSection`), a different, page-local concern — the rail is unambiguously the
right and only place FR-001 ("dedicated, top-level navigation entry... not a sub-tab of Org Settings") can be
satisfied, and reusing the existing `Tab`/`&tab=` plumbing (`AppRail.tsx:139-156` builds each link as
`${href.org(slug)}&tab=…`, since `href.org()` already opens the query string) is the smaller, more consistent
change for a destination this shaped.

**Correction (senior review N10)**: "every existing rail destination is a `?tab=` on the one `OrgDashboardPage`
route" overstated it — `app/routes.ts` also has dedicated `integrations` and `security` route *kinds*, mapped
in `railSection.ts`'s `railSectionFor()` switch alongside the `tab=` case. A dedicated route for Grandbo is
therefore not unprecedented either way; the `?tab=` choice below stands on its own merits, not because it's
the only pattern in use.

**Alternatives considered**: A brand-new top-level route (`/o/:slug/grandbo`) — rejected: no functional need
for a separate route kind (Grandbo has no incident-scoped sub-navigation the way `integrations`/`security`
arguably do), and the `tab=` mechanism is the smaller, already-proven-sufficient pattern for a destination
that is just "one more panel on the org dashboard."

## R6 — Frontend relocation: rename `features/org-memory/` to `features/grandbo/`, extend in place

**Decision**: `OrgMemoryPanel.tsx` → `GrandboPage.tsx` (same component, extended with search/filter/group —
Story 2 — and rendering the new source/cited-in sections — Story 4), `useOrgMemory.ts` → `useGrandbo.ts`
(same React Query pattern, `useIntegrations.ts`-style, extended with a create mutation and a citations query).
`EntryRow`'s existing edit/delete/badge logic is preserved verbatim per FR-002 ("relocated and reskinned, not
rebuilt") — this is a `git mv` + targeted additions, not a rewrite.

**Rationale**: FR-002 and SC-003 both explicitly require zero capability regression from the move; keeping
the same component logic under a renamed path is the only way to make "identical behavior" trivially true
rather than something a reviewer has to re-verify line by line against the original.

**Correction (senior review N11)**: `MemoryEntry`'s shape is declared independently in **three** places, all
three of which need the new fields (`createdByName`; deliberately NOT `createdByUserId` — see R13):
`libs/org-memory/src/types.ts` (the canonical type), `org-memory.repository.ts`'s hand-written `toMemoryEntry`
mapper (Prisma row → `MemoryEntry`), and the duplicate `interface MemoryEntry` in `apps/web/src/api/org-memory.ts`.
All three are in this epic's task list, not just the web file.

## R7 — Search/filter/group implementation: plain client-side array operations, no new dependency

**Decision**: `GrandboPage.tsx` derives filtered/grouped view state with `useMemo` over `entries` (already
fetched via `useGrandbo`'s existing `useQuery`) — keyword match via a case-insensitive substring test over
`title`/`summary`/`subjectKey`, confidence/status via `Set` membership, grouping via `Object.groupBy`-style
reduce keyed by `(subjectType, subjectKey)`. No new npm dependency.

**Rationale**: Confirmed by the Clarifications' explicit scope decision (client-side, no new backend search
endpoint) and Constitution I (buy/adopt over build — but here the honest answer is neither buy nor build:
plain array filtering needs no library at all at the entry counts SC-002 targets).

## R8 — Manual-entry write path: a new repository method outside `buildMemoryWrites`, not a `MemoryWrite` variant

**Decision**: `OrgMemoryRepository.createManual(tenantId, input: { subjectType, subjectKey, title, summary },
actorUserId)` appends a `memory.entry.created` event directly (`actor: 'user:<id>'`, `sourceIncidentId: null`,
no `sourceClaimRef`) and creates the `OrgMemoryEntry` projection row with `sourceIncidentIds: []`,
`confidence: 'established'`, `status: 'active'`, `createdByUserId`, `createdByName` (see R12 for exactly how
the name is resolved — corrected below), **and `tags`** (see R11 — corrected below, this was missing from the
original draft). This bypasses `buildMemoryWrites`/`MemoryWrite` entirely, following the same precedent
`correct()`/`delete()` already set: those two methods also don't go through the extraction fold, because
they're direct admin actions, not extraction-derived writes.

**Rationale**: `MemoryWrite`'s `create` variant (`libs/org-memory/src/types.ts`) requires `sourceClaimRef:
SourceClaimRef` — a manual entry has no source claim by definition, so widening that union would either make
the field misleadingly optional for the extraction path too (weakening `buildMemoryWrites`'s own type safety)
or need a parallel variant anyway. A direct repository method matches the existing correct/delete precedent
exactly and touches zero pure-fold code in `@landfall/org-memory` — extraction.ts's conflict/revision logic is
untouched, honoring spec.md's "this epic does not touch extraction... those rules are 054's" boundary.

**Confirmed schema fit**: `org_memory_events.source_incident_id` is already nullable
(`schema.prisma:967`, "Null only for a manual admin correction with no incident basis") — the data model
already anticipated exactly this. `applyWrite()`'s existing `create` branch is untouched (it's extraction-only,
per R8 above); `createManual()` is new, sibling code.

## R11 — Fix (senior review M2, must-fix): a manual entry MUST get a `tags` set, or it is unretrievable

**Finding**: `libs/org-memory/src/relevance.ts`'s `matchRelevantEntries()` scores **only** on shared tags
(`overlapScore(entry.tags, queryTags)`) and filters to `score > 0` — an entry created with `tags: []` (the
original draft's `createManual()` signature) can never be returned by `findRelevant()`, which is the single
seam the diagnosis agent (R4), the chat-reactive lookup, and the MCP `query_org_memory` tool (spec 081) all
read through. A manually-added entry would be browsable on Grandbo but permanently invisible to every other
consumer — including permanently uncitable, directly contradicting spec.md Story 4 acceptance scenario 5.

**Fix**: `createManual()` computes `tags` the same way extraction already does — `computeTags([title, summary,
subjectKey].join(' '))`, exported from `@landfall/org-memory`'s `index.ts` (`export { computeTags } from
'./relevance'`) — and persists it on the entry, identically to `applyWrite()`'s `create` branch. No new
tagging logic; reuse of the exact existing pure function.

## R12 — Fix (senior review M4, must-fix): "added by \<name\>" cannot come from `SessionUser.displayName`

**Finding**: `libs/auth/src/token-verifier.ts` sets `displayName` **only** on the Keycloak-issued-token branch
(`payload['name']`) — the native-session branch (the vast majority of members, since Keycloak "speaks only for
Landfall's own personnel" per that file's own comment) returns `sub`/`email`/`kind`/etc. with no `displayName`
at all. `session-auth.guard.ts` just propagates whatever the verifier returned. The original draft's
`.displayName ?? .email` fallback would therefore render most admins' real names as their **email address**,
shown to every member on a shared org page — the opposite of what FR-011 asks for, and a real, if minor,
information-exposure regression (an email address made visible where a name was intended).

**Fix**: resolve the acting admin's real display name from the `User` row — the same source
`apps/core-api/src/onboarding/me.service.ts`'s `user.displayName` already reads for `/me` — inside
`createManual()`'s own transaction, using `actorUserId` (`req.user!.sub`) to look it up. This is one extra
`prisma.user.findUnique` scoped to a single write path that happens rarely (an admin manually adding an
entry), not a hot path — the cost is negligible and the alternative (a wrong name shown org-wide, indefinitely,
until someone notices) is not an acceptable tradeoff. The "no new lookup/join needed" framing in the original
draft is retracted.

## R13 — Fix (senior review S6, should-fix): `createdByUserId` must not ship on the wire, and must not reach Edge Bridge

**Finding**: `org-memory-summary.controller.ts`'s Edge-Bridge-reachable history route
(`OrgMemoryIncidentHistoryController`) returns entries via a **whole-entry spread** (`{ ...e, sourceIncidentIds:
… }`) — any field added to `MemoryEntry` ships there automatically, and that file's own comment states the
opposite rule for incident ids ("never leave a raw incident id in a response this surface hands back to a
caller"). A raw user UUID is at least as sensitive. Separately, this codebase already has a single shared
convention for naming a participant without ever exposing an id: `apps/web/src/lib/attribution.ts`'s
`attributionLabel()` ("the ONE way to name a participant... it never reads an id"), which the original draft
did not use.

**Fix**: `createdByUserId` stays a **server-side-only** column (used for the one-time name resolution in R12
and for any future admin audit need) and is never included in the `MemoryEntry` DTO/API response at all — only
`createdByName` crosses the wire, everywhere, including Edge Bridge. The frontend renders it through the
existing `attributionLabel()` helper rather than a bespoke string, for consistency with every other
participant-naming surface in the app.

## R14 — Fix (senior review M1, must-fix): a member-level read surface for the entries list does not exist yet

**Finding**: `OrgMemoryAdminController`'s `@Get()` (the only entries-list route today) carries a
**class-level** `RequirePermission('admin', ...)` guard — the entire controller, including reads, is
admin-only. `OrgMemoryPanel.tsx`'s own comment ("renders for any org member; the server 403s a non-admin") was
only ever honest because the panel lived inside admin-reachable Settings in practice for every org that
mattered to it; promoting it to a rail destination every member visits (spec.md Story 1/2, "As an org
member...") exposes that a genuine non-admin hitting this page today gets a hard `PoliciesGuard` 403 (a real
OpenFGA relation check, default-deny, no soft path — `libs/auth/src/policies.guard.ts`) on the very first load.

**Fix**: add a new, distinct route — `GET /o/:slug/memory/entries` on `OrgMemorySummaryController` (member-
gated: `RequirePermission('member', ...)`, the same guard that controller's existing `summary` route already
uses) — backed by a new `OrgMemoryReadService.listVisibleForMember(tenantId)` /
`OrgMemoryRepository.listVisible(tenantId)` method returning every **non-`deleted`** entry (`active` +
`conflicted` + `downgraded` — the FR-006 widening spec.md now documents explicitly). This is a new route, not
a guard change on the existing `@Get()` (which stays admin-gated, unchanged, for whatever future admin-only
"full audit incl. deleted" need 054 Story 6 already established it for) — avoids any risk of accidentally
loosening the admin route's own guard and avoids a route-path collision between two controllers claiming the
identical `GET /o/:slug/memory` path. The response additionally carries a computed `canAdminister: boolean`
(the result of the same admin permission check `PoliciesGuard` performs, run explicitly inside the handler for
this one field) — this is what satisfies FR-020: the client is *told*, not left to guess, whether to render
Story 3's add-entry action, and `GrandboPage.tsx` uses this response as its single source of both the entry
list and the current viewer's admin status, rather than duplicating an admin check in two places.

`GrandboPage.tsx`/`useGrandbo.ts` are updated to call this new member route for the general view; the existing
admin `PATCH`/`DELETE`/new `POST` routes (R8, contracts/grandbo-admin-api.md) are unchanged and still used for
mutation, gated exactly as already designed.

## R15 — Fix (senior review M3, must-fix): `SYSTEM_PROMPT` must actually tell the model the new tool exists

**Finding**: `libs/diagnosis-agent/src/system-prompt.mjs` is an ordered playbook that names every one of the
8 existing tools explicitly by name at a numbered step ("0. Call `read_room_activity` first... 1. ...use the
`query_metric` tool... 2. ...call `post_finding`..." etc.). `query_org_memory` (R4) was not added to this
playbook in the original draft — `research.md`'s own R4 section *cites* `system-prompt.mjs` as evidence the
capability is currently unmentioned, but then never lists the file as one this epic changes. A tool absent
from the numbered playbook is, empirically for this codebase's own convention, a tool the model has no
instructed reason to call — R4's whole point (making Story 4 produce real data) would ship half-fixed.

**Fix**: add a numbered step to `SYSTEM_PROMPT` instructing the model to call `query_org_memory` (suggested
placement: after room-activity/telemetry investigation, before finalizing a hypothesis — "before you raise
your hypothesis, check whether this organization's own memory has relevant prior history"). Confirmed safe for
existing evals: R4's cassette-inertness finding (`cassette.mjs` records/replays only the model's
`streamAggregated()` stream, never inspects the prompt or tool set) holds for a prompt change exactly as it
does for a tool-set change — `runner.mjs`'s own comment on the eval path confirms prompt text doesn't affect
cassette matching for the fixture/eval scenario.

## R16 — Fix (senior review S5/S7/S8/S9, should-fix)

- **S5 (module export)**: `OrgMemoryModule` currently `exports: [OrgMemoryReadService]` only. The citation
  write (R4's `recordCitation`) is called from `diagnosis.service.ts` via `OrgMemoryRepository`, which is not
  exported — add `OrgMemoryRepository` to `OrgMemoryModule`'s `exports` array (one line;
  `DiagnosisModule` already imports `OrgMemoryModule`, per `diagnosis.module.ts`, so no new module-graph edge).
- **S7 (positional test destructuring)**: `libs/diagnosis-agent/src/tools.mjs`'s `buildTools()` returns a
  positional array, and `test/tools.test.mjs` destructures it positionally in nine places (e.g.
  `const [, , queryMetric] = buildTools(...)`). `query_org_memory` MUST be **appended to the end** of the
  returned array, not inserted alongside the other read tools — inserting it earlier silently shifts every
  later index and breaks nine tests in a confusing way that looks unrelated to the actual change.
- **S8 (citation table vs. reusing the event log)**: R2 is amended with the alternative it originally omitted:
  a `memory.entry.cited` row appended to the existing `org_memory_events` log (which already carries
  `tenant_id`, `entry_id`, a nullable incident reference, and `created_at` under the same RLS) was considered
  and rejected, not merely unweighed — `org_memory_events` allocates a **per-entry monotonic `seq`** via
  `appendEventWithRetry`'s read-then-insert-with-retry loop (`org-memory.repository.ts`), so a high-traffic
  entry being cited repeatedly across many investigations would contend on that same seq counter as every
  genuine content revision to that entry, for a fact (a citation) that has no revision semantics at all and
  doesn't need one. A separate table with its own `(tenant_id, entry_id, citing_incident_id)` unique index has
  no such contention and expresses the real, non-sequential shape of the data more directly. R2's Constitution
  IV framing is corrected: "reuse the append-only log" is honored in spirit (an immutable, tenant-isolated,
  append-only fact), not in the literal sense of the same table.
- **S9 (citation/source linkability parity)**: the original citations contract returned only a converted
  *display id* (`toIncidentDisplayIds()`), which cannot be used to build a link — while the existing admin
  entries route already returns *raw* `sourceIncidentIds` unconverted, an inconsistent pair of provenance
  formats on the same entry card. Both are corrected to the same shape:
  `{ incidentId, incidentDisplayId }` pairs for **both** sources and citations, on **both** the new member
  entries route (R14) and the new citations route — the raw id is what a link's `href` needs
  (`href.warroom(slug, incidentId, ...)`), the display id is what a human reads, and both come from data
  already resolvable server-side (`toIncidentDisplayIds()` is already called against a list of raw ids
  elsewhere in this module).

## R9 — Migration numbering

**Decision**: New migration `0042_org_memory_citations_and_manual` (latest existing is `0041_github_installation_resolver`,
confirmed via `libs/persistence/prisma/migrations`). Adds `OrgMemoryEntry.createdByUserId`/`createdByName`
(nullable `text`), and the new `org_memory_citations` table.
