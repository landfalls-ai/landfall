# Tasks: Edge-Agent Consolidation (006)

**Feature**: `006-edge-agent-consolidation` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

MVP = Phase 1 + 2 + US1. Tests via the pure projection lib (gate). `[P]` = parallelizable.

## Phase 1: Setup
- [x] T001 Scaffold `libs/edge-consolidation` (project.json, package.json, tsconfig.lib/spec, jest.config)
      mirroring `libs/dashboard-engine`; add `@landfall/edge-consolidation` to `tsconfig.base.json` paths.

## Phase 2: Foundational
- [x] T002 `libs/edge-consolidation/src/types.ts` — actor model (`ActorRef`), `EDGE_EVENT_TYPES`,
      `PresenceEntry`, `ActivitySummaryItem`, contribution/edge event payload types.
- [x] T003 `libs/edge-consolidation/src/events.ts` — builders that produce `{type, payload}` for
      joined/heartbeat/left/finding/query/hypothesis/action-proposed with the actor-model fields.
- [x] T004 `libs/edge-consolidation/src/projections.ts` — pure `projectPresence(events, nowMs, staleMs)`,
      `projectActivitySummary(events, nowMs, staleMs)`, `filterTrail(events, humanActorId, agentInstanceId?)`.
      Barrel `src/index.ts`.

## Phase 3: User Story 1 — Consolidate multiple members onto one timeline (P1) 🎯 MVP
- [x] T005 [US1] `apps/core-api/src/edge/edge.service.ts` — `join/heartbeat/leave/contribute` append via
      `IncidentsService.appendEvent` (humanActorId = session sub; server-issued agentInstanceId);
      `getPresence/getSummary` read the timeline + call the projection lib. Reject cross-incident/collision.
- [x] T006 [US1] `apps/core-api/src/edge/edge.controller.ts` — the `edge/*` routes per the contract,
      guarded by `SessionAuthGuard + PoliciesGuard member`; humanActorId from `req.user.sub` only.
- [x] T007 [US1] `apps/core-api/src/edge/edge.module.ts` (imports IncidentsModule) + register in
      `app.module.ts`.
- [x] T008 [P] [US1] `libs/edge-consolidation/test/projections.spec.ts` — two members' contributions
      consolidate + attribute correctly; presence present/away/left; activity summary names each; trail
      filter is per-member; INV-2 collision + INV-4 propose-only + INV-3 scope regressions.

## Phase 4: User Story 2 — Presence + "who's doing what" (P2)
- [x] T009 [US2] Web: presence roster + live activity summary strip in `WarRoom.tsx` (poll
      `edge/presence` + `edge/summary`).
- [ ] T010 [US2] The central Diagnosis Agent narration can read the summary (expose the projection;
      wiring into the agent stream is minimal — a room-level "roster" line).

## Phase 5: User Story 3 — Per-member sub-tab (P3)
- [x] T011 [US3] Web: a sub-tab selector (All / per member) that filters the shared stream by
      (humanActorId, agentInstanceId) using `filterTrail`; "All" shows the union.
- [x] T012 [US3] Web: render `edge.action.proposed` as an approval-gated proposal (Approve/Not yet),
      propose-only (no execute) — consistent with the 004 remediation proposal card.

## Phase 6: Polish
- [x] T013 [P] Security regression doubles as the injection guard: edge content is displayed as data,
      never interpreted; covered in the projection spec + a controller-level scope check (typecheck).
- [ ] T014 [P] Docs: short note in `EDGE_AGENT_INTEGRATION.md` that the server contract (edge/*) is now
      implemented; CLI/stdio-MCP remains the follow-up.

## Dependencies & MVP
- Setup (T001) → Foundational (T002–T004) → US1 (T005–T008) = MVP (consolidation + attribution +
  projections, gate-tested). US2/US3 are web-side, build on US1.
- Gate: `pnpm nx run-many -t typecheck` + `pnpm nx run edge-consolidation:test`.
- Deferred (tracked): booted-Nest integration test; the `warroom` CLI / stdio-MCP transport.
