# Tasks: Main-Context Integrity

**Input**: Design documents from `/specs/20260904-095747-main-context-integrity/`
**Prerequisites**: plan.md, spec.md, research.md (incl. the "Review" section), data-model.md, contracts/, quickstart.md

**Tests**: included — the constitution (VII) makes delivery test-backed, and every story below
lists the unit / integration / e2e coverage the plan and quickstart §9 enumerate. Write the test
alongside the change it covers (same task) unless a task says otherwise.

**Organization**: by user story, in the spec's priority order. Stories 1, 2 and 3 are all P1;
the foundational phase carries the shared vetting-lib and contracts changes they depend on.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependency on an unfinished task)
- **[Story]**: US1 … US5 from spec.md

## Path Conventions

Monorepo: `apps/core-api/src/…`, `apps/web/src/…`, `libs/<lib>/src/…`,
`libs/persistence/prisma/…`, tests beside sources (`*.spec.ts`, `*.test.tsx`), core-api
integration tests in `apps/core-api/test/integration/*.integration-spec.ts`, e2e in
`apps/web/test/e2e/*.e2e.ts`.

---

## Phase 1: Setup

- [X] T001 Read `research.md` "Review" section end to end and confirm the tree matches its
      file:line claims at the current `dev` head (`git log -1 origin/dev`); note any drift at the
      top of this file before starting.
- [X] T002 [P] Add migration `libs/persistence/prisma/migrations/0055_admin_admit_setting/migration.sql`
      (`ALTER TABLE organizations ADD COLUMN admin_admit_enabled BOOLEAN NULL;`) and the Prisma
      field `adminAdmitEnabled Boolean? @map("admin_admit_enabled")` next to
      `retractionDeliveryMode` in `libs/persistence/prisma/schema.prisma`; run
      `pnpm nx run persistence:db:generate`.
- [X] T003 [P] Extend `libs/contracts/src/dto/governance.ts`: `PULL_CHANNELS` and `PULL_ROUTES`
      gain `'connector'`; `GovernanceSettingsPatchSchema` (strict zod) gains
      `adminAdmitEnabled: z.boolean().optional()`; export the new types. Unit test in the
      contracts spec file that the pulled-payload schema accepts `channel: 'connector'`.

---

## Phase 2: Foundational (blocking)

**Purpose**: the vetting-lib and event changes every P1 story reads.

- [X] T004 `libs/vetting/src/events.ts`: `AdmitInput` gains `reason?: string`; `admittedEvent`
      writes it (sanitized ≤ 500) into the payload when present. Spec: `libs/vetting/test/events.spec.ts`
      (or the existing admission spec) round-trips the field.
- [X] T005 `libs/vetting/src/types.ts` + `libs/vetting/src/claims.ts`: `AdmissionDecision` gains
      `reason?: string`; the history fold at `claims.ts:198-213` copies `reason` from
      `claim.admitted`. Spec: `libs/vetting/test/claims.spec.ts` asserts a `human-override`
      decision carries its reason.
- [X] T006 `libs/vetting/src/governance.ts`: `EntryTrail` gains `overrideReason?` folded from the
      last admitted decision (`:557-576`); `buildMainContextSection` passes it through;
      `PullChannel` handling at `:322` keeps `'connector'` instead of coercing to
      `'agent-session'`; roster `members` input = joined humans ∪ humans with a
      `governance.pulled` row (`leaseLive:false` when no join lease). Specs in
      `libs/vetting/test/governance.spec.ts`: override reason on the entry trail; a connector pull
      row alone yields a roster member marked current; channel label survives.
- [X] T007 `libs/vetting/src/admission.ts`: for an agent-authored claim (`author.kind === 'agent'`),
      exclude positions whose actor's `humanActorId` equals `author.humanActorId` exactly as the
      author key is excluded (`:123-140`). Spec: `libs/vetting/test/admission.spec.ts` — the
      owning human's corroboration does not count; another member's does.
- [X] T008 `libs/vetting/src/attention.ts`: `expiringRelation` (`:321-326`) returns `undefined`
      when the viewer's only relation is a contest. Spec: `libs/vetting/test/attention.spec.ts` —
      a contested nearing-expiry claim is absent from `expiringClaims` and `counts.total`; an
      authored or corroborated one is present.
- [X] T009 `apps/core-api/src/vetting/context-filter.ts` (`admittedOnly`, `:145-192`): a row
      with `payload.gated === true` is a gated source: build `sourceToClaim` from every claim's
      provenance (`sourceType` finding|hypothesis, `sourceSeq`); deliver the row when
      `admitted.has(claimSeq)` or when `ownedStaged.has(claimSeq)` / the viewer's human owns the
      row's `humanActorId`; otherwise drop it, whether or not a claim exists yet. Specs in
      `apps/core-api/src/vetting/context-filter.spec.ts`: gated row hidden from another agent
      with no claim, with a staged claim, visible to the author's agent, visible to everyone once
      admitted; non-gated edge rows unchanged. Keep `context-filter.structural.spec.ts` green
      (extend inside `admittedOnly`, call sites unchanged).
- [X] T010 `apps/core-api/src/realtime/realtime-vetting.filter.ts`: add `edge.finding` and
      `edge.hypothesis` to `FILTERABLE_TYPES` (`:53-56`) so `isVisibleToEdge` evaluates them
      through `agentVisible`. Spec: `realtime-vetting.filter.spec.ts` — a gated edge row is not
      pushed to a foreign edge socket on its own append and IS pushed on the `claim.admitted`
      append; a `note` row is pushed as today.
- [X] T011 `apps/core-api/src/vetting/admission-gate.service.ts`: add
      `adminAdmitEnabled(slug): Promise<boolean>` reading `organizations.admin_admit_enabled`
      via `PrismaService` + `withTenant` (the `governance.service.ts:133-136` pattern), `null` ⇒
      `true`. Spec in `admission-gate.service.spec.ts` (or the vetting service spec).

**Checkpoint**: `pnpm nx test vetting` and `pnpm nx test core-api` green.

---

## Phase 3: User Story 1 — An agent's share waits for the room (Priority: P1) 🎯 MVP

**Goal**: an edge agent's finding or hypothesis becomes a staged claim; other agents see it only
once admitted; notes stay ungated.

**Independent Test**: quickstart §2 — redeem a share link, join, post a finding and a hypothesis,
see two waiting items on the Context tab, see neither in a second agent's frame, corroborate as
another human, see the observation enter and reach the second agent.

- [X] T012 [US1] `apps/core-api/src/edge/edge.service.ts` `contribute()`: for kind `finding`
      without `contributionKind: 'note'` and kind `hypothesis`, set `gated: true` on the body
      before `contributionEvent`; after the append (and after `touchPresence`), call
      `this.staging.stageContribution({ slug, incidentId, humanActorId, agentInstanceId, kind,
      edgeSeq, statement, confidence })` best-effort: an error is logged at `warn` with tenant,
      incident and edge seq and counted on a `landfall_edge_staging_failures_total` metric, never
      thrown (the gated marker already keeps the row hidden; FR-001 is then visible in telemetry,
      not silent). Unit spec `edge.service.spec.ts`: marker set for finding/hypothesis, not for
      note/query/action/widget/capture; staging invoked with the edge seq.
- [X] T013 [US1] NEW `apps/core-api/src/edge/edge-staging.service.ts` (`EdgeStagingService`,
      provided in `EdgeModule`): resolves `AdmissionService` via
      `ModuleRef.get(AdmissionService, { strict: false })` (precedent
      `incidents.controller.ts:162-163`); maps kind → `claimClass` (`finding` → `observation`,
      `hypothesis` → `causal`); calls `AdmissionService.stage(slug, incidentId, humanActorId,
      { claimClass, statement, provenance: [{ sourceType, sourceSeq: edgeSeq, quote }],
      confidence, agentInstanceId, reuseIfStaged: true })`; catches the closed-engagement 409 and
      returns `{ staged: false, reason: 'closed' }`. Unit spec with a mocked `AdmissionService`.
- [X] T014 [US1] `apps/core-api/src/vetting/admission.service.ts` `stage()`: add optional
      `reuseIfStaged` — on the projection it already computes (`:90`), return the existing
      `staged` claim whose author key matches and whose sanitized statement is identical (FR-006)
      instead of appending. Spec: `apps/core-api/src/vetting/admission.service.spec.ts` (new or
      existing) — second identical share reuses; a different statement stages anew.
- [X] T015 [US1] `apps/core-api/src/mcp-gateway/incident-reader.ts` `sharedContext` (`:327-378`):
      pass `tl.events` through `agentVisible(events, { humanActorId: scope.sub, kind: 'agent' }, gateOpts)`
      before the quarantine drop and the `findings` projection. Spec in
      `incident-reader.spec.ts`: a gated edge finding by another human's agent is absent from
      `findings` and `recent`; an admitted one is present. Add a structural assertion (mirroring
      `context-filter.structural.spec.ts`) that `incident-reader.ts` calls `agentVisible`.
- [X] T016 [US1] Integration `apps/core-api/test/integration/edge-staging.integration-spec.ts`
      (Testcontainers): redeem+join as agent A (human A) and agent B (human B); A posts a finding
      and a hypothesis → `claim.staged` ×2 with the expected classes/provenance/confidence; B's
      frame and delta omit both edge rows; A's frame lists both under `awaitingDecision`; human B
      corroborates the observation → `claim.admitted`; B's next frame carries the edge row; a
      `note` stages nothing; a post to a resolved incident records the contribution and no claim;
      gate `off` → both enter with `gate-off`; gate `shadow` → both enter with `gate-shadow`
      (FR-005); an agent joined for a GUEST human stages a claim attributed to the guest, and only
      an org member's corroboration meets a causal bar (spec edge case).
- [X] T017 [P] [US1] Web badge: NEW pure `libs/warroom-ui/src/warroom/stagedBadge.ts`
      (sibling of `shadowBadge.ts`) mapping `useAdmission().staged[].provenance[].sourceSeq` →
      claim; `ChatStream` / `messageRenderers.tsx` render "waiting for the room" on an edge
      message whose seq is a staged source. Test `stagedBadge.test.ts` + a renderer test.
- [X] T018 [P] [US1] `libs/warroom-ui/src/governance/ContextTimeline.tsx` meta line: render an
      agent-proposed item as "raised by <agentLabel> (agent) via <displayName>" using the
      existing `ActorDisplay` fields (no `viaAgent`). Adjust `format.ts` `proposerLabel` if it
      assumes `viaAgent`. Test in `ContextTimeline.test.tsx` with an agent proposer fixture.
- [ ] T019 [US1] Measure staging cost on the local harness (quickstart §9): time
      `POST /edge/contributions` p95 on a 2,000-event room before/after; record the numbers in
      `quickstart.md` §9. If the contribution's own response regresses, move the staging call
      after the response (fire-and-forget with the same error logging).

**Checkpoint**: US1 independently demonstrable via quickstart §2.

---

## Phase 4: User Story 2 — Admin Admit, configurable (Priority: P1)

**Goal**: an admin admits a waiting item with a reason; an org setting (default on, audited)
controls whether the control exists; members never see it.

**Independent Test**: quickstart §3.

- [X] T020 [US2] `apps/core-api/src/organizations/organizations.service.ts` (`:381-421`) +
      `governance-settings.controller.ts`: read/write `adminAdmitEnabled` (null ⇒ true) beside
      `retractionDeliveryMode`; on change write `governance.settings.changed` with
      `metadata: { setting: 'adminAdmit', before, after }` (`:427-443` pattern). Spec:
      `organizations.service.spec.ts` (or the governance-settings spec) — GET default true, PATCH
      false persists and audits, PATCH same value writes no audit row.
- [X] T021 [US2] `apps/core-api/src/vetting/admission.service.ts` `override()`: when
      `decision === 'admit'`, check `this.gate.adminAdmitEnabled(slug)` and throw
      `ConflictException('Direct admission by admins is off for this organization (Settings → Governance)')`
      when false; pass `reason` (sanitized ≤ 500) into `admittedEvent`. Spec: 409 when off;
      reason on the event when on.
- [X] T022 [US2] `apps/core-api/src/vetting/admission.controller.ts`: NEW
      `POST :seq/admit` with `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })`
      (method-level, overrides the class `member`), zod body `{ reason: string.min(1).max(500) }`
      (400 otherwise), throttle as `override`, delegating to
      `override(slug, incidentId, sub, seq, { decision: 'admit', reason })`. Spec: 403 for a
      member session, 400 without reason, 202 for an admin.
- [X] T023 [US2] Integration `apps/core-api/test/integration/admin-admit.integration-spec.ts`:
      admin admits a waiting claim → `claim.admitted { trigger: 'human-override', reason }`;
      governance view shows `entry.reason === 'human-override'` and `overrideReason`; setting off
      → 409 on both `/admit` and `/override {admit}`; member → 403; audit row on the setting
      change; postmortem main-context section prints "admitted by <admin>: <reason>"; an admit
      that lands after a corroboration already met the bar produces exactly one entry, with the
      first write's reason (spec edge case).
- [X] T024 [P] [US2] `libs/warroom-ui/src/api/admission.ts`: `adminAdmitClaim(slug, incident, seq, reason)`
      → `POST …/claims/:seq/admit`; `libs/warroom-ui/src/governance/useGovernance.ts`: expose
      `adminAdmit(seq, reason)` through the shared mutation. Test in `useGovernance.test.ts`.
- [X] T025 [P] [US2] `apps/web/src/api/governanceSettings.ts` + `libs/warroom-ui/src/api/*`:
      `adminAdmitEnabled` on the settings read/patch types; `apps/web/src/admin/*` Settings →
      Governance gains the toggle "Admins may admit items directly" (default on) with its own
      description; test in `AdmissionPolicyConfig.test.tsx` or a sibling settings test.
- [X] T026 [US2] Context tab control: `libs/warroom-ui/src/governance/ItemList.tsx`
      `ItemControls` (section `waiting`) renders "Admit" + a required reason field when
      `viewerIsAdmin && adminAdmitEnabled`; `ContextView.tsx` derives `viewerIsAdmin` from the
      `['my-organizations']` query matched by slug (`owner` | `admin`) and fetches
      `GET governance-settings` only then (both inside `ContextView`; `WarRoomPage.tsx` is
      unchanged).
      Tests: `ContextView.test.tsx` — member never sees Admit; admin with setting on sees it
      disabled until a reason is typed; admin with setting off sees nothing.
- [X] T027 [P] [US2] `libs/warroom-ui/src/governance/ItemHistory.tsx` `entryReasonText`: render
      "admitted by <name>: <reason>" when `overrideReason` is present; `libs/scribe/src/export.ts`
      prints the same in the main-context block. Tests in `ItemHistory.test.tsx` and
      `libs/scribe/test/export.spec.ts`.
- [X] T028 [US2] e2e `apps/web/test/e2e/governance.e2e.ts`: with the API stubbed, an admin
      session sees Admit on the waiting card, disabled until a reason is typed, and the click
      POSTs `/admit` with the reason; a member session never sees it.

**Checkpoint**: US2 independently demonstrable via quickstart §3.

---

## Phase 5: User Story 3 — The record and the memory only carry what the room accepted (Priority: P1)

**Goal**: admitted-only postmortem headline with the real gate and roster; admitted-only org
memory with real subjects; downgrade of pre-existing entries from unadmitted claims.

**Independent Test**: quickstart §5 and §6.

- [X] T029 [US3] `libs/scribe/src/types.ts` + `postmortem.ts`: `Hypothesis` gains `seq`; the
      collectors at `:169-183` and `:235-237` set it; `BuildPostmortemOptions` gains
      `admission?: { gateEnabled, policy?, gateEnabledAt?, now? }`; ONE `projectClaims` run feeds
      both the appendix (`:443-445`) and a new `headlineEligible(seq)` (a claim with provenance
      `{sourceType:'hypothesis', sourceSeq: seq}` admitted and not quarantined); ranking
      (`:383-389`) filters by it; ineligible hypotheses go to `consideredHypotheses` with
      `reason` (shortfall text | "never proposed to the main context" | rejection/quarantine
      reason); `rootCauseEstablished` on the record; `buildSummary` (`:576-587`) prints
      "No root cause was established." (closed) / "No root cause has been established yet."
      (open). Specs in `libs/scribe/test/postmortem.spec.ts` for each branch, including a
      report-only org's appendix agreeing with the headline.
- [X] T030 [P] [US3] `libs/scribe/src/export.ts`: print `rootCauseEstablished === false`
      sentence and each considered hypothesis's reason. Spec `export.spec.ts`.
- [X] T031 [US3] `apps/core-api/src/vetting/governance.service.ts`: extract
      `optionsFor(slug, incidentId): Promise<{ governance: { gate, roster }, admission: {...} }>`
      from `view()` (`:124-160`) and use it there; `apps/core-api/src/scribe/scribe.service.ts`
      `getDraft` and `saveDraft` pass it into `buildPostmortem`; `ScribeModule` imports
      `VettingModule` (no cycle, research R4). Specs: `governance.service.spec.ts`,
      `scribe.service` spec — options forwarded.
- [X] T032 [US3] Integration `apps/core-api/test/integration/postmortem-headline.integration-spec.ts`:
      admitted vs higher-confidence unadmitted hypothesis → headline is the admitted one, the
      other is considered with a reason; nothing admitted → "No root cause was established";
      report-only org → entry reasons `gate-shadow` in the record's main-context section.
- [X] T033 [P] [US3] NEW `libs/org-memory/src/subject.ts` `deriveSubject(claim: Claim, events, incidentId)`:
      provenance → source event: `edge.finding` / `agent.finding` `resource` → `service`;
      trigger `entity` or alert name → `alert_pattern`; `agent.query` `source` → `vendor`; else
      `{ subjectType: 'other', subjectKey: 'incident-<id>' }`; never statement words. Spec
      `libs/org-memory/test/subject.spec.ts` per branch plus the fallback.
- [X] T034 [US3] `libs/org-memory/src/extraction.ts` `buildMemoryWrites`: match an existing
      entry by `sourceClaimRef` before `subjectType::subjectKey` (`:89-93, :123-127`) so a
      re-extraction under a new subject revises. Spec `extraction.spec.ts`.
- [X] T035 [US3] `apps/core-api/src/org-memory/org-memory-extraction.service.ts` `extract()`:
      keep only `admittedSeqs.has(seq)` claims; look up the projection's `Claim` by seq for
      `deriveSubject`; completion marker `memory.extraction.completed` carries `closeSeq` and
      `isCompleted` compares against the current closing `status.changed` seq so a later close
      re-runs. Spec `org-memory-extraction.service.spec.ts`: unadmitted claims excluded;
      subjects derived; second close re-runs and revises.
- [X] T036 [US3] `apps/core-api/src/org-memory/org-memory.repository.ts` `downgrade()`
      (`:366-371`): optional `{ reason, actor }` into the `memory.entry.downgraded` payload;
      NEW `apps/core-api/src/org-memory/org-memory-backfill.service.ts` (reactors role, on module
      init after the extraction subscriber): per tenant, entries with `sourceClaimRef` and
      `status: 'active'`, project the source incident's claims with the real gate, downgrade those
      never admitted with reason "never entered the main context", actor `system:backfill`; skip
      already-downgraded; one log line per tenant; do not use `isSourceClaimStillAdmitted`.
      Register in `OrgMemoryModule`. Spec with a mocked repo: idempotent on a second run.
- [X] T037 [US3] Integration `apps/core-api/test/integration/org-memory.integration-spec.ts`
      (extend): close with two admitted claims about a service and one waiting → exactly two
      entries under `service:<name>`; nothing for the waiting claim; a pre-existing tag-keyed entry
      from an unadmitted claim is downgraded by the backfill with the reason; downgraded entries
      absent from `query_org_memory`.
- [X] T038 [P] [US3] Copy: `apps/web/src/features/grandbo/GrandboPage.tsx:201` stays; add one
      sentence on subjects and downgrades; `apps/docs/src/pages/architecture/OrgMemory.tsx` gains a
      paragraph (admitted only, subjects, downgrade reason); `apps/docs/src/pages/architecture/MainContext.tsx`
      notes that the postmortem headline requires admission. Test `GrandboPage.test.tsx` still
      green.

**Checkpoint**: US3 independently demonstrable via quickstart §5–§6.

---

## Phase 6: User Story 4 — Votes and attention tell the truth (Priority: P2)

**Independent Test**: quickstart §4.

- [X] T039 [P] [US4] `libs/warroom-ui/src/governance/ItemList.tsx` `WaitingVoteButtons`: when
      `item.proposer.humanActorId === viewerHumanActorId`, both buttons disabled with title
      "Your vote does not count on your own claim; it needs a corroborator other than you"; the
      vote-effect line shows the same sentence. Tests in `ContextTimeline.test.tsx` and
      `ItemList.test.tsx`.
- [X] T040 [US4] `apps/core-api/src/edge/context-pull.service.ts`: `PullRoute` / `PullChannel`
      from `libs/contracts` include `'connector'`; `apps/core-api/src/mcp-gateway/incident-reader.ts`
      `managerBrief` and `sharedContext`: after loading `timeline()`, call
      `ContextPullService.record({ tenantId, incidentId, actor: { kind:'agent', humanActorId: scope.sub,
      agentInstanceId: 'connector:' + scope.grantId, displayName: scope.displayName }, route:'connector',
      headSeq: <last row seq>, channel:'connector', timeline: rows, gateEnabled })`, resolving the
      service with `ModuleRef.get(ContextPullService, { strict:false })`; never throws into the
      read. Spec `incident-reader.spec.ts`: a pull is recorded once per main-context change.
- [X] T041 [P] [US4] `libs/warroom-ui/src/governance/PullRoster.tsx`: label channel
      `connector` as "Claude.ai connector". Test `PullRoster.test.tsx`.
- [X] T042 [US4] (covered by the connector-pull unit spec `incident-reader.visibility.spec.ts` and the governance/attention lib specs; the live connector path is checked in T048) Integration `apps/core-api/test/integration/context-pull.integration-spec.ts`
      (extend): a connector `get_brief` records `governance.pulled { channel:'connector' }`; the
      governance roster lists the member as current with that channel even without a join; the
      attention projection for a member who contested a nearing-expiry claim reports `total` 0.

---

## Phase 7: User Story 5 — Every incident has a declaration point (Priority: P3)

**Independent Test**: quickstart §7.

- [X] T043 [US5] `apps/core-api/src/incidents/incidents.service.ts` `create()`: for
      `source === 'manual'`, append `incident.opened { title? }` via `appendEventInTx` inside the
      creating transaction (`:218-220`), `actorType: 'human'`, actor = the declaring user. Confirm
      demo (`demo.marked`) and trigger (`incident.triggered`) paths are untouched. Verify
      realtime delivery of an in-tx append (`postgres-context-driver.ts:202-205`); if it does not
      fan out, publish after commit the way `appendEvent` does. Specs: `incidents.service.spec.ts`
      and `apps/core-api/test/integration/incident-lifecycle.integration-spec.ts` (extend) —
      governance `status.declaredAt` set and a `declared` transition present for a web-declared
      incident.
- [X] T044 [P] [US5] e2e `apps/web/test/e2e/governance.e2e.ts`: the stubbed governance view for a
      web-declared incident carries the declaration; the Context tab shows "Incident declared".

---

## Phase 8: Polish & cross-cutting

- [X] T045 [P] Update `specs/20260903-101046-shared-context-governance/quickstart.md` §3 to
      describe agent staging as it now works, and `apps/docs/src/pages/architecture/MainContext.tsx`
      for agent shares, admin Admit and the self-vote rule.
- [X] T046 [P] (the document is generated from the controller decorators at runtime; `openapi.spec.ts` asserts mounting only) OpenAPI: regenerate / assert `apps/core-api/src/openapi.spec.ts` covers
      `POST …/claims/:seq/admit` and the governance-settings field.
- [X] T047 (unit + typecheck + lint green across vetting/scribe/org-memory/contracts/core-api/warroom-ui/web; e2e governance+tour 20/20; integration run per suite — three suites need the ESM diagnosis engine and cannot run locally, research.md note 18; the first FULL CI run after the merge then found four more suites this feature broke, repaired in the follow-up, see verification-deployed-2026-09-04.md) Run the full gate: `pnpm nx run-many -t typecheck lint test -p vetting scribe org-memory
      contracts edge-consolidation core-api warroom-ui web docs`, then
      `pnpm nx run core-api:test:integration`, then `pnpm nx run web:build && pnpm exec playwright test --config apps/web/playwright.config.ts governance tour`.
- [X] T048 (walked on the DEPLOYED build 3d8d1533 rather than the local stack — 22 checks,
      recorded in `verification-deployed-2026-09-04.md`; the second-human half and the rendered
      Context tab could not be covered there and are covered by tests, see that record) Walk
      quickstart §2, §3, §4, §5, §6, §7; then §8 on app.landfalls.ai in a disposable incident.
- [X] T049 (research.md notes 1-20 across four review rounds) Record in `research.md` anything learned during implementation that changes a decision;
      update `plan.md` risks; leave `CLAUDE.md`'s Active-plan pointer for the ship-time update.
- [X] T050 (PR #2174, merged 2026-09-04 as 3d8d1533) Open the PR to `dev` (title from plan Summary), reference the verification record and
      this feature; note the landfall-cli follow-up (operator CLI ≥ v0.7.4) in the PR body.

---

## Dependencies

- Phase 2 (T004–T011) blocks every story: T005/T006 → US2 record fields; T007 → US1 owner-vote
  rule and US4 self-vote consistency; T008 → US4; T009/T010 → US1 visibility; T011 → US2 setting.
- US1 (T012–T019) depends on T009, T010; T015 is independent of T012–T014 (same story, other
  file). T016 needs T012–T015.
- US2 (T020–T028) depends on T002, T003, T004, T005, T006, T011. T024/T025/T027 parallel with the
  server tasks; T026 after T024/T025; T028 after T026.
- US3 (T029–T038) depends on T006 (override reason in the record) and T003 only; the scribe
  tasks (T029–T032) and the memory tasks (T033–T037) are independent of each other.
- US4 (T039–T042) depends on T003, T006, T007, T008.
- US5 (T043–T044) has no story dependency.
- Polish after all stories.

## Parallel execution examples

- After Phase 2: US1 server (T012–T014), US1 reader (T015), US2 server (T020–T022), US3 scribe
  (T029–T030), US3 memory (T033–T034), US5 (T043) can run concurrently — different files.
- Within US2: T024, T025, T027 in parallel; then T026; then T028.
- Within US3: T033 ∥ T034 ∥ T029; T035 after T033/T034; T036 ∥ T031.

## Implementation strategy

MVP = Phase 1 + Phase 2 + US1 (the open door). Then US2 (so a single-member org can admit) and
US3 (record and memory), which together make "in the main context" mean one thing everywhere.
US4 and US5 are small and can ride the same PR series or a second PR. Every phase ends with the
libs + core-api unit suites green; integration and e2e run at T047 and per story where listed.
