# Implementation Plan: Classification-aware on-call routing

**Branch**: `640-classification-routing` | **Date**: 2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/640-classification-routing/spec.md` (GitHub epic
[#640](https://github.com/landfalls-ai/landfall/issues/640), stories
[#644](https://github.com/landfalls-ai/landfall/issues/644)/
[#645](https://github.com/landfalls-ai/landfall/issues/645))

## Summary

Let an org configure a distinct PagerDuty escalation policy per incident category (additive field
on the existing PagerDuty integration config, no new table/migration — `IntegrationConfig.
nonSecrets`), and wire the incident's category into the ONE real caller of `buildEscalationChain`
(`EscalationSweepService.sweepIncident`, the "notice silence" auto-escalation sweep) so that a
human-confirmed, category-mapped incident's next unanswered escalation level resolves against that
category's policy instead of the org's single default chain. `buildEscalationChain`'s own pure
resolution logic is untouched; only what is fed into it changes, re-evaluated fresh on every sweep
tick. Routing acts only on a human-confirmed category (never an unreviewed auto-suggestion, per
spec.md's Clarifications) and always falls back to today's exact default-chain behavior when there
is no category, no confirmation, or no mapping — never failing to page. The resulting page states
which policy/team it targeted and why. The existing approval gate (per-message comms approval, or
the pre-granted standing approval that authorizes this specific sweep-driven auto-send path) is
completely unchanged.

## Technical Context

**Language/Version**: TypeScript (NestJS backend) — matches the rest of the monorepo; no new
language.
**Primary Dependencies**: `@nestjs/*` (existing), `@pagerduty/pdjs` (existing, already used by
`PagerDutyIntegrationAdapter`), `@prisma/client` (existing, read-only here) — no new dependency.
**Storage**: PostgreSQL via Prisma — **zero new tables or columns**. The new config lives in the
existing `IntegrationConfig.nonSecrets` JSON column (research.md R3); the incident category fields
this feature reads are #639's already-shipped `Incident.category`/`Incident.categoryConfirmed`
columns, read-only.
**Testing**: Jest unit tests (`oncall.service.spec.ts`, `pagerduty-oncall-provider.spec.ts`,
`escalation-sweep.service.spec.ts`, `libs/oncall/test/`, `libs/integrations/test/`) plus an
extension of the existing `apps/core-api/test/integration/oncall-escalation.integration-spec.ts`
Testcontainers suite — matches existing patterns exactly, no new integration surface introduced
beyond that one existing suite gaining new cases.
**Target Platform**: `apps/core-api` only (the `background-worker` role runs the escalation sweep
per `BACKGROUND_ROLES=...,sweeps,...`, unchanged by this feature) — no new deployable unit, no
frontend change (this feature has no UI of its own; the config field renders through the existing
generic integration-config wizard driven by `configSchema`).
**Project Type**: Web application (existing monorepo structure) — touches `libs/integrations`,
`libs/oncall`, `apps/core-api/src/oncall`, `apps/core-api/src/integrations`; no new app/lib created.
**Performance Goals**: No new performance target. Adds at most one additional read (the org's
PagerDuty config, already read once per tenant per sweep tick by `EscalationSweepService.
sweepTenant`) and, only for an incident with a confirmed, mapped category, one additional
`GET /escalation_policies/{id}` PagerDuty call per escalation-sweep tick for that incident — the
same call `resolveSchedule` already makes for a different purpose, at the same frequency class.
**Constraints**: Must not change `buildEscalationChain`'s own resolution logic (#645's explicit
design constraint); must not change the approval-gate mechanism (epic's explicit non-negotiable);
must be byte-identical in behavior for any org that configures no category mapping (FR-002).
**Scale/Scope**: Backend only. New: 1 config field + 1 adapter validation hook + its PagerDuty
implementation (`libs/integrations/src/pagerduty-adapter.ts`, `libs/integrations/src/types.ts`,
`libs/integrations/src/validate.ts`/`configureForTenant` call site), 1 parse function
(`pagerduty-oncall-provider.ts`), 1 new `OnCallService` method + 1 new optional `PagingInput` field
+ its rendering in `buildPagingNotification` (`libs/oncall/src/paging.ts`, `libs/oncall/src/
types.ts`), and the caller-side change in `EscalationSweepService.sweepIncident`. No new
`apps/web` code, no new migration, no new endpoint.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Read `.specify/memory/constitution.md` and fill every row. **Evidence must cite the live source**
(a file, a symbol, a migration, a research decision) — not a restatement of the principle. A row
that cannot cite anything is a FAIL, not a PASS. Anything short of PASS needs a Complexity
Tracking entry below.

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infra plumbing. The only "new mechanism" is one optional adapter hook (`validateReferences`) on the already-existing `IntegrationAdapter` interface — a generic extension point, not a bespoke one-off; everything else reuses `@pagerduty/pdjs` (existing) and `IntegrationConfig.nonSecrets` (existing generic config storage, research.md R3). |
| II. Security & tenant isolation | PASS | The new config field rides the existing `IntegrationsController` route, already gated by `@RequirePermission('admin', {objectType:'organization', param:'slug'})` (verified: `apps/core-api/src/integrations/integrations.controller.ts`, class-level decorator spanning ~lines 59-61) — no new route, no new guard needed. No new table, so no new RLS surface. The new `OnCallService.resolveCategoryEscalationPolicy` reads only the calling tenant's own config via the existing tenant-scoped `IntegrationsService.onCallReadPort(slug)` path (research.md R0/M2 fix — NOT `configWithSecrets` directly, which is private) — same isolation boundary every other per-tenant PagerDuty read in this service already has. |
| III. Stateless & N-up safe | PASS | No new background path — this feature changes what `EscalationSweepService.sweepIncident` computes before its existing call, inside the same already role-gated (`ownedBy: 'sweeps'`), already lock-safe (at-most-once via timeline idempotency keys, unchanged) sweep. No new in-process state; the category→policy mapping is re-read from the DB/PagerDuty fresh on every tick (research.md R5), never cached across ticks or instances. |
| IV. Event-sourced truth & provenance | PASS | No new timeline event type. `oncall.escalation.paged`'s existing payload (`chainSource`/`policyRef`/`providerId`) already records provenance for a category-routed page — this feature adds no new field there, only a derived line in the page body itself (research.md R6) and a config change that is audited the same way every other `IntegrationConfig` write already is (the existing global audit interceptor, unchanged). |
| V. Suggest only, one approval | PASS | No approve/execute surface touched. Every escalation page this feature affects still passes through exactly the same gate it does today — the per-message comms draft/approve/send path, or (for the sweep's own auto-send) the pre-granted standing approval (`EscalationApprovalService`), unmodified by this feature (FR-010, spec.md). This feature changes only which policy a page targets, never whether/how it is approved. |
| VI. Monorepo & NestJS | PASS | All new code lands in `libs/integrations`, `libs/oncall`, `apps/core-api/src/oncall`, `apps/core-api/src/integrations` — existing NestJS monorepo libs/apps. No new app, no new repo. |
| VII. Spec-driven, test-backed | PASS | `contracts/category-escalation-routing-contract.md` published; `quickstart.md` §7 lists new unit + integration coverage extending the existing `oncall-escalation.integration-spec.ts` Testcontainers suite rather than forking a parallel one. |

**Integration Definition of Done** — research.md R7: **N/A, not triggered**. This feature does not
add or materially change an externally-facing integration — PagerDuty is already connected,
already documented, and this feature's only additional PagerDuty API usage is a second call to the
already-shipped, already read-only `readEscalationPolicy` operation (feature/epic #193). No new
agent-facing read surface is added; this is an internal paging-routing refinement of an
already-fully-integrated provider. (A short docs-site mention of the new config field is owed as a
follow-up task, tracked in tasks.md, not gated here.)

**Post-design re-check (after Phase 1)**: Unchanged. Phase 1 design (data-model.md, the contract,
research.md R3/R4) confirmed no migration and no new table are needed, which is *stronger* than the
Technical Context's initial assumption going in — nothing moved against the org.

**Mandatory senior design review** (constitution v1.3.0): **run 2026-09-11.** Found 3 must-fix (one
critical — M1, the original design silently skipped or wrongly exhausted the newly-mapped policy's
own level 1 on a mid-incident category confirmation, the epic's own headline scenario), 7
should-fix, 5 nits. All resolved; full record in `research.md` R0. Highlights: M1 fixed by scoping
`attemptedEscalationLevels`/`resolveNextEscalation`/`escalationIdempotencyKey`
(`libs/oncall/src/escalation.ts`, `libs/oncall/src/paging.ts`) by chain identity as well as
resolutionSeq, all as new BACK-COMPAT-DEFAULT optional parameters — `buildEscalationChain` itself
stays untouched, so #645's constraint still holds. M2 fixed by threading the new config field
through the real `OnCallReadPort`/`OnCallProvider` port surface (`libs/integrations/src/
capability-ports.ts`, `libs/integrations/src/oncall-provider.ts`) rather than the private
`configWithSecrets`, updating both concrete providers. M3 fixed by wiring the new
`validateReferences` hook into `patchConfig` too, not just `configureForTenant`, against the
secret-completed merged config. See research.md R0 for S1-S7 and all nits.

## Project Structure

### Documentation (this feature)

```text
specs/640-classification-routing/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output — R1-R7
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── category-escalation-routing-contract.md
└── tasks.md             # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

Backend-only change inside the existing monorepo structure (NestJS apps/libs, Option 2's
"backend" half already collapsed into this monorepo's real layout — no `frontend/`/`backend/`
split exists here, and this feature adds no `apps/web` code at all).

```text
libs/integrations/src/
├── types.ts                    # + optional IntegrationAdapter.validateReferences hook
├── oncall-provider.ts           # + OnCallProvider.categoryEscalationPolicyId (research.md R0/M2)
├── capability-ports.ts          # + OnCallReadPort.categoryEscalationPolicyId + bindOnCallReadPort wiring
├── pagerduty-adapter.ts        # + categoryEscalationPolicies configSchema field
│                                #   + parseCategoryEscalationPolicies (canonical parser, R0/M2)
│                                #   + validateReferences implementation (calls readEscalationPolicy
│                                #     per id; attaches `status` to its own thrown errors so
│                                #     validateReferences can tell 404 from transient — R0/S3)
└── validate.ts                 # unchanged (validateConfig stays format-only, per research.md R4)

libs/oncall/src/
├── types.ts                    # + PagingInput.routedPolicy (optional)
├── escalation.ts                # + chainIdentity() (new export); attemptedEscalationLevels and
│                                 #   resolveNextEscalation each gain an optional, back-compat-default
│                                 #   chainId parameter (research.md R0/M1) — buildEscalationChain's
│                                 #   OWN logic stays unchanged, per #645's constraint
└── paging.ts                   # buildPagingNotification renders the new line when present;
                                 #   escalationIdempotencyKey gains an optional chainId parameter
                                 #   (research.md R0/M1)

apps/core-api/src/integrations/
└── integrations.service.ts     # configureForTenant AND patchConfig both call
                                 #   adapter.validateReferences?.() when present, after checkUrlFields
                                 #   (research.md R0/M3, S4); patchConfig calls it against
                                 #   {...existing.secrets, ...existing.nonSecrets, ...partial}

apps/core-api/src/oncall/
├── pagerduty-oncall-provider.ts   # + categoryEscalationPolicyId (imports the canonical parser from
│                                  #   @landfall/integrations rather than redefining it — R0/M2)
├── in-memory-oncall-provider.ts   # + InMemoryOnCallSeed.categoryEscalationPolicies seed field +
│                                  #   categoryEscalationPolicyId implementation (R0/M2)
├── oncall.service.ts              # + resolveCategoryEscalationPolicy(slug, category) — returns
│                                   #   { policyRef, providerId: string, levels } (never a literal
│                                   #   'pagerduty' type — R0 nit)
│                                   #   + sendEscalationPage passes routedPolicy through and computes
│                                   #     the chain-scoped idempotency key for a provider-policy page
└── escalation-sweep.service.ts    # sweepIncident: reads category/categoryConfirmed threaded from
                                    #   sweepTenant's existing findMany select (no third getState()
                                    #   call — R0/S2), resolves the category policy AFTER the
                                    #   outstanding-timeout gate (R0/S1), computes chainId via
                                    #   chainIdentity(chain) for the resolveNextEscalation call and
                                    #   the chain-exhausted dedupe check (R0/M1)

tests/ (co-located, matching this codebase's existing convention — no separate tests/ tree)
├── libs/integrations/test/…              # validateReferences unit + contract tests (incl. the
│                                          #   404-vs-transient distinction, S3)
├── libs/oncall/test/…                    # paging.ts routedPolicy rendering + chain-scoped
│                                          #   idempotency-key tests; escalation.ts chainIdentity /
│                                          #   chain-scoped attempted-levels / resolveNextEscalation
│                                          #   tests, INCLUDING the M1 regression test (spec.md
│                                          #   Acceptance Scenario 2.4)
├── apps/core-api/src/oncall/*.spec.ts    # resolveCategoryEscalationPolicy, sweepIncident unit tests;
│                                          #   existing fakes in oncall-schedule.spec.ts /
│                                          #   oncall-handoff-sweep.service.spec.ts updated for the
│                                          #   new OnCallProvider/OnCallReadPort member (R0/M2)
└── apps/core-api/test/integration/
    └── oncall-escalation.integration-spec.ts   # extended, not forked (quickstart.md §7) — includes
                                                 #   the end-to-end M1 regression scenario
```

**Structure Decision**: No new app, lib, or directory. Every change lands inside the four existing
libs/apps that already own this domain (`libs/integrations`, `libs/oncall`,
`apps/core-api/src/integrations`, `apps/core-api/src/oncall`) — matching research.md's finding that
this feature needs zero new bespoke mechanisms (R3: no new table; R5: reuses `OnCallService`'s
existing PagerDuty-port + responder-widening pattern; R2: `buildEscalationChain` itself is not
touched).

## Complexity Tracking

No Constitution Check violations — every principle row above is a clean PASS with cited evidence,
and the Integration Definition of Done gate does not apply (research.md R7). This table is
intentionally empty.
