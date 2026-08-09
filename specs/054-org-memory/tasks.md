---
description: "Task list for feature 054 — Org Memory (per-organization institutional memory)"
---

# Tasks: Org Memory (Per-Organization Institutional Memory)

**Input**: Design documents from `/specs/054-org-memory/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: REQUIRED. Constitution Principle VII, and every named Success Criterion (SC-001…SC-009) below has
at least one task that asserts it. Pure logic (`libs/org-memory`) is unit-tested with zero I/O; everything
touching Postgres/NATS/RLS is covered by a Testcontainers integration spec, matching this codebase's
convention for every prior feature.

**Status (2026-08-08)**: Implemented and verified, T001–T031/T034–T054. T032/T033 remain open — they are a
`landfalls-ai/landfall-cli` (separate repo) PR + release, outside what this monorepo's branch can contain.
Full verification: `libs/org-memory` 35/35 unit tests; `libs/mcp-gateway` 218/218 (incl. the updated
seven-reads invariant); `libs/vetting` 254/254; `libs/contracts` 37/37; `apps/core-api` unit 461/461;
`apps/core-api` integration — `org-memory.integration-spec.ts` 21/21 (new), `admission`/`chat-reaction`
unaffected (10/10, 3/3), `mcp-connector` 24/26 (the 2 failures are pre-existing on `dev`, unrelated to this
feature — confirmed via `git stash`); `apps/web` unit 95/95, e2e `org-memory.e2e.ts` 2/2 (new),
`tour.e2e.ts` 14/16 (same 2 pre-existing, confirmed unrelated); `apps/marketing` builds clean, new section
visually verified against a real browser screenshot. Two real bugs were caught and fixed by this suite, not
by inspection: the per-tenant admission-policy flag (separate from the product-level env switch) has to be
explicitly enabled per organization for any claim to ever classify as `established`; and the vetting
`override` endpoint (a human-forced quarantine) appends `context.override`, not `context.quarantined` — the
downgrade listener originally watched only the latter and would have silently never fired on the most
deterministic quarantine path.

**Ordering that matters**:

- **Phase 2 is the only place admission logic is decided.** It must be correct and unit-tested before any
  service wires it up, because getting FR-002/FR-003 wrong here would let an untrusted or quarantined claim
  leak into every downstream consumer at once.
- **US1 (write path) must ship before any read-side story (US2–US4, US7) can be meaningfully tested** —
  they all read what US1 writes. They remain *independently deliverable* code (each touches its own files),
  but there is nothing to demonstrate them against until US1 exists.
- **US7's two `landfall-cli` tasks (T033–T034) are cross-repo.** They cannot be done as part of this
  monorepo's PR — track them as a dependent follow-up against `landfalls-ai/landfall-cli`, sequenced after
  T031 so the server-side endpoints they call already exist.
- **Non-negotiable throughout**: no new npm dependency anywhere (Constitution Principle I — verified in
  T003 and re-verified in T052); `org_memory_events` is append-only — no task may add an `UPDATE`/`DELETE`
  on it; a downgrade or conflict never deletes a `Memory Entry` row (FR-011/FR-015); every new tenant-scoped
  table is `FORCE ROW LEVEL SECURITY` from the migration that creates it, never added later.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1…US8, or blank for Setup/Foundational/Polish

---

## Phase 1: Setup (Shared)

- [x] **T001** Confirm the surfaces this plan assumes are still what research.md says they are, before
      writing anything: `libs/mcp-gateway/src/confidence.ts` still exports `classifyClaim`/`classifyClaims`
      with the `Confidence = 'established' | 'working-theory'` type at `libs/mcp-gateway/src/types.ts:82`;
      `apps/core-api/src/vetting/context-filter.ts` still exports `excludeQuarantined`/`admittedOnly`;
      `apps/core-api/src/diagnosis/diagnosis.service.ts` still assembles its `ports` object around
      lines 133–217; `apps/core-api/src/diagnosis/chat-reaction.service.ts` still has its `claim()`
      idempotency method (~104–125) and its quarantine/admission composition (~158); the latest applied
      migration is still `0028_edge_auto_attach` (so `0030_org_memory` is free); `libs/org-metrics/src/metrics.ts`
      still exports `computeOrgMetrics`/`rollupOrgMetrics`; `apps/marketing/src/App.tsx` still defines
      `VETTING_STEPS`/`STAGES` and a `SECTION_IDS` constant. If any of these has drifted, reconcile the plan
      before proceeding.
- [x] **T002** [P] Enumerate existing consumers of the event/tool surfaces this feature extends, to confirm
      every change stays additive: `grep -rn "status.changed\|landfall.events" --include='*.ts' apps/core-api/src`
      for the NATS event shape US1 subscribes to; `grep -rn "READ_TOOLS\|BriefInput\|IncidentReader"
      --include='*.ts' libs/mcp-gateway apps/core-api/src/mcp-gateway` for every current consumer of the
      three surfaces US4 touches. Any consumer that pattern-matches the exact current shape of these (rather
      than tolerating additive fields) must be reconciled before US4's tasks proceed.
- [x] **T003** [P] Confirm zero new npm dependencies are required anywhere in this feature (Constitution
      Principle I): no embedding/vector client library (R7 defers embeddings), no new lock library (R3 uses
      an event-sourced marker, not Redis), no new HTTP client (the extraction/downgrade listeners reuse the
      NATS client `ChatReactionService` already uses). Record the confirmation; if any point below turns out
      to need a real new dependency, stop and add a Principle I entry to `research.md` first.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The admission/classification/storage core every user story reads or writes through. No story
below may start until this phase is green.

- [x] **T004** [P] Create `libs/org-memory/src/types.ts`: `OrgMemoryEntry`, `OrgMemoryEvent`, the
      `MemoryEventType` union (`memory.entry.created` / `.revised` / `.conflict_flagged` / `.downgraded` /
      `.corrected` / `.deleted`), and the entry `Status` union (`active` / `conflicted` / `downgraded` /
      `deleted`) per `data-model.md`'s state machine. **Re-export** `Confidence` from
      `libs/mcp-gateway/src/types.ts` — do not redefine it (R1).
- [x] **T005** [P] Create `libs/org-memory/src/extraction.ts`: a pure `buildMemoryWrites(classifiedClaims,
      existingEntries)` function. It takes **already-classified** claims (the caller in `apps/core-api` is
      responsible for running `excludeQuarantined` → `admittedOnly` → `classifyClaims` first — this function
      never imports from `apps/core-api`, keeping `libs/org-memory` genuinely I/O-free and dependency-clean)
      and returns the set of `org_memory_events` to append: `created` for a new subject, `revised` for an
      existing one, each carrying `source_claim_ref: {incidentId, seq}` (R4). `working-theory` claims are
      either omitted or included with an explicit unconfirmed label per FR-002 — never silently promoted.
- [x] **T006** [P] Create `libs/org-memory/src/relevance.ts`: `computeTags(content)` and
      `matchRelevantEntries(entries, context)` — structured tag/keyword matching only (R7), mirroring
      `libs/triggers/src/similarity.ts`'s existing keyword-overlap approach. No embeddings, no `vector`
      column read.
- [x] **T007** [P] Create `libs/org-memory/src/downgrade.ts`: a pure `isSourceClaimStillAdmitted(sourceClaimRef,
      quarantinedSeqs, admittedSeqs)` predicate (R5) — the exact question asked once at write time, asked
      again later against the same recorded claim.
- [x] **T008** [P] Create `libs/org-memory/src/summary.ts`: a pure `computeOrgMemorySummary(entries)` fold
      returning `{ totalEntries, bySubjectType, byStatus, mostRecentUpdateAt }` over `active` entries only —
      mirrors `libs/org-metrics`'s `computeOrgMetrics()` shape (R14), used by US7.
- [x] **T009** `libs/org-memory/src/index.ts` barrel export; add the library's `project.json`/`tsconfig`
      wiring mirroring `libs/vetting`'s existing setup so Nx picks it up.
- [x] **T010** [P] Unit tests, zero I/O: `libs/org-memory/test/extraction.spec.ts` (established → created/
      revised, working-theory labeled-or-omitted per FR-002, a crafted quarantined-seq claim never appears —
      FR-003), `relevance.spec.ts`, `downgrade.spec.ts`, `summary.spec.ts`, plus a state-machine test walking
      every transition in `data-model.md`'s diagram (`active→conflicted→active`, `active→downgraded`,
      `*→deleted`) and asserting no other transition is reachable.
- [x] **T011** Migration `libs/persistence/prisma/migrations/0030_org_memory/migration.sql`: create
      `org_memory_events` and `org_memory_entries` exactly per `data-model.md`'s column tables, both
      `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` with the identical `tenant_isolation` policy
      shape as migration `0027`'s `voice_recordings`; unique index on `(tenant_id, entry_id, seq)`; indexes
      on `(tenant_id, subject_type, subject_key)` and `(tenant_id, status)`. Add the corresponding
      `OrgMemoryEvent`/`OrgMemoryEntry` models to `libs/persistence/prisma/schema.prisma`.
- [x] **T012** Create `apps/core-api/src/org-memory/org-memory.repository.ts`: `appendEvent()` and
      `projectEntry()` (recomputes an entry's current-state row from its latest events), both wrapped in
      `withTenant()` — never a raw Prisma call, per every RLS-protected table in this codebase.
- [x] **T013** Create `apps/core-api/src/org-memory/org-memory.module.ts` (provider registration skeleton —
      no controllers yet; those arrive with the stories that need them).
- [x] **T014** Create `apps/core-api/src/org-memory/org-memory-read.service.ts`: `getEntryById`,
      `listActiveEntries`, `findRelevant(topic)` (delegates to `libs/org-memory`'s `relevance.ts`) — all
      through `withTenant()`. This is the one read seam every consumer below (US2, US3, US4, US7) calls; no
      story below implements a second one.

**Checkpoint**: Schema exists, admission/relevance/downgrade logic is unit-tested, one read seam exists.
User story work can begin.

---

## Phase 3: User Story 1 - Org memory exists and is written to (Priority: P1) 🎯 MVP

**Goal**: Closing an incident extracts its corroborated facts into tenant-scoped, versioned memory entries.

**Independent Test**: Close an incident with a mix of corroborated, working-theory, and quarantined content;
confirm memory gains entries only for the corroborated part, isolated per organization (spec.md US1).

- [x] **T015** [US1] Create `apps/core-api/src/org-memory/org-memory-extraction.service.ts`: `OnModuleInit`,
      subscribes to the same `landfall.events.*.incident.*` NATS wildcard `ChatReactionService` uses, reacts
      only to a `status.changed` transition into closed/resolved (R2 — "postmortem finalized" has no event
      of its own). Claims at-most-once by appending a `memory.extraction.completed` marker into the **source
      incident's own** timeline via the same compare-and-append-by-seq pattern as `ChatReactionService.claim()`
      (R3) — no new tracking table.
- [x] **T016** [US1] On a successfully claimed close event: load the incident's timeline, apply
      `excludeQuarantined` → `admittedOnly` → `classifyClaims` (reusing R1's exact chokepoint, not a new
      implementation), pass the classified claims into `libs/org-memory`'s `buildMemoryWrites()` (T005),
      append the resulting `org_memory_events` rows via `org-memory.repository.ts` (T012), and project them
      onto `org_memory_entries`.
- [x] **T017** [US1] Ensure updates to an existing entry only ever **append** a `memory.entry.revised` event
      — never mutate a prior row — so FR-006 ("prior content stays recoverable") holds by construction, not
      by convention. **Make this safe under concurrent writers to the same entry** (two incidents on
      different replicas closing near-simultaneously and both touching the same subject — a named Edge Case
      in spec.md): `org-memory.repository.ts`'s `appendEvent()` must compute the next `seq` and insert it
      inside the same `withTenant()` transaction as a `SELECT ... FOR UPDATE` on the entry's current
      projection row (or, if using a plain insert against the `(tenant_id, entry_id, seq)` unique index,
      catch the unique-violation and retry with a freshly-read `seq`) — a second concurrent writer must
      never silently lose its update or corrupt the entry, only serialize after the first.
- [x] **T018** [P] [US1] New Testcontainers suite `apps/core-api/test/integration/org-memory.integration-spec.ts`
      covering: an established finding produces a `created` entry attributed to its incident (FR-004); a
      working-theory claim from the same incident is omitted or clearly labeled unconfirmed, never presented
      as fact (FR-002); quarantined content from the same incident produces **no** entry under any label
      (FR-003, SC-003); redelivering the same close event produces no duplicate entries (idempotency, R3); a
      second incident updating the same subject preserves the prior revision (FR-006); **two incidents'
      close events fired concurrently and targeting the same subject/entry both land as sequential
      revisions — neither is lost nor corrupts the entry** (the concurrent-writer Edge Case, T017); an
      incident closing with nothing corroborated produces zero entries with no error (edge case); two
      organizations closing similar incidents never see each other's entries (FR-005, SC-002) —
      adversarial, per 043's pattern.

**Checkpoint**: Memory is written correctly and safely. Every later story only *reads* what this phase
produces.

---

## Phase 4: User Story 2 - Investigating agent can fetch history without depending on it (Priority: P1)

**Goal**: The diagnosis agent can look up relevant memory on demand; its absence/failure is invisible.

**Independent Test**: Open an incident with relevant memory and confirm a cited lookup; separately, make
memory unavailable and confirm investigation is unaffected (spec.md US2).

- [x] **T019** [US2] In `diagnosis.service.ts`'s `ports` object (~lines 133–217), add
      `ports.orgMemory.query(topic)` calling `org-memory-read.service.ts`'s `findRelevant`, wrapped in a
      timeout + catch-all that maps **any** failure (timeout, missing table, transient DB error) to
      `{ entries: [] }` — never a thrown error (R8).
- [x] **T020** [P] [US2] Add `ORG_MEMORY_QUERY_TIMEOUT_MS` to `libs/config/src/config.schema.ts` +
      a typed getter on `AppConfigService`, mirroring the `voiceAudio` getter's shape.
- [x] **T021** [P] [US2] Unit test: `ports.orgMemory.query` never throws under a simulated timeout, DB
      error, or missing table — always resolves to an empty-or-populated result, nothing else.
- [x] **T022** [US2] Integration test extension (same file as T018): an incident opened in an organization
      with existing relevant memory surfaces a cited result via `ports.orgMemory`; an incident opened in a
      brand-new organization (or with memory made unreachable) proceeds identically to today, with no added
      latency beyond the configured timeout (SC-001, SC-005).

**Checkpoint**: US1 + US2 together are the demonstrable MVP — memory is written and the agent can read it,
safely.

---

## Phase 5: User Story 3 - A human can ask the room directly (Priority: P2)

**Goal**: Chat can answer "has this happened before?" grounded in memory, or say honestly that it can't.

**Independent Test**: Ask the room a "has this happened before" question with and without relevant memory
present; confirm a cited answer or an explicit "nothing on record" (spec.md US3).

- [x] **T023** [US3] In `chat-reaction.service.ts`, right after the existing `excludeQuarantined` →
      `admittedOnly` composition (~line 158), add an `orgHistory` lookup via `org-memory-read.service.ts`
      alongside the existing `findings`/`hyp`/`prop` derivation; when the incoming question matches a
      "has this happened before"-style pattern, compose a reply citing `orgHistory`'s source incidents, or
      state plainly that nothing is on record when it's empty (FR-009).
- [x] **T024** [P] [US3] Integration test: a chat question with relevant memory present returns a cited
      answer; the same style of question with none returns an explicit "nothing on record," never a
      fabricated answer, in every tested case (SC-004). **Also assert directly**: the same question asked
      in organization B, where only organization A has the relevant memory, returns "nothing on record" for
      B — an explicit cross-tenant check for this consumer, not only inherited from T018's coverage of the
      shared read seam (FR-005).

---

## Phase 6: User Story 4 - Memory travels with the hosted brief/connector (Priority: P2)

**Goal**: The MCP gateway and manager brief can surface relevant memory, read-only.

**Independent Test**: Call the new MCP tool for an incident with relevant memory and confirm cited, scoped
results; confirm a write attempt through the same surface is refused (spec.md US4).

- [x] **T025** [P] [US4] Add `getOrgHistory(scope, incident)` to `apps/core-api/src/mcp-gateway/incident-reader.ts`,
      calling `org-memory-read.service.ts` and returning only `status: "active"` entries
      (`contracts/mcp-tool.md`).
- [x] **T026** [P] [US4] Add a `get_org_history` entry to `READ_TOOLS` in `libs/mcp-gateway/src/tools.ts`.
- [x] **T027** [US4] Add the corresponding `case` in `dispatchTool()`'s switch (`libs/mcp-gateway/src/mapping.ts`),
      calling `reader.getOrgHistory` — no new scope/read-only gate needed, the existing one applies (R9).
- [x] **T028** [P] [US4] Add `orgHistory?: OrgMemoryBriefEntry[]` to `BriefInput` in
      `libs/mcp-gateway/src/brief.ts`; render it as a distinctly labeled, attributed section in
      `buildManagerBrief()` only when non-empty — an empty/absent value renders a brief byte-identical to
      today's (FR-010).
- [x] **T029** [US4] Extend `apps/core-api/test/integration/mcp-connector.integration-spec.ts`: call
      `get_org_history` through the real MCP SDK client, confirm scoped/cited results; confirm a write
      attempt against this tool is refused by the existing scope/read-only gate (not new code); confirm the
      brief includes/omits the `orgHistory` section correctly. **Also assert directly**: a token scoped to
      organization A's incident cannot retrieve organization B's memory via this tool, even when both have
      relevant entries — an explicit cross-tenant check for this consumer (FR-005).

---

## Phase 7: User Story 7 - Team member's own coding agent can read history + org metrics (Priority: P2)

**Goal**: A member's local-agent connection gets read-only history and an org-wide memory summary.

**Independent Test**: Through an existing incident-joined connection, fetch history and the org-wide
summary; confirm both are tenant-scoped and neither accepts a write (spec.md US7).

- [x] **T030** [US7] Create `apps/core-api/src/org-memory/org-memory-summary.controller.ts`:
      `GET /o/:slug/incidents/:incidentId/memory` (delegates to `findRelevant`, scoped to the incident's
      subjects) and `GET /o/:slug/memory/summary` (delegates to `computeOrgMemorySummary` over
      `listActiveEntries`) — both `@RequirePermission('member', ...)`, matching the exact guard chain every
      other Edge Bridge-reachable route already uses (`contracts/edge-bridge-tool.md`).
- [x] **T031** [P] [US7] Integration test: both routes are reachable with only the existing incident-join
      grant, return org-scoped-only data (SC-008, adversarial per 043's pattern), and neither route accepts
      any write verb.
- [ ] **T032** [US7] [EXTERNAL — `landfalls-ai/landfall-cli`, separate repo] Add `get_org_memory` and
      `get_org_memory_summary` entries to `src/tools.mjs`, plus the corresponding `EdgeBridgeClient` methods
      in `src/client.mjs` — `get_org_memory` reuses the existing incident-scoped `#base`; `get_org_memory_summary`
      needs a new sibling org-scoped base-URL builder (`/o/${slug}/memory/summary`, no incident segment —
      R14, the one genuinely new structural piece there). Tag and release per
      `specs/050-extract-cli-homebrew/quickstart.md`'s existing manual runbook. **Depends on T030 existing
      and being deployed** so the new tools have something real to call.
- [ ] **T033** [US7] [EXTERNAL, depends on T032's release] Bump the pinned `landfall-cli` devDependency tag
      in `apps/core-api/package.json`; extend the `apps/core-api/test/integration/mcp-bridge.ts`-based
      harness to exercise both new tools end-to-end against the real released binary.

---

## Phase 8: User Story 5 - Conflicting history is flagged, not overwritten (Priority: P3)

**Goal**: A new corroborated fact that contradicts an existing entry is flagged for a human, never
auto-resolved.

**Independent Test**: Close an incident whose corroborated content conflicts with an existing active entry;
confirm the entry becomes `conflicted` with both versions inspectable (spec.md US5).

- [x] **T034** [US5] In `libs/org-memory/src/extraction.ts`'s `buildMemoryWrites()`, add a **deterministic**
      conflict check: if a new `established`-confidence write targets a subject with an existing `active`
      entry whose recorded content differs (not a superset/append of the same content), emit a
      `memory.entry.conflict_flagged` proposal instead of a `revised` one. This is a conservative,
      text-level rule — **not** an LLM-judged semantic-contradiction detector — deliberately, since FR-011
      requires a human to decide, and a model call in the write path would just move the judgment call
      somewhere less auditable, not remove it.
- [x] **T035** [US5] Wire the conflict proposal through `org-memory-extraction.service.ts`: append
      `memory.entry.conflict_flagged` with both the existing and proposed content in the payload; project
      the entry's `status` to `conflicted` (never auto-resolved — FR-011).
- [x] **T036** [P] [US5] Integration test: a closing incident whose corroborated content conflicts with an
      existing entry produces a `conflicted` status, both versions remain visible via the admin surface
      (Phase 9), and no automated process ever resolves it (SC-007).

---

## Phase 9: User Story 6 - Admin can see and correct memory; downgrades are tracked (Priority: P3)

**Goal**: An admin can view/correct/delete memory; a fact later found wrong is marked downgraded, not
deleted.

**Independent Test**: As an admin, view, correct, and delete entries; separately, quarantine a claim that
fed an entry on an already-closed incident and confirm the entry downgrades without disappearing (spec.md
US6).

- [x] **T037** [US6] Create `apps/core-api/src/org-memory/org-memory-downgrade.service.ts` (R5): subscribes
      to vetting-decision events on **already-closed** incidents; for each, checks `org_memory_events` for a
      matching `source_claim_ref`; when that specific claim is no longer admitted (via `libs/org-memory`'s
      `isSourceClaimStillAdmitted`, T007), appends `memory.entry.downgraded` and projects `status:
      "downgraded"` — content and history retained in full, never deleted (FR-015).
- [x] **T038** [P] [US6] Create `apps/core-api/src/org-memory/org-memory-admin.controller.ts`:
      `GET /o/:slug/memory` (lists everything including `downgraded`/`conflicted`), `PATCH
      /o/:slug/memory/:entryId` (correct — also resolves a `conflicted` entry back to `active`), `DELETE
      /o/:slug/memory/:entryId` — `RolesGuard`+`PoliciesGuard` admin-gated exactly like 041/043's admin
      endpoints (`contracts/admin-api.md`); a foreign/unknown `entryId` gets a byte-identical `404`.
- [x] **T039** [US6] Wire `PATCH`/`DELETE` to append `memory.entry.corrected` / `memory.entry.deleted` with
      `actor: 'user:<id>'` (FR-014) — a deleted entry's row is retained (event-sourced) but excluded from
      every retrieval path (US2–US4, US7) from that point on.
- [x] **T040** [P] [US6] Integration test: admin view/correct/delete happy paths; a non-admin member gets a
      `403` on `PATCH`/`DELETE` (FR-013, SC-006 attributability); correcting a `conflicted` entry resolves
      it to `active`; a deleted entry disappears from `ports.orgMemory`, chat, and the MCP tool immediately;
      a post-close quarantine vote on a claim that fed an entry produces a `downgraded` (never deleted, still
      visible in the admin list with its full prior content — Story 6 acceptance scenario 4) transition
      (FR-015). **Also assert directly**: an admin in organization A calling `GET /o/:slug/memory` never sees
      organization B's entries, even though both organizations have rows in the same tables (FR-005).
- [x] **T041** [P] [US6] Create `apps/web/src/api/org-memory.ts` — thin `fetchJson`/`fetchVoid` wrappers for
      list/correct/delete, mirroring `apps/web/src/api/integrations.ts`'s shape.
- [x] **T042** [P] [US6] Create `apps/web/src/features/org-memory/useOrgMemory.ts` — a React Query hook
      (`useQuery` for the list, `useMutation` + `queryClient.invalidateQueries` for correct/delete),
      mirroring `apps/web/src/features/integrations/useIntegrations.ts` exactly (R12) — no bespoke
      `useState`/`useEffect` fetch.
- [x] **T043** [US6] Create `apps/web/src/features/org-memory/OrgMemoryPanel.tsx`: a list of entries with
      confidence/status badges (mirroring `VettingPanel.tsx`'s `doc-row`/`Badge` shape) and an inline edit
      form per selected entry (mirroring `IdentityProviderSettings.tsx`/`ProviderDetail.tsx`), plus a delete
      action with a per-row busy state (mirroring `Invitations.tsx`'s `revokingId` pattern) — this is the
      one genuinely new shared component shape this feature needs (R12).
- [x] **T044** [US6] Wire `OrgMemoryPanel` into `apps/web/src/pages/OrgDashboardPage.tsx`'s existing
      `settings` tab as a new `settingsSection` entry alongside `general`/`members`/`security`/`billing` —
      **no new route** (R12). No client-side admin check: render unconditionally, let the server `403`,
      display it via the existing `humanizeApiError`/`ApiErrorNotice` convention (mirrors
      `GuestJoinConfig.tsx`).
- [x] **T045** [P] [US6] `apps/web/src/features/org-memory/OrgMemoryPanel.test.tsx` — Jest,
      `renderToStaticMarkup` + `jest.mock('../../api', ...)`, matching this app's no-jsdom convention;
      exercise the `useOrgMemory` hook's pure state-transition logic directly rather than simulating clicks
      (R12).
- [x] **T046** [P] [US6] `apps/web/test/e2e/org-memory.e2e.ts` — Playwright: an admin browses, edits, and
      deletes an entry end to end; a non-admin sees the friendly permission message, not a raw error.

---

## Phase 10: User Story 8 - Marketing-site representation (Priority: P3)

**Goal**: The public marketing site describes this feature in its existing voice and design system.

**Independent Test**: A reviewer confirms the new section introduces no new visual element and reads
indistinguishably from an existing section (spec.md US8).

- [x] **T047** [US8] In `apps/marketing/src/App.tsx`, add an `ORG_MEMORY_STEPS`-shaped constant following
      the exact `{n, title, body}` shape already used by `VETTING_STEPS`/`STAGES` (`contracts/marketing-section.md`).
- [x] **T048** [US8] Add one new `<section className="lf-section">` (alternating `lf-section--sea`/`--sky`
      per the page's existing gradient progression), positioned in the storm→shore narrative arc, built only
      from existing `ds/` primitives (`Card`, `lf-eyebrow`, `lf-h2`, `lf-intro`, `lf-grid-4`) — zero new CSS
      classes, colors, or fonts (FR-019).
- [x] **T049** [US8] Write the section's copy in the site's established voice — eyebrow label, a
      metaphor-driven headline, one plain-language paragraph translating the metaphor to the actual
      mechanism, four numbered card bodies, a closing payoff note — per the verbatim voice grounding in
      `research.md` R15 and `contracts/marketing-section.md` (FR-020).
- [x] **T050** [P] [US8] Manual content/design review: confirm zero new colors/fonts/component types were
      introduced (`grep` the diff for new hex values or `font-family` declarations) and that the copy's tone
      is not distinguishable from an existing section on side-by-side read (SC-009). Record the outcome in
      `quickstart.md` §9 — no automated test applies to this story.

---

## Final Phase: Polish & Cross-Cutting Concerns

- [x] **T051** [P] `pnpm nx run-many -t lint typecheck test build` across every affected project
      (`org-memory`, `core-api`, `mcp-gateway`, `web`, `marketing`) — re-confirm zero new npm dependencies
      were introduced anywhere (T003).
- [x] **T052** [P] Run `org-memory.integration-spec.ts` and the extended `mcp-connector.integration-spec.ts`
      against a real Postgres via Testcontainers; confirm every **pre-existing** integration spec
      (`voice.integration-spec.ts`, `chat-reaction`-related specs, etc.) still passes **unmodified**, per
      this codebase's established convention.
- [x] **T053** Walk `quickstart.md` end to end (§1–§9) manually as the final acceptance pass before opening
      the PR.
- [x] **T054** Update `CLAUDE.md`'s active-plan pointer and `specs/NEXT-SPEC.md` once merged, per this
      repo's standing convention of closing out a feature's narrative record.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup — BLOCKS every user story.
- **US1 (Phase 3)**: depends on Foundational only. Nothing else can be meaningfully *tested* until this
  exists, even though US2–US8 are separate files and separate PRs in principle.
- **US2, US3, US4, US7 (Phases 4, 5, 6, 7)**: each depends on Foundational + US1's data existing to read;
  otherwise independent of each other — can proceed in parallel once US1 is merged.
- **US5 (Phase 8)**: depends on Foundational + US1 (extends the same extraction service).
- **US6 (Phase 9)**: depends on Foundational + US1 (downgrade service reads what US1 wrote); its admin
  `PATCH` is also how US5's conflicts get resolved, but US5 does not depend on US6 to be *tested* (a
  conflicted entry is independently verifiable via direct DB/API inspection before any admin UI exists).
- **US8 (Phase 10)**: depends on nothing but Setup — genuinely independent of every backend story, could
  ship first or last with no functional consequence.
- **Polish (Final Phase)**: depends on every story you intend to ship being complete.

### Cross-Repo Note (US7)

T032/T033 cannot be merged as part of this monorepo's PR. Track them as a follow-up against
`landfalls-ai/landfall-cli` once T030 is deployed — this does not block closing out US7's monorepo-side
value (T030/T031 are independently demonstrable via direct HTTP).

### Parallel Opportunities

- All `[P]`-marked Setup and Foundational tasks (T002–T003, T004–T008, T010) run in parallel.
- Once Foundational is done, US2, US3, US4, and US7 can be built in parallel by different people — none of
  their implementation files overlap.
- Within Phase 9, T041–T042 (web API client + hook) can run parallel to T037–T040 (backend downgrade +
  admin controller); T043 (the panel component) depends on T042.

---

## Parallel Example: Phase 2 (Foundational)

```bash
Task: "Create libs/org-memory/src/types.ts"
Task: "Create libs/org-memory/src/extraction.ts"
Task: "Create libs/org-memory/src/relevance.ts"
Task: "Create libs/org-memory/src/downgrade.ts"
Task: "Create libs/org-memory/src/summary.ts"
```

---

## Implementation Strategy

### MVP First (US1 + US2)

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1) → Phase 4 (US2).
2. **STOP and validate**: an incident closes, memory is written, a later incident's diagnosis agent
   demonstrably reads it, and a memory outage/absence has zero effect. This is the whole value
   proposition — everything else is reach and polish.

### Incremental Delivery

1. Foundation + US1 + US2 → demo-able MVP.
2. Add US3 (chat) and US4 (MCP brief) → memory reachable by humans and external agents.
3. Add US7 (Edge Bridge) → memory reachable by a team member's own tool (monorepo half first, cross-repo
   half tracked separately).
4. Add US5 (conflicts) and US6 (admin + downgrade) → the trust/correction layer, once there's enough real
   memory for either to be observable.
5. Add US8 (marketing) → whenever convenient; it has no dependency on anything above.

### Parallel Team Strategy

Once Foundational is merged: one person on US1 (blocking), then fan out — US2/US3/US4/US7 to up to four
people in parallel, US5/US6 to a fifth once US1 is stable, US8 to anyone at any time.
