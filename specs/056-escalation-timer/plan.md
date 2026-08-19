# Implementation Plan: Escalation Timer

**Branch**: `056-escalation-timer` (implemented on `20260819-121251-oncall-escalation-loop` — spec directory and git branch are independently chosen per this repo's SDD conventions) | **Date**: 2026-08-08, revised 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/056-escalation-timer/spec.md`

**Revision note (2026-08-19)**: this plan now also covers story #211 (standing pre-approval),
absorbed directly into spec.md's User Story 4 rather than left as an external dependency — see that
document's own revision note and research.md R5/R7 for the full reasoning. Technical Context,
Storage, Constitution Check (Principle V especially), and Project Structure are revised below.

## Summary

This feature closes the "notice silence" loop for on-call paging (epic #191's stated purpose):
when a paged responder neither acknowledges (story #209's `oncall.page.acknowledged`, confirmed
shipped) nor joins the room within an organization's configured timeout, a periodic, restart-safe
60-second sweep escalates to the next responder in the chain — the org's PagerDuty escalation policy
when configured (story #212), else an admin-configured fallback list — and appends a loud
`oncall.escalation.exhausted` event if the whole chain runs out with no answer. Every escalation page
requires a valid standing pre-approval for the org's escalation configuration (User Story 4,
implemented directly by this feature) before it is allowed to send, fail-closed with a named reason
otherwise. No new mutable timer state: "page outstanding past timeout" is derived fresh from the
timeline on every sweep tick, mirroring feature 040's `selfmon-reconcile` pattern. Story #210's own
pure chain-resolution logic (`libs/oncall/src/escalation.ts`) already shipped but was entirely
dead-wired (zero references outside unit tests) — this plan wires it to a live sweep rather than
re-deriving it, and fixes one real, latent defect found along the way (the shipped
`escalationPagedEvent` omits `resolutionSeq`, research.md R8).

## Technical Context

**Language/Version**: TypeScript (NestJS), matching the rest of `apps/core-api` and `libs/oncall`.
**Primary Dependencies**: `@nestjs/schedule` (`@Cron`, `ScheduleModule.forRoot()` — 7 existing call
sites, confirmed), `libs/oncall` (already-shipped chain resolution, idempotency, join-state, event
vocabulary — reused, not re-derived), `libs/integrations` (`pagerduty-adapter.ts`, extended by story
#212 — confirmed absent today, `specs/058-pd-schedules-escalation/`), `libs/comms`
(`CommsService.draft/approve/send`, feature 009's approval-gated egress path — research.md R9),
`ioredis` (tick lock, already a hard dependency via `RedisIoAdapter`), `testcontainers` + the existing
Postgres/Redis Testcontainers harness. No new runtime dependency.
**Storage (REVISED 2026-08-19)**: PostgreSQL — reads the existing timeline-event tables to derive
outstanding-page state. Per-org escalation config (timeout + fallback list) is **two nullable
columns on `organizations`**, not a dedicated table (research.md R2 — supersedes the original
`integration_configs`-precedent reasoning; two migrations landed since then, `0033`/`0043`, both
chose columns for this exact shape, and `0033` is this feature's own sibling story #213). ONE new
tenant-scoped, `FORCE ROW LEVEL SECURITY` table is added: `oncall_escalation_approvals`, append-only,
for the standing approval's audited grant/revoke history — genuinely needs row-level history a
column cannot express. No mutable per-incident timer table (Principle IV).
**Testing**: Jest unit tests for the pure outstanding-page-derivation function and the (already
shipped) chain-resolution/idempotency-key functions (fixture-based, no I/O — mirrors
`libs/oncall/test/join-state.spec.ts`/`paging.spec.ts`), plus Testcontainers integration specs under
`apps/core-api/test/integration/` for the sweep's end-to-end behavior (escalate, exhaust,
idempotent-under-overlap, restart-safety, refused-without-approval, approve/revoke/auto-invalidate).
**Target Platform**: Linux server (core-api container, `hpa.minReplicas: 2`) — same runtime as every
other sweep in this codebase (feature 040's `selfmon-reconcile`, feature 025's `provisional-sweep`).
**Project Type**: Web service (NestJS monorepo) — backend, plus a small, necessary frontend change
(REVISED 2026-08-19 — research.md R13/FR-011b): the room's timeline/feed renderer needs new
render-case entries for `oncall.escalation.paged`/`.exhausted`/`.refused`, since it was confirmed to
fall through to an unrendered generic case for every `oncall.*` type today. The original "no frontend
change" claim assumed existing timeline rendering already displayed these generically — verified
false. No new page/component tree; three render-case entries only.
**Performance Goals**: Escalation must fire within one sweep interval (60s, fixed platform-wide — not
per-org configurable) of the org's timeout elapsing (SC-001).
**Constraints**: MUST NOT hold escalation-timer state only in process memory (FR-002); MUST NOT send
an escalation page without a valid standing approval (FR-007, now implemented directly by this
feature, not an external dependency); MUST NOT duplicate a page or an exhaustion event under
overlapping sweep ticks (FR-008/FR-011); MUST NOT escalate a closed incident (FR-012); reuses feature
009's approval-gated `comms.message.*` draft/**approve**/send mechanism in full — drafting alone is
NOT sufficient to consider a page escalated (FR-011a, research.md R9); the escalation timeout clock
starts from send time, not draft time (FR-007a).
**Scale/Scope**: One new sweep service (`EscalationSweepService`), one new small pure module
(`isOutstandingPastTimeout`) plus a defect fix in existing `libs/oncall/src/events.ts`/`escalation.ts`,
two new `organizations` columns + one new approval table + admin read/write/grant/revoke endpoints,
one new timeline event type (`oncall.escalation.refused`), three new frontend render-case entries.
No new deployable service.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: No new infrastructure component. The sweep reuses the in-repo reconcile-sweep pattern already established by features 040/025/030 rather than adopting a distributed cron/scheduler library — proportionate, since the existing pattern already solves "idempotent, restart-safe, multi-replica-safe periodic work" for this exact class of problem. PASS.
- **II. Security & Multi-Tenant Isolation First**: The per-org escalation config (timeout, fallback list) and the escalation-policy standing approval are both tenant-scoped and read/written inside the existing `withTenant` RLS wrapper; the sweep itself iterates tenants the same RLS-safe way feature 040's reconcile and story #212's adapter are expected to (research.md confirms the enumeration pattern). No cross-tenant read. PASS.
- **III. Built for Scale & Statelessness**: The core design constraint of this entire feature — no in-memory timer, sweep state derived fresh from the timeline every tick, safe under overlapping ticks and across replicas (FR-002, FR-008, edge cases). PASS.
- **IV. Event-Sourced Truth & Auditability**: Escalation state ("is this page still outstanding") is read from the timeline, never from a bespoke mutable timer row; every escalation and every exhaustion is itself an appended, immutable timeline event carrying provenance (policy/list reference, approval version — FR-009). PASS.
- **V. Human-in-the-Loop**: This is the principle under direct tension here — automated pages sent with no per-page human click. **Revised 2026-08-19** to ground the justification in this repo's own code, not just the constitution's text (research.md R12): `libs/comms/src/messages.ts` labels its own `canSend` gate verbatim "THE egress gate (Constitution V)", and `oncall.controller.ts`'s header states paging deliberately rides that same gate — so this codebase already treats message *sending*, paging included, as squarely Principle V's territory. The correct framing is therefore not "sending a page falls outside Principle V" but "what changes is WHO performs the approval click" — from a human clicking approve on this one specific message, to a human having already granted a standing, revocable, content-bound approval for a narrow class of message (`kind: 'page'`, drafted by this feature's own sweep, against the exact approved configuration), consumed automatically thereafter. This is squarely the constitution's own named exception ("tiered auto-execute for well-worn, low-risk runbooks is a future, explicitly-governed exception, not a default"), with six concrete guardrails (research.md R12, Complexity Tracking below) — not a bypass. Recorded below in Complexity Tracking as a deliberate, guardrailed deviation.
- **VI. Monorepo & Framework Discipline**: All work lands inside `apps/core-api`/`libs/oncall`/`libs/integrations` using existing Nest module/guard/service conventions; no new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: SC-001–SC-005 are each directly measurable by an automated test named in the spec's Independent Test / Acceptance Scenarios. PASS.

## Project Structure

### Documentation (this feature)

```text
specs/056-escalation-timer/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── escalation-timer.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

**REVISED 2026-08-19** — file list corrected against what's actually shipped (research.md R0/R3/R11)
and expanded to cover the standing approval (formerly story #211) and the frontend rendering gap
(R13):

```text
libs/oncall/
├── src/
│   ├── escalation.ts                 # EXISTS, SHIPPED — buildEscalationChain/resolveNextEscalation. Reused as-is; no re-derivation.
│   ├── escalation-outstanding.ts     # NEW — pure: isOutstandingPastTimeout(join, pagedAt, timeoutMinutes, now) (research.md R3 — NOT outstandingPages()/isExhausted() as originally named; those are superseded)
│   ├── escalation-approval.ts        # NEW — pure: escalationPolicyVersionOf(config) content hash (research.md R7, mirrors libs/comms/src/messages.ts's versionOf)
│   ├── events.ts                     # EXTEND — FIX escalationPagedEvent to carry resolutionSeq (research.md R8, defect fix); ADD escalationRefusedEvent + ONCALL_EVENT_TYPES.escalationRefused; escalationExhaustedEvent unchanged (already correct)
│   ├── paging.ts                     # UNCHANGED — escalationIdempotencyKey already shipped and tested (research.md R4 addendum)
│   ├── join-state.ts                 # UNCHANGED — joinStates()/JoinStatus reused as-is
│   └── types.ts                      # EXTEND — FallbackResponder, EscalationConfig, StandingApprovalStatus (data-model.md; supersedes the original EscalationChainResolution/EscalationRoundState/StandingApprovalPort/EscalationPolicyPort/AlwaysRefuseApprovalPort types, none of which match what shipped)
└── test/
    ├── escalation-events.spec.ts     # EXTEND — resolutionSeq round-scoping cases (defect-fix regression)
    ├── escalation.spec.ts            # EXTEND — round-filtered attemptedEscalationLevels cases
    ├── escalation-outstanding.spec.ts # NEW
    └── escalation-approval.spec.ts    # NEW

apps/core-api/src/oncall/
├── escalation-sweep.service.ts        # NEW — @Cron(EVERY_MINUTE); the orchestrator (research.md R1/R9)
├── escalation-config.controller.ts    # NEW — GET/PUT /o/:slug/oncall/escalation-config (member read, admin write)
├── escalation-config.service.ts       # NEW — reads/writes organizations columns inside withTenant (research.md R2)
├── escalation-approval.controller.ts  # NEW — GET/POST/DELETE /o/:slug/oncall/escalation-approval (formerly story #211)
├── escalation-approval.service.ts     # NEW — grant/revoke/status against the new approval table (research.md R5/R7)
├── oncall.service.ts                  # EXTEND — widen private timeline()/isOpen() to public + add assembleJoinState() (research.md R11); MF-9-class gap the sweep needs closed
├── oncall.module.ts                   # EXTEND — register the 5 new providers/controllers, ScheduleModule.forRoot()
└── test/
    (integration specs live under apps/core-api/test/integration/, see below)

apps/core-api/test/integration/
└── oncall-escalation.integration-spec.ts   # NEW — Testcontainers: escalate-on-timeout (fallback list), no-escalate-on-ack/join, late-ack race, exhaustion (once, not twice), refused-without-standing-approval, approve→escalates, revoke-mid-chain→refuses, edit-config→auto-invalidates, restart-safety, overlapping-sweep-idempotency, freeze-on-close, reconfigured-timeout

apps/web/src/.../timeline/ (or wherever the room feed's event-type renderer lives — confirm exact path at task start)
└── messageRenderers.tsx (or equivalent)   # EXTEND — 3 new render-case entries: oncall.escalation.paged / .exhausted / .refused (research.md R13, FR-011b)

libs/persistence/prisma/
├── schema.prisma                 # EXTEND — Organization gains escalationTimeoutMinutes/escalationFallbackResponders columns; NEW OnCallEscalationApproval model + its back-relation on Organization
└── migrations/
    └── 00NN_oncall_escalation_config_and_approval/   # NEW migration (RE-CONFIRM the next free slot at task-start time — data-model.md notes 0044 as last-confirmed 2026-08-19, but this repo has had same-day renumbering collisions between concurrently-developed features per CLAUDE.md)
```

**Structure Decision**: Pure addition inside the existing `libs/oncall` (pure/framework-free projection + resolution logic, consistent with how `join-state.ts`/`paging.ts`/`escalation.ts` are already structured there) plus the existing `apps/core-api/src/oncall/` NestJS module (Option 1 / single-project). The originally-planned "backend-only, no frontend change" is corrected (research.md R13) to include the three small timeline-renderer entries FR-011b requires — everything else keeps the same two-layer split (pure lib + thin NestJS service) every other `libs/oncall` capability already uses.

## Senior Design Review (constitution v1.3.0 — applied via consolidation, 2026-08-19)

This plan predates the v1.3.0 mandatory-senior-design-review requirement (added 2026-08-18) and had
not been through one. Per operator direction, rather than duplicate review effort across two spec
directories, the review already performed against the parallel
`specs/20260819-121251-oncall-escalation-loop/` spec — by a model more capable than this plan's
original author, explicitly checking reuse/mechanism claims against live source — is folded in here
as this plan's own senior design review. **Verdict: did not pass as originally drafted; passes now,
after the fixes below (already applied throughout this document and its siblings).**

10 must-fix findings, all resolved:
1. **The plan would never have sent a single page** — stopped at `draft()`, never `approve()`+`send()`. Fixed: research.md R9, the full send-path contract in `contracts/escalation-timer.md`, FR-011a.
2. **Principle V justified against the wrong premise** — claimed paging sits outside Principle V's scope; this repo's own code (`canSend`'s "Constitution V" label) says otherwise. Fixed: research.md R12, Constitution Check above, a 6th guardrail added (attributable to a named human).
3. **Wrong sibling issue number and an invented contract** for #212's PagerDuty read — it's a real, already-spec'd contract at `specs/058-pd-schedules-escalation/`, not an invented shape. Fixed: research.md R6, `contracts/escalation-timer.md`.
4. **FR-009 demanded the approval version on the escalation event; the original design didn't carry it.** Fixed: data-model.md's extended `comms.message.*` payload fields.
5. **A real, latent defect**: `escalationPagedEvent` omits `resolutionSeq` (its sibling `escalationExhaustedEvent` has it) — would silently refuse to escalate a second paging round. Fixed: research.md R8, FR-008a, data-model.md.
6. **Missing Prisma back-relation** on `Organization` for the new approval table (one-sided `@relation` fails validation). Fixed: data-model.md's note.
7. **Timeout clock started at draft time**, not send time — a drafted-but-unsent page would silently start the countdown. Fixed: FR-007a.
8. **`OnCallService.timeline()`/`isOpen()` are private; `getJoinStates()` returns too narrow a shape** for the sweep to reuse verbatim as originally claimed. Fixed: research.md R11, a real public seam specified.
9. **No frontend renderer exists for any `oncall.*` event type** — "loud, never silent" (User Story 3) would be true of raw timeline data but invisible to a human reading the room. Fixed: research.md R13, FR-011b.
10. **The original `OnCallEscalationConfig` dedicated-table rationale was stale** — two migrations landed since (`0033`, this feature's own sibling; `0043`) that both chose `organizations` columns for the identical shape. Fixed: research.md R2, data-model.md.

Should-fix / nits (resolved or explicitly deferred, not silently dropped): this is the app's first
sub-5-minute cron — the tick lock (R1 addendum) and the fact that the tick will also fire inside
every integration test that boots `AppModule` are both noted, not treated as blocking (tests already
tolerate feature 040/025's slower ticks the same way). The sweep pulling every open incident's full
timeline every minute with no narrowing beyond the tenant-discovery function is accepted for this
feature's scope — a future optimization (e.g. narrowing further by "has an unanswered page" at the
SQL level) is not required to ship correctly, just to be maximally efficient, and is explicitly
deferred rather than silently assumed away.

Verified-correct and explicitly recorded rather than passed over on hard scrutiny: R0/R4's shipped
primitives and signatures, R10's audit-interceptor behavior (including "bodies never captured"),
R7's `versionOf` mirroring (character-for-character), R1's cron/tenant-fan-out/tick-lock precedents,
the migration-slot-must-be-reconfirmed caveat, and R9's PagerDuty-adapter-absence claim.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Automated, unattended send of a follow-up page (tension with Principle V's "automation MUST NOT write to production or mutate tenant state unattended") | The entire point of this feature (and the epic) is a page that goes out **without** a human clicking approve each time a responder goes silent — a human-in-the-loop-per-page design would reintroduce the exact silence-on-silence failure this epic exists to close. | A per-page approval prompt was rejected: nobody is necessarily watching to approve it (the paged responder is the one who's gone silent), so requiring a live approval click defeats the feature. Constitution Principle V explicitly anticipates this as a **named, future, explicitly-governed exception** ("tiered auto-execute for well-worn, low-risk runbooks"); User Story 4 IS that governance — a standing approval that is admin-granted once, audited, revocable at any time, and invalidated automatically by any edit to the underlying config (so an approval can never silently apply to a config nobody actually reviewed). Six concrete guardrails (research.md R12) keep this narrow: real per-org human decision, content-bound, revocable-with-immediate-effect, scoped to the narrowest possible action (`kind: 'page'` only), attributable to a named human, fully audited. FR-007 refuses to send with no valid standing approval, fails closed with a named reason, and that refusal itself is never treated as chain exhaustion. |
| One new mutable-row table (`oncall_escalation_approvals`) alongside timeline events, while per-org *config* deliberately stays on `organizations` columns (an asymmetric-looking choice) | The approval's core value is its *history*, queried independently of any one incident (who granted/revoked, when) — a timeline event is per-incident; an approval outlives any single incident. Config, by contrast, is a single current value with no independent history requirement of its own (research.md R2). | Encoding the approval as an org-scoped pseudo-event stream with no incident to attach to would fight the event-sourcing model's actual shape. Putting the approval ALSO on `organizations` columns (matching config) was considered and rejected: a column can't hold "who granted, who revoked, when, and every version in between" without becoming a table in disguise — better to be an honest table from the start. |
