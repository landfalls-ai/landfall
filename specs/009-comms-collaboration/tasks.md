# Tasks: Comms Collaboration (009)

**Feature**: `009-comms-collaboration` | MVP = Phase 1 + 2 + US1. Gate = the pure formatter + send-gate spec.

## Phase 1: Setup
- [x] T001 Scaffold `libs/comms` (configs mirror `libs/scribe`); add `@landfall/comms` to `tsconfig.base.json`.

## Phase 2: Foundational
- [x] T002 `libs/comms/src/types.ts` — StatusUpdateDraft, OutboundMessage state, CommsAdapter/AdapterResult, events.
- [x] T003 `libs/comms/src/format.ts` — `buildStatusUpdate(state)` + `buildMilestoneMessage(event)`; `src/gate.ts`
      — `canSend(state, hasAdapter)` (mirrors 007); `src/adapter.ts` port + `src/simulation-adapter.ts`; event
      builders (drafted/approved/sent/failed/inbound); `versionOf`. Barrel `index.ts`.

## Phase 3: User Story 1 — Status-update draft (P1) 🎯 MVP
- [x] T004 [US1] `apps/core-api/src/comms/comms.service.ts` — status-update projection + draft/approve/send
      (gated, simulation adapter) + inbound. `comms.controller.ts` + `comms.module.ts` + register in `app.module.ts`.
- [x] T005 [P] [US1] `libs/comms/test/comms.spec.ts` — status-update includes severity/impact/status/next-update;
      no-send-without-approval; human-only; at-most-once; version binding; no-adapter; simulation labels simulated.

## Phase 4: User Story 2 — Approval-gated mirror (P2)
- [x] T006 [US2] Milestone message drafting + the gated send path proven in the spec (reuses the gate).

## Phase 5: User Story 3 — Inbound context (P3)
- [x] T007 [US3] `POST comms/inbound` appends read-only `comms.inbound`; web renders it as attributed context.

## Phase 6: Polish
- [x] T008 [P] Web: a Comms panel (status-update draft + Approve & send, simulated). Docs note real adapters are creds-gated.

## Dependencies & MVP
- Setup (T001) → Foundational (T002–T003) → US1 (T004–T005) = MVP.
- Gate: `pnpm nx run-many -t typecheck` + `pnpm nx run comms:test`.
- Deferred (tracked): real Slack/Teams adapters (creds-gated), booted-Nest integration test.
