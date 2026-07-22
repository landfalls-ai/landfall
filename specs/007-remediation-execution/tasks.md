# Tasks: Remediation Execution (007)

**Feature**: `007-remediation-execution` | MVP = Phase 1 + 2 + US1. Gate = the pure state-machine/guard spec.

## Phase 1: Setup
- [x] T001 Scaffold `libs/remediation` (project.json/package.json/tsconfigs/jest.config) mirroring
      `libs/edge-consolidation`; add `@landfall/remediation` to `tsconfig.base.json`.

## Phase 2: Foundational
- [x] T002 `src/types.ts` — RemediationState, statuses, event payload types, `AdapterResult`, actor refs.
- [x] T003 `src/events.ts` — builders for proposed/approved/executing/executed/failed with actor + version.
- [x] T004 `src/state-machine.ts` — `reduceRemediation(events)` fold → per-remediation state; `versionOf(proposal)`.
- [x] T005 `src/guard.ts` — `canExecute(state, approverIsHuman)` → {ok, reason} enforcing INV-1..4.
- [x] T006 `src/adapter.ts` (`WriteAdapter` port) + `src/simulation-adapter.ts` (dry-run, `simulated:true`). Barrel `index.ts`.

## Phase 3: User Story 1 — Approval-gated execution (P1) 🎯 MVP
- [x] T007 [US1] `apps/core-api/src/remediation/remediation.service.ts` — propose/approve/execute:
      re-derive state from the timeline, apply the guard (human approver, current version, at-most-once,
      adapter exists), invoke the registered adapter, event-source every transition via IncidentsService.
- [x] T008 [US1] `remediation.controller.ts` (propose/approve/execute/list per contract) + `remediation.module.ts`
      (imports IncidentsModule, registers SimulationWriteAdapter) + register in `app.module.ts`.
- [x] T009 [P] [US1] `libs/remediation/test/remediation.spec.ts` — no-execute-without-approval;
      human-only approval (agent rejected); at-most-once; version binding invalidation; no-adapter
      rejected; simulation adapter returns simulated result.

## Phase 4: User Story 2 — Edge-originated, same gate (P2)
- [x] T010 [US2] Promote a 006 `edge.action.proposed` into a `remediation.proposed` (origin 'edge' +
      agentInstanceId) so it uses the identical executor; assert attribution in the spec.

## Phase 5: User Story 3 — Consolidated for postmortem (P3)
- [x] T011 [US3] Web: wire the proposal card's **Approve** → POST approve then execute; show
      approved/executing/executed|failed + `simulated` label; the trail shows in the member sub-tab (006).

## Phase 6: Polish
- [x] T012 [P] Security regression in the spec: injected content cannot drop the gate, widen adapter
      scope, or pick another adapter; default stays dry-run.
- [ ] T013 [P] Docs: note the WriteAdapter port + that real adapters are a creds-gated follow-up.

## Dependencies & MVP
- Setup (T001) → Foundational (T002–T006) → US1 (T007–T009) = MVP (gated executor, dry-run, gate-tested).
- Gate: `pnpm nx run-many -t typecheck` + `pnpm nx run remediation:test`.
- Deferred (tracked): real write adapters (creds-gated), booted-Nest integration test.
