# Implementation Plan: Bi-Directional Paging-Tool Sync

**Branch**: `195-paging-sync` | **Date**: 2026-09-11 | **Revised**: 2026-09-11 post senior review
**Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/195-paging-sync/spec.md`, GitHub epic #195
(stories #214 — ack/resolve only, create deferred — #215, #216)

## Summary

PagerDuty and Opsgenie become writable, exclusively as a human-approved mirror of a decision
already made in the room. Two new comms `kind`s (`pd-action`, `og-action`) ride the existing
feature-009 `draft → approve → send` gate through two new `CommsAdapter`s
(`PagerDutyCommsAdapter`, `OpsgenieCommsAdapter`), selected by `channel` prefix — with the specific
verb (acknowledge/resolve/close/note) encoded **in the channel string itself**
(`pagerduty:acknowledge:PD123`), not a separate field, so it is version-bound for free (M1).
Writes are opt-in per tenant per provider via a new, admin-only, audited `*-write` flag, computed
**independently of the existing chat-egress flag** so a PagerDuty-only org (no chat provider) still
gets real writes (M5). A drafted paging action can **never** be approved via the standing-approval
auto-send mechanism feature 056 introduced for chat mirrors — that path is refused in code at the
one chokepoint every approval passes through (M4). Self-authored-echo suppression on the inbound
webhook path compares real actor identity (a resolved PagerDuty user id; Opsgenie's own free-text
attribution field) rather than a marker or an email neither provider's webhook actually carries
(M6/M7). **Creating** a new PD incident from the room is deferred out of v1 (M2/M3) — the shipped
scope is acknowledge/resolve/close/note against an *already-linked* incident/alert only.

## Technical Context

**Language/Version**: TypeScript 5.9 (NestJS 11, matching `apps/core-api`)
**Primary Dependencies**: `@pagerduty/pdjs` (extended with `.put`/`.post` write calls on the
existing `PdClientLike` seam — the exact wire shape is **not validated against a live PD sandbox
call**, an open, recorded gap); `libs/comms`; `libs/integrations`; no new third-party dependency.
**Storage**: Postgres via Prisma, through the existing event-sourced incident timeline and the
existing integration config store — no new table or migration.
**Testing**: Jest unit specs (`libs/comms/test`, `libs/integrations/test`) with injected fake
clients; `apps/core-api/test` specs for the four regression scenarios the review specifically
asked for (PD resolve write-back vs. its own echo, PD-only-org real-write, standing-approval
refusal on a paging channel, OG echo-suppression).
**Target Platform**: `core-api` (`BACKGROUND_ROLES=none` process — writes happen synchronously
inside the `send` request, matching a Slack/Buzz send today).
**Project Type**: Web application, extending an existing monorepo feature area, not a new project.
**Performance Goals**: unchanged — one outbound HTTP call, no polling/retry loop.
**Constraints**: No credential re-entry to enable writes (FR-005); no new agent-facing tool
(FR-013); Opsgenie write code isolated for clean EOL deletion (FR-010); paging write-enable
independent of `isRealEgress` (FR-004, M5); standing approval structurally refused for paging
channels (FR-002, M4); single-connection-only (FR-016, S1); "create" out of scope (M2/M3).
**Scale/Scope**: unchanged — per-incident, per-tenant write volume, same order as comms sends.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after the senior design review's fixes below.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Reuses `@pagerduty/pdjs` and the existing comms gate; no new approval mechanism (`research.md` R5, R9). |
| II. Security & tenant isolation | PASS | Same `SessionAuthGuard + PoliciesGuard('member')` on the unchanged comms routes; the write-enable toggle is admin-gated (`@RequirePermission('admin', ...)`, the real pattern — nit fixed) and audited; a **new** member-readable status route (S2/FR-015) is scoped narrowly (booleans only, no secrets) rather than widening the admin-only listing. |
| III. Stateless & N-up safe | PASS | Synchronous inside the `send` request handler; the self-authored-echo check reads timeline/config state, not in-memory state. |
| IV. Event-sourced truth & provenance | PASS | Every write is a `comms.message.*` timeline event; OG's async accept is recorded honestly as "accepted" (`requestId`), never as confirmed success (FR-009, S4). |
| V. Suggest only, one approval | PASS, with the M4 gap closed | The standing-approval bypass that would have silently defeated this row's own reasoning is now refused in code at `CommsService.approve()`, the shared chokepoint every approval (human or programmatic) passes through — not just documented as a should-not. |
| VI. Monorepo & NestJS | PASS | All new code in `libs/comms`, `libs/integrations`, `apps/core-api/src/{comms,integrations,triggers}`, `apps/web`, `apps/docs`. |
| VII. Spec-driven, test-backed | PASS | Contracts revised; regression tests for all 4 review-specified scenarios plus the standard unit suite. |

**Integration Definition of Done** (unchanged from the original plan — PD/OG go read-write, a
material change per constitution v1.2.0):

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + screenshots | PLANNED | Extend `PagerDuty.tsx`/`Opsgenie.tsx` with an "Enabling writes" section. |
| 2. Dynamic agent access | N/A — unchanged by design | FR-013: no new agent tool. |
| 3. Incident-triggering | N/A — unchanged | Existing `POST /triggers/pagerduty/:slug` / `POST /triggers/opsgenie`, untouched. |
| 4. Architecture page | PLANNED | Extend `Integrations.tsx` with the write direction. |
| 5. Locally runnable, no real credentials | PLANNED — REVISED | The original quickstart's "any stored test token resolves `simulated: true`" description no longer holds (M5/S7: paging adapters are always registered and reject explicitly rather than falling through to simulation) — `quickstart.md` is rewritten to describe the injected-fake-client unit path instead, which stays the actual no-real-credentials-needed local verification surface. |

**Mandatory senior design review**: **run** (this document's revision). 7 must-fix, 10 should-fix.
Resolutions: see spec.md's "Senior Design Review Resolution" table and `research.md` R4, R6, R9-R12
for the mechanical detail. Principle V's literal-text question (a possible constitution amendment)
remains open and non-blocking, per the epic author's own direction — unchanged from the original
plan's position, and not re-litigated by this review (it checked implementation-mechanical
correctness only, per the operator's own framing of the review).

## Project Structure

### Documentation (this feature)

```text
specs/195-paging-sync/
├── plan.md              # This file (revised)
├── research.md          # Phase 0 output (revised — R4, R6, R9-R12 new/rewritten)
├── data-model.md         # Phase 1 output (revised — action field removed, M6/M7 fields added)
├── quickstart.md         # Phase 1 output (revised)
├── contracts/
│   ├── comms-paging-writeback.md    # revised
│   └── integrations-write-enable.md # revised
└── tasks.md              # Phase 2 output (/speckit.tasks)
```

### Source Code (repository root)

```text
libs/comms/src/
├── paging-target.ts               # NEW (M1) — the ONE parser of `pagerduty:<verb>:<id>` /
│                                   #   `opsgenie:<verb>:<id>`; encode/parse + `isPagingChannel`.
├── pagerduty-comms-adapter.ts      # NEW — CommsAdapter for `pagerduty:*`; resolves its own
│                                   #   write-enabled flag + credential at send() time (M5); an
│                                   #   explicit `failed` result when disabled, never simulated (S7).
├── opsgenie-comms-adapter.ts       # NEW — same shape for `opsgenie:*`; sets the fixed
│                                   #   `landfall-writeback` attribution on every write (M6).
├── messages.ts                     # UNCHANGED except `approve()`'s new optional
│                                   #   `viaStandingApproval` gate lives in comms.service.ts, not
│                                   #   here — this file's pure gate/version logic needs no change
│                                   #   at all (M1's whole point).
└── index.ts                        # EXTEND — export the two new adapters + paging-target helpers.

libs/integrations/src/
├── pagerduty-adapter.ts            # EXTEND — `PdClientLike` gains `.put`/`.post`; new
│                                   #   `acknowledge`/`resolveIncident`/`addNote`/`resolveUserId`
│                                   #   methods; `writeAsEmail` config field; header comment updated.
├── opsgenie-adapter.ts             # EXTEND — `acknowledge`/`close`/`addNote`, each setting
│                                   #   `user: 'landfall-writeback'`.
└── config-store.ts                 # UNCHANGED (nit fix — this is the persistence PORT; the new
                                     #   field lives in pagerduty-adapter.ts's own configSchema).

libs/triggers/src/
└── pagerduty.ts                    # EXTEND — `PdWebhookEvent` gains `agent?: {id, type}` (M7),
                                     #   parsed from `event.agent` in `parsePdWebhookEnvelope`.

apps/core-api/src/comms/
├── comms.service.ts                # EXTEND — `adaptersFor` registers PD/OG adapters
│                                    #   UNCONDITIONALLY (M5, not behind isRealEgress); `draft()`
│                                    #   rejects a paging draft when writes are disabled (R11);
│                                    #   `approve()` gains `viaStandingApproval` + the M4 refusal.
├── comms.controller.ts             # UNCHANGED routes.
└── paging-link.service.ts          # NEW — reverse incidentId→externalId lookups (PD via the
                                     #   existing `externalRef` query, OG via a new
                                     #   `OpsgenieLinkService.findByIncident`); the S5-fixed
                                     #   room-link-note at-most-once check (raw-event join by
                                     #   messageId, not through reduceMessage).

apps/core-api/src/integrations/
├── integrations.service.ts         # EXTEND — `setPagingWriteEnabled`/`getPagingWriteStatus`,
│                                    #   fully independent of `getEgressStatus`/`isRealEgress`
│                                    #   (M5); the single-connection refusal (S1/R12); PD
│                                    #   `writeAsEmail`→`writeAsUserId` resolution at enable time
│                                    #   (M7).
└── integrations.controller.ts      # EXTEND — admin-only toggle route; NEW member-readable
                                     #   `GET .../integrations/paging-writes` (S2/FR-015).

apps/core-api/src/triggers/
├── pagerduty.service.ts            # EXTEND — `appendFollowUp`'s `resolved` branch suppresses a
│                                    #   self-authored echo (M7) via injected `IntegrationsService`.
├── providers/opsgenie.provider.ts  # EXTEND — `normalizeOpsgenie` maps `actor` (M6).
├── triggers.types.ts               # EXTEND — `NormalizedOpsgenieAction.actor?: string`.
└── opsgenie-link.service.ts        # EXTEND — `recordAction`'s caller short-circuits on
                                     #   self-authored `actor` (M6); NEW `findByIncident`.

libs/warroom-ui/src/warroom/
└── PagingActionsPanel.tsx          # NEW (S3 — NOT bolted onto OnCallPanel, which returns null
                                     #   whenever there's no schedule/escalation-policy data,
                                     #   orthogonal to write-back availability, and has no access
                                     #   to a linked PD/OG id). Rendered directly in the war-room
                                     #   view alongside the incident's own link display.

apps/web/src/features/integrations/
└── PagingWriteToggle.tsx           # NEW — admin toggle, alongside BuzzConnectionView.tsx's
                                     #   precedent.

apps/docs/src/pages/integrations/
├── PagerDuty.tsx                   # EXTEND — "Enabling writes" section + screenshots.
└── Opsgenie.tsx                    # EXTEND — same.

apps/docs/src/pages/architecture/
└── Integrations.tsx                # EXTEND — describe the new write direction.
```

**Structure Decision**: Extends existing areas, no new app/library. **Change from the original
plan**: `OnCallPanel.tsx`/`OnCallPanelBody.tsx` are no longer touched (S3) — a new
`PagingActionsPanel.tsx` is added instead, because those two components are schedule/escalation-
policy-scoped and return `null` under conditions orthogonal to write-back availability.

## Complexity Tracking

> No unresolved Constitution Check violations. The M4 fix is additional code (a guard clause at
> one chokepoint), not a new mechanism, so it does not need a Complexity Tracking entry — it is a
> correctness fix to an already-approved mechanism, not a new deviation.
