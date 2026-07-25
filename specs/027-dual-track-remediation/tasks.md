# Tasks: Dual-Track Remediation (Fast Stabilization + Root-Cause Mitigation)

**Feature**: `027-dual-track-remediation` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

## Format: `[ID] [P?] [Story] Description`
- **[P]** = parallelizable (different files, no dependency on an incomplete task)
- **[Story]** = US1 (fast fix) / US2 (mitigation) / US3 (combined live widget)
- Tests requested (Principle VII): pure-lib gate tests + a Testcontainers integration test.

## Path Conventions
- Pure lib: `libs/dual-track/src/*`, tests `libs/dual-track/test/*`
- Backend wiring: `apps/core-api/src/diagnosis/*`, `apps/core-api/src/remediation/*`
- Web: `apps/web/src/*`
- Integration test: `apps/core-api/test/integration/*`

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Scaffold the `libs/dual-track` Nx library (package.json, `tsconfig.json`/`tsconfig.spec.json`, `jest.config.ts`, `src/index.ts`) mirroring `libs/remediation`.
- [X] T002 [P] Register `libs/dual-track` path in the workspace `tsconfig.base.json` `paths` so core-api can import `@landfall/dual-track`.

## Phase 2: Foundational (Blocking Prerequisites)

- [X] T003 Define `libs/dual-track/src/types.ts`: `RemediationTrackKind`, `ProposalKind`, `ProvenanceRef`, `TrackProposal`, `FastStabilizationProposal`, `ProductionMitigationProposal`, `RemediationTracks`, and the `RemediationEvent` shape (reuse the 007 subset).
- [X] T004 Define `libs/dual-track/src/events.ts`: `DUAL_TRACK_EVENT_TYPES`, `trackProposedEvent()`, `isTrackProposal()`, and the version reuse of `libs/remediation` `versionOf` (import, don't duplicate).
- [X] T005 Export the public surface in `libs/dual-track/src/index.ts` per contracts/dual-track.md.

## Phase 3: User Story 1 - Fast stabilization fix (Priority: P1) 🎯 MVP

**Goal**: Agent always produces a temporary fast-stabilization proposal (what/why/blast-radius/undo) with a follow-up pointer, propose-only.

### Tests for User Story 1 ⚠️ (write first, must fail)
- [X] T006 [P] [US1] `libs/dual-track/test/proposal-builder.spec.ts`: `buildFastStabilization` sets `temporary===true`, requires `blastRadius`+`undo`, throws if `followUpMitigationId` missing when a mitigation exists (FR-003/FR-004); enforces `provenance>=1 || insufficientEvidence` (SC-006).
- [X] T007 [P] [US1] `libs/dual-track/test/tracks.spec.ts` (fast lane): `projectTracks` returns a fast lane; two fast proposals → later wins, earlier → history superseded; empty → `kind:'none'` (FR-010/FR-014/SC-001).

### Implementation for User Story 1
- [X] T008 [US1] Implement `libs/dual-track/src/proposal-builder.ts` `buildFastStabilization()` → a `TrackProposalInput` (track=`fast-stabilization`) that maps 1:1 onto feature-007 `ProposalInput`.
- [X] T009 [US1] Implement the fast-lane fold in `libs/dual-track/src/tracks.ts` `projectTracks()` (latest-supersedes, `none` sentinel, history) — pure & total.
- [ ] T010 [US1] Extend `apps/core-api/src/remediation/remediation.service.ts` `propose()` to carry/persist `track` (+ track metadata) through `agent.remediation.proposed`; `list()` includes `track`. No change to approve/execute/guard.
- [ ] T011 [US1] In `apps/core-api/src/diagnosis/diagnosis.service.ts`, on the initial run emit a fast-stabilization proposal via the builder (with provenance from findings) when a qualifying finding exists.

**Checkpoint**: A fast-stabilization proposal appears for an incident, labeled temporary, propose-only, with blast-radius/undo/follow-up.

## Phase 4: User Story 2 - Root-cause production mitigation (Priority: P1)

**Goal**: Agent always prepares a durable mitigation referencing the root cause (or honest "undetermined"), independently approvable.

### Tests for User Story 2 ⚠️
- [X] T012 [P] [US2] `libs/dual-track/test/proposal-builder.spec.ts` (mitigation): `buildProductionMitigation` requires `rootCause`+`stableFix` OR sets `kind:'none'`+`rootCauseUndetermined` with no fabricated fix (FR-005/FR-014).
- [X] T013 [P] [US2] `libs/dual-track/test/tracks.spec.ts` (independence): fast & mitigation get distinct `remediationId`s; superseding one lane doesn't touch the other (FR-007).

### Implementation for User Story 2
- [X] T014 [US2] Implement `buildProductionMitigation()` in `proposal-builder.ts` (track=`production-mitigation`, root cause + confidence from the leading hypothesis, honest `none` when undetermined).
- [X] T015 [US2] Extend `projectTracks()` for the mitigation lane (distinct id, independent supersession) in `tracks.ts`.
- [ ] T016 [US2] In `diagnosis.service.ts`, emit the mitigation proposal alongside the fast fix; set the fast fix's `followUpMitigationId` to the mitigation's id.

**Checkpoint**: Both tracks present with distinct ids; each independently approvable via the reused 007 endpoints; mitigation honest when root cause unknown.

## Phase 5: User Story 3 - Both tracks in one live widget (Priority: P2)

**Goal**: A single `w-remediation` widget shows both lanes and stays live as the investigation evolves; frozen on incident close.

### Tests for User Story 3 ⚠️
- [X] T017 [P] [US3] `libs/dual-track/test/widget.spec.ts`: `buildRemediationWidget(tracks)` renders both lanes distinctly, shows the temporary badge + follow-up pointer, and an author/provenance hint per line.
- [ ] T018 [US3] `apps/core-api/test/integration/dual-track.integration-spec.ts` (Testcontainers): agent emits both tracks → `w-remediation` upserted; a human finding refreshes the affected track (supersede + re-upsert); approving the fast fix doesn't approve the mitigation; incident close freezes updates.

### Implementation for User Story 3
- [X] T019 [US3] Implement `libs/dual-track/src/widget.ts` `W_REMEDIATION_ID` + `buildRemediationWidget()`.
- [ ] T020 [US3] Add `apps/core-api/src/diagnosis/remediation-widget.ts` (shared definition, mirrors `status-widget.ts`) and upsert `w-remediation` from the initial run in `diagnosis.service.ts`.
- [ ] T021 [US3] Extend `apps/core-api/src/diagnosis/chat-reaction.service.ts`: on a qualifying human message/finding, recompute the affected track via `projectTracks`, append the superseding proposal + optional `agent.remediation.superseded` marker, and re-upsert `w-remediation` (freeze when incident not open).
- [ ] T022 [US3] Add `GET …/remediation/tracks` in `apps/core-api/src/remediation/remediation.controller.ts` returning `projectTracks(...)` (incident-scoped, tenant-isolated).
- [ ] T023 [P] [US3] Web: render the `w-remediation` widget in `apps/web/src/` — two visibly-distinct sections (Fast fix [temporary badge] vs Root-cause mitigation), follow-up pointer, provenance hint; reuse the live-canvas widget plumbing.

## Phase 6: Polish & Cross-Cutting

- [ ] T024 [P] Update the postmortem/remediation ledger (feature 008) to group entries by `track` so the draft distinguishes temporary vs durable fixes.
- [ ] T025 [P] Docs: note the two tracks + `w-remediation` + `GET /remediation/tracks` in `EDGE_AGENT_INTEGRATION.md`/README as appropriate; add a config flag if generation needs one (default ON with diagnosis).
- [ ] T026 Run `pnpm nx test dual-track` + the integration spec + `pnpm lint`/`typecheck`; mark tasks complete.

---

## Dependencies & order
- Setup (T001–T002) → Foundational (T003–T005) → US1 (T006–T011) → US2 (T012–T016) → US3 (T017–T023) → Polish (T024–T026).
- US1 is the MVP and independently testable. US2 depends on the builder/projection scaffolding from US1's files (shared `proposal-builder.ts`/`tracks.ts`), so its impl tasks are sequential with US1's on those files. US3 depends on both lanes existing.
- `[P]` tasks touch distinct files (separate test files, web vs backend, docs).

## Parallel opportunities
- T002 ∥ (after T001). Test files T006/T007, T012/T013, T017 are `[P]` among themselves (distinct files) but precede their impl. T023 (web) ∥ backend US3 tasks. T024/T025 ∥ in polish.

## MVP scope
US1 alone (through T011) delivers a demonstrable fast-stabilization proposal. US1+US2 delivers the full dual-track proposal pair; US3 makes it live on the canvas.
