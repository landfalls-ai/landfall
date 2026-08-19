# Implementation Plan: On-Call Escalation Loop — Standing Pre-Approval + Timer Sweep

**Branch**: `20260819-121251-oncall-escalation-loop` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260819-121251-oncall-escalation-loop/spec.md`

## Summary

Completes GitHub epic #191 (P0-2). Story #209 (acknowledgement) is verified already shipped on `dev`.
Story #210 shipped six pure primitives in `libs/oncall/src/` (chain resolution, both escalation
event builders, the level-scoped idempotency key) but none of them are called from anywhere in
`apps/` — dead-wired. Story #211 (standing pre-approval) has zero code. This feature:

1. Fixes one real, in-scope defect found during Phase 0 research: `escalationPagedEvent` doesn't
   carry `resolutionSeq`, so the shipped "attempted levels" fold is incident-scoped instead of
   round-scoped and would silently refuse to escalate a second paging round.
2. Adds a 60-second `@Cron` sweep (`EscalationSweepService`) that reads each open incident's
   timeline, derives "outstanding past timeout" purely from ack/join state + draft timestamps,
   and calls the already-shipped `buildEscalationChain`/`resolveNextEscalation` to draft+send the
   next-level page through the existing feature-009 approval-gated comms path.
3. Adds per-org escalation configuration (timeout + fallback responder list) as two new columns on
   `organizations`, with an admin-only read/write endpoint mirroring `oncall-egress.controller.ts`.
4. Adds the standing pre-approval model (story #211): a new tenant-scoped, `FORCE ROW LEVEL
   SECURITY` table recording append-only grant/revoke rows, content-hash version-bound (mirroring
   feature 009's `versionOf`), with admin-only grant/revoke/status endpoints. The sweep refuses to
   send (named reason, timeline event) whenever no valid approval exists — fail-closed from the
   very first version of the sweep, never a later addition.

## Technical Context

**Language/Version**: TypeScript 5.9 (Node.js), NestJS monorepo (Nx)
**Primary Dependencies**: `@nestjs/schedule` (`@Cron`, `ScheduleModule.forRoot()` — 7 existing call
sites), `@landfall/persistence` (`PrismaService`, `withTenant`, `resolveTenantIdBySlug`,
`orgByTenantId`), `@landfall/oncall` (existing pure lib — `buildEscalationChain`,
`resolveNextEscalation`, `escalationExhaustedEvent`, `escalationIdempotencyKey`, `joinStates`,
`presenceFromTimeline`), `@landfall/auth` (`PoliciesGuard`, `RequirePermission`), the existing
feature-009 `CommsService`/feature-028 `OnCallService` comms/paging path, `ioredis` (tick lock,
already a hard dependency via `RedisIoAdapter`)
**Storage**: PostgreSQL via Prisma, RLS-enforced (`landfall_app` role). One new migration
(`0045`, provisional — re-confirm the slot at task-start): two new nullable columns on
`organizations` (config) + one new `FORCE ROW LEVEL SECURITY` table (`oncall_escalation_approvals`)
**Testing**: Jest unit specs (`libs/oncall/test/`, co-located `.spec.ts` in `apps/core-api/src/oncall/`)
+ Testcontainers integration specs (`apps/core-api/test/integration/`) — matches every sibling
on-call story (028/055) and the repo's own test conventions
**Target Platform**: Linux server (core-api, containerized, `hpa.minReplicas: 2`)
**Project Type**: Web service (NestJS monorepo) — backend-only; no new frontend surface required by
this feature's FRs (self-serve admin config is API-only, consistent with `oncall-egress`'s own
API-only precedent; a settings-page UI for it is not in this feature's scope and is not a gate any
FR depends on)
**Performance Goals**: Sweep evaluates all open-incident tenants with an outstanding page every 60s;
SC-001 requires escalation to fire within one sweep interval of timeout elapsing
**Constraints**: No escalation-timer state may live only in process memory (FR-007); must be correct
under N=2+ replicas running the same cron tick (Constitution Principle III); zero new
externally-facing integration (consumes the existing, already-documented PagerDuty connector only —
the v1.2.0 four-part integration gate does not apply, confirmed research.md R9)
**Scale/Scope**: One new NestJS service class, one new pure-lib fix + one new small pure module,
two new controllers, one new Prisma migration, ~4-6 new/extended files in `libs/oncall/src/`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design below.*

| Principle | Check | Status |
|---|---|---|
| I. Buy/Adopt Over Build | Sweep uses `@nestjs/schedule` (already adopted, 7 live sites). Tenant fan-out reuses the existing `SECURITY DEFINER` house pattern (0012/0025/0027/0032). Tick-lock reuses existing Redis, no new infra. No new OSS evaluated because none is needed — every mechanism already exists in this repo. | PASS |
| II. Security & Multi-Tenant Isolation First | New table is `FORCE ROW LEVEL SECURITY` with the standard tenant policy; sweep re-enters RLS per tenant via `withTenant` after SECURITY DEFINER discovery (never a bare cross-tenant query); admin-only endpoints reuse the exact `SessionAuthGuard`+`PoliciesGuard`+`RequirePermission('admin', ...)` stack; read-only status endpoint uses `RequirePermission('member', ...)`. | PASS |
| III. Built for Scale & Statelessness From Day One | No timer state in process memory (FR-007) — every fact is re-derived from the timeline or read from Postgres on each tick. Tick lock (Redis compare-and-delete) is a cost optimization, not a correctness dependency — the idempotency key is what actually prevents duplicate sends under N replicas (research.md R1, mirrors `selfmon-reconcile`'s documented posture). | PASS |
| IV. Event-Sourced Truth & Immutable Auditability | Escalation state ("who's outstanding, who's been paged") is derived from the timeline, never a mutable side table. Only *configuration* (timeout, fallback list) and the *approval* (which needs an auditable history, not a fact about an incident) get mutable rows — matching the same split the repo already draws for `guestJoinEnabled`/`edgeAutoAttachEnabled`-style settings vs. `oncall.*` timeline events. | PASS |
| V. Human-in-the-Loop for State-Changing Actions | **Deliberate, explicitly-governed deviation** — see below. | PASS (with recorded deviation) |
| VI. Monorepo & Framework Discipline | New service is a plain NestJS `@Injectable()` + `@Cron`, registered in the existing `OnCallModule`; controllers use Nest's Guards/decorators; no bespoke framework. | PASS |
| VII. Spec-Driven, Test-Backed Delivery | This plan follows the full SDD pipeline; tests planned per user story (Jest unit + Testcontainers integration), matching sibling stories #207/#208/#209. | PASS |

**Principle V — the standing pre-approval as a governed exception, not a breach.**

Principle V's own text names the shape of exception this feature implements: *"Tiered auto-execute
for well-worn, low-risk runbooks is a future, explicitly-governed exception, not a default."* This
feature is that: automatic escalation paging is the ONE state-changing action this feature performs
unattended, and it is gated by five guardrails, each traceable to a functional requirement and to
shipped/planned code (research.md R12):

1. **Real, explicit, per-org human decision** (FR-001) — an admin must affirmatively grant the
   approval; there is no implicit default that authorizes anything.
2. **Content-bound, not identity-bound** (FR-002) — the approval is a hash of the org's own stored
   escalation configuration (timeout + fallback list); any edit invalidates it automatically, so the
   automation can never silently drift from what was actually approved (mirrors feature 009's
   `versionOf`/`canSend` version-mismatch gate, research.md R7).
3. **Revocable at any time, effective on the very next tick** (FR-003), including mid-chain — no
   grandfathering of an in-progress escalation round.
4. **The narrowest possible unattended action**: sending a *notification page to a human being*. It
   is not a production write, not a remediation, not a mutation of tenant/incident state — it is the
   one action whose entire purpose is putting a human in the loop faster. Every action that actually
   *changes* anything (remediation, containment, etc.) still passes the unmodified feature-007/009
   approval gate untouched by this feature.
5. **Fully audited**: grant/revoke via the global `AuditInterceptor` (automatic on the admin
   endpoints, research.md R6); every escalation, refusal, and exhaustion as an immutable timeline
   event (FR-009/FR-011/FR-014).

Absent a valid approval, the sweep fails closed — refuses to send, records a named reason — never
fails open. This is recorded here per the Governance clause's requirement that *"deviations require
explicit, documented justification"* and is not treated as a formality: it is the single
highest-risk design decision in this feature and is the primary focus of the mandatory senior design
review before `/speckit.tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/20260819-121251-oncall-escalation-loop/
├── plan.md              # This file
├── research.md          # Phase 0 output (already written)
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── escalation-loop.md
└── tasks.md              # Phase 2 output (/speckit-tasks, not this command)
```

### Source Code (repository root)

Single project — NestJS monorepo (Nx), matching every sibling on-call feature (028/055).

```text
libs/oncall/src/
├── events.ts              # FIX: escalationPagedEvent gains resolutionSeq (defect fix, R11.2)
├── escalation.ts          # EXTEND: attemptedEscalationLevels gains optional round filter
├── escalation-outstanding.ts   # NEW: pure "is this page outstanding past timeout" fold
├── escalation-approval.ts # NEW: pure escalationPolicyVersionOf() content-hash (mirrors comms/messages.ts versionOf)
├── types.ts                # EXTEND: FallbackResponder, EscalationConfig, StandingApproval shapes
└── index.ts                 # EXTEND: re-export the above

libs/oncall/test/
├── escalation-events.spec.ts     # EXTEND: resolutionSeq round-scoping cases
├── escalation.spec.ts            # EXTEND: round-filtered attemptedEscalationLevels cases
├── escalation-outstanding.spec.ts # NEW
└── escalation-approval.spec.ts    # NEW

apps/core-api/src/oncall/
├── escalation-config.service.ts     # NEW: get/set org timeout + fallback list (organizations columns)
├── escalation-config.controller.ts  # NEW: GET/PUT /o/:slug/oncall/escalation-config (admin)
├── escalation-approval.service.ts   # NEW: grant/revoke/status against the new approval table
├── escalation-approval.controller.ts # NEW: POST .../oncall/escalation-approval, DELETE, GET (admin write, member read)
├── escalation-sweep.service.ts      # NEW: @Cron(EVERY_MINUTE) — the orchestrator
├── oncall.module.ts                 # EXTEND: register the 5 new providers/controllers, ScheduleModule.forRoot()
└── oncall.service.ts                 # EXTEND: pageResponders()-style dedupe loop reused by the sweep (or exported helper)

apps/core-api/test/integration/
└── oncall-escalation.integration-spec.ts  # NEW: Testcontainers — full sweep + approval-gate + exhaustion coverage

libs/persistence/prisma/
├── schema.prisma                 # EXTEND: organizations columns + OnCallEscalationApproval model
└── migrations/0045_oncall_escalation_config_and_approval/migration.sql  # NEW (slot re-confirmed at task start)
```

**Structure Decision**: Extends the existing `libs/oncall` (pure) + `apps/core-api/src/oncall`
(NestJS wiring) split every prior on-call story (028/055) already uses. No new library, no new app,
no new top-level directory — this is additive work inside an established module boundary.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Principle V: unattended send of an escalation page | See "Principle V" subsection above — this is the epic's entire purpose ("notice silence" without a human babysitting a timer) | A human-click-required escalation is not a smaller version of this feature, it is a different feature the epic explicitly rejects ("without a human babysitting the timer" is a Done-when criterion) |
| One new mutable-row table (`oncall_escalation_approvals`) alongside timeline events | The approval's core value is its *history* (who granted/revoked, when) queried independently of any one incident — a timeline event is per-incident, but an approval is per-org and outlives any single incident | Encoding it as an org-scoped pseudo-event stream with no incident to attach to would fight the event-sourcing model's actual shape rather than honor it (research.md R2 rejects a dedicated *config* table on the same reasoning applied the other way for the *approval*, which does need row-level history) |
