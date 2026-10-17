# Implementation Plan: Handoff Brief

**Branch**: `20261017-103618-handoff-brief` | **Date**: 2026-10-17 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20261017-103618-handoff-brief/spec.md`

## Summary

Render the war room's existing context-frame brief (feature 116: established / working theory / disproved / open / awaiting decision) as one **Known / Tried / Pending** catch-up. Deliver it at three moments with no new judgement and no model call:

1. **Shift handoff (P1).** On every tick, the existing `OnCallHandoffSweepService` delivers any recorded handoff from the last 24 h that has no `catchup.sent` yet, so a crash cannot lose one. The brief goes to the incoming responder through the existing comms gate: a draft keyed for at-most-once, an honest system approval for the named rule `catch-up-brief`, then one send. Channel choice and the org egress switch are the paging path's own.
2. **Late join (P2).** Add a member-guarded `GET …/catch-up` route and a dismissible `CatchUpCard` at the top of the chat column. Dismissal is remembered per browser, the room's existing `lastSeen` pattern. Harness agents get the same sections as `brief.catchUp` inside the frame they already read through `get_brief`.
3. **Resolve (P3).** A bus listener (`reactors` role) on `status.changed` into a resolved status posts one summary into the room as a `catchup.sent` event. It also sends that summary to the mirrored incident channel through the same gate.

Every send or post is one server-only `catchup.sent` timeline event, deduplicated on a trigger key by re-reading the timeline before writing.

## Technical Context

**Language/Version**: TypeScript 5 (Node 20), React 18
**Primary Dependencies**: NestJS (existing core-api), `@landfall/context-frame`, `@landfall/oncall`, `@landfall/comms`, `@landfall/events` bus. No new dependency.
**Storage**: Postgres `timeline_events` only. No migration, no new table.
**Testing**: Jest unit tests (libs + core-api), Testcontainers integration (`apps/core-api/test/integration`), Vitest/RTL for `libs/warroom-ui`.
**Target Platform**: core-api (Linux container), web SPA.
**Project Type**: monorepo web service + SPA.
**Performance Goals**: The handoff brief goes out within the handoff sweep tick that records the handoff (10-minute cadence, SC-001 allows 15 minutes). The resolve summary goes out within seconds of the bus event.
**Constraints**: deterministic output (SC-003); quarantine and working-theory rules (SC-004); at-most-once per trigger across replicas (SC-002).
**Scale/Scope**: one brief per handoff or resolve; card reads are one frame read plus one join-state read per room open.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infrastructure built. Reuses the comms adapters (`libs/comms`), the outbox and event bus (`@landfall/events`), the `ScheduledJobRegistry` lock, and the frame projection (`libs/context-frame/src/brief.ts` `assembleFrame`). The only new code is a pure renderer and the wiring. |
| II. Security & tenant isolation | PASS | The new route sits on the existing member-guarded `OnCallController` guard stack. Every read goes through `RoomStateService.readFrame` and `OnCallService` (`withTenant` plus an explicit tenant filter). `catchup.sent` is added to `SERVER_ONLY_EVENT_TYPES`, so no member or agent can forge a "delivered" record (research R6). External messages carry only the human-readable incident id (`{org} {number}`) and a room link, never raw ids (FR-007). |
| III. Stateless & N-up safe | PASS | Handoff delivery runs inside the sweep under its `DistributedLock`. It is idempotent per handoff, so a crashed tick is resumed by the next. The resolve listener is gated on `runsBackgroundRole('reactors')`, and every reactor replica receives every event. So each external send's FIRST write is a `comms.message.drafted` keyed `<triggerKey>:<destination>`, appended with `expectedSeq` in the re-read/re-check loop copied from `sendEscalationPage` (`oncall.service.ts:854-893`). An existing draft never sends again. The room post's first write is the `catchup.sent` itself, under the same loop. Card dismissal is client-local view state, not correctness state. |
| IV. Event-sourced truth & provenance | PASS | One new event type, `catchup.sent` (data-model.md). Outbound sends also leave the standard `comms.message.drafted/approved/sent/failed` trail. The catch-up is derived on read and never stored as truth. Every item keeps its source `seq` and the `by` display name from `FrameBriefItem`. |
| V. Suggest only, one approval | ACCEPTED DEVIATION (constitution v2.3.1) | No approve/execute surface is added. Outbound messages go through the existing comms gate (draft → approve → send), not a parallel sender. For these two rule-triggered sends, the approval is an honest `actorType: 'system'` event carrying `rule: 'catch-up-brief'`. `canSend` accepts a system approval only for that rule, and never for a paging channel (research R3). The brief is a fixed-template projection with no model call (FR-002). Real delivery still needs the org's real-egress opt-in, and `CATCH_UP_AUTO_SEND=false` stops it (R10). Recorded under Platform Constraints in the constitution and in Complexity Tracking. |
| VI. Monorepo & NestJS | PASS | Code lands in `libs/context-frame`, `apps/core-api/src/oncall`, `libs/contracts`, `libs/warroom-ui` and `apps/web`. No CLI change is required: `get_brief` passes `brief` through verbatim (`apps/edge/src/mcp-serve/main.ts:324-355`). |
| VII. Spec-driven, test-backed | PASS (planned) | Contracts in `contracts/`. Pure renderer unit tests cover determinism, quarantine, working-theory exclusion and truncation. Sweep and listener unit tests cover at-most-once, same-person, synthetic, unreachable, simulated and failed. One Testcontainers spec covers the resolve path and the route. RTL tests cover the card. |

**Integration Definition of Done**: not applicable. No integration is added or materially changed; the feature sends over the existing comms adapters.

**Post-design re-check (after Phase 1)**: after the senior review, Principle V moved to a recorded ACCEPTED DEVIATION. The approval is now an honest system event, no longer riding `appendEvent`'s human stamp, and a kill switch was added. Principle III now keys external dedup on the draft rather than on `catchup.sent`.

**Mandatory senior design review**: run 2026-10-17, 22 findings (6 MUST-FIX), all resolved. See research.md § Senior design review.

## Project Structure

### Documentation (this feature)

```text
specs/20261017-103618-handoff-brief/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── catch-up-view.md     # the CatchUp shape, the renderer rules, the GET route
│   └── catchup-sent-event.md
├── checklists/requirements.md
├── screenshots/             # card, resolve card, handoff line (operator directive)
├── verification.md          # what ran and what could not (e.g. the external CLI)
└── tasks.md                 # /speckit.tasks
```

### Source Code (repository root)

```text
libs/context-frame/src/
├── catch-up.ts              # NEW pure: buildCatchUp(brief, opts)
├── brief.ts                 # assembleFrame adds brief.catchUp (agent copy, pages omitted)
├── types.ts                 # CatchUpView / CatchUpItem types; FrameBrief.catchUp?
└── index.ts                 # export
libs/context-frame/test/catch-up.spec.ts                         # NEW

libs/contracts/src/dto/incidents.ts                              # SERVER_ONLY_EVENT_TYPES += 'catchup.sent'
libs/contracts/test/human-only-events.spec.ts                    # updated list

libs/comms/src/messages.ts (+ event builder)                     # approvedEvent.rule; reduceMessage.approvedByRule; canSend named-rule branch
libs/comms/test/comms.spec.ts                                    # gate: rule accepted, paging refused, human path unchanged
apps/core-api/src/comms/comms.service.ts                         # approveByRule() via appendSystemEvent

libs/oncall/src/paging.ts                                        # extract responderChannel(responder) (no behaviour change)
libs/oncall/src/catch-up-text.ts                                 # NEW pure renderCatchUpText (uses escapeUntrusted)
libs/oncall/test/catch-up-text.spec.ts                           # NEW
core-api config                                                  # CATCH_UP_AUTO_SEND (default true)
.specify/memory/constitution.md                                  # v2.3.1 accepted deviation
apps/core-api/src/oncall/
├── catch-up.service.ts      # NEW: readCatchUp, deliverPendingHandoffBriefs, postResolveSummary
├── catch-up-resolve.listener.ts  # NEW: bus listener, reactors role
├── oncall-handoff-sweep.service.ts  # calls deliverPendingHandoffBriefs per open incident (CatchUpService = last ctor param)
├── oncall.controller.ts     # GET /o/:slug/incidents/:id/catch-up
└── oncall.module.ts         # providers
apps/core-api/src/oncall/catch-up.service.spec.ts                # NEW
apps/core-api/src/oncall/catch-up-resolve.listener.spec.ts       # NEW
apps/core-api/test/integration/catch-up.integration-spec.ts      # NEW

libs/warroom-ui/src/
├── api/catchUp.ts           # NEW fetcher
├── warroom/hooks/useCatchUp.ts   # NEW
├── warroom/CatchUpCard.tsx  # NEW, rendered in RoomPanel between RoomBar and ChatStream
├── warroom/state/catchUpDismissed.ts  # NEW localStorage helper (lastSeen pattern)
├── warroom/RoomPanel.tsx    # mount
└── warroom/messageRenderers.tsx  # case 'catchup.sent'
```

**Structure Decision**: Everything server-side lives in `OnCallModule`. It already imports `EdgeModule` (for `RoomStateService`), `CommsModule` and `IncidentsModule`, and it owns the handoff sweep, `getJoinStates` and the channel-mirror binding, so no new module and no import cycle are needed (research R1).

## Complexity Tracking

| Deviation | Why needed | Simpler alternative rejected because |
|---|---|---|
| An honest system comms approval for the named rule `catch-up-brief`, accepted by `canSend`, for two rule-triggered sends with no per-send human click (constitution v2.3.1 accepted deviation) | Operator decision 2026-10-17: rule-driven notifications send automatically. A handoff brief that waits for a click arrives after the incoming responder has already started cold, which defeats the feature. | (a) Reusing 056's standing approval: it binds to the escalation policy version (`escalation-approval.ts:24`) and says nothing about briefs (research R3). (b) A new admin opt-in: contradicts "automatic" and leaves the feature dark by default. (c) Bypassing comms entirely: a parallel sender breaks Principle V's "one gate" and loses the egress switch, synthetic guard and audit trail. (d) Approving as `oncall-service` through `appendEvent`: it passes only because that path stamps every actor as human, which is a false audit record. Default-ON is acceptable because real delivery still needs each org's real-egress opt-in, and `CATCH_UP_AUTO_SEND=false` is the emergency stop. |
