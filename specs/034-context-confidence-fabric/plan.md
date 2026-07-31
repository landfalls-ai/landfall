# Implementation Plan: Context-Confidence Fabric (Admission-Gated Shared Context)

**Branch**: `034-context-confidence-fabric` | **Date**: 2026-07-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/034-context-confidence-fabric/spec.md` (derived from `BRIEF.md`)

## Summary

Claims — findings, hypotheses, causal claims, and directives, but **not** ordinary chat — become **staged by default** instead of published. A staged claim sits in an opt-in, room-visible staging area and is excluded from the main feed and from **every agent's context window except the author's own agent's**. It enters the shared context only when `decideAdmission(claim, evidence, policy)` says so: a pure, total fold over the incident timeline that evaluates a **conjunction of named conditions tiered by claim class** (`observation` → `correlation` → `causal` → `directive`, bars scaling with blast radius) and returns an **evidence lattice rung** (`unsupported < asserted < corroborated < reproduced`), the named **contributions** that produced it, and — when short — an actionable **shortfall**. **No numeric admission score exists**, deliberately (research.md D3).

This is a **generalization of shipped feature 029, not a competitor**. `decideAdmission` lives *inside* `libs/vetting` beside `decideQuarantine` and shares one extracted `quorum.ts`; the enforcement filter is added to the *same* `apps/core-api/src/vetting/context-filter.ts` that 029 already uses, composed as `admittedOnly(excludeQuarantined(timeline), viewer)` at the *same* two agent-context-assembly boundaries. **Admission is the gate in; 029's quarantine remains, unchanged, the escape hatch out.** 034 builds no second contest/demotion mechanism — decay is its only extra demotion path, and it is an explicit appended event, never a silent removal.

Per-kind policy is data (`kinds.ts`) with a **non-overridable product floor clamped inside the decision function itself**, so no configuration — tenant or per-engagement — can permit agent-only admission or disable the staging boundary. The whole feature ships **default-OFF per tenant** with pre-enablement claims **grandfathered as admitted**, so enabling it mid-engagement is non-destructive. The close-out "considered, not admitted" appendix extends `libs/scribe`'s optional-section pattern exactly as 029's `wrongContext?` did.

**Scope discipline**: only the brief's Axis 1 (the admission decision) is in scope. Persona lenses (Axis 2), the `Engagement` root aggregate (Axis 3), and the kind-agnostic UI (Axis 4) are **out of scope** and belong to follow-on features — per the brief's own risk section ("four axes is too much for one feature"). "Engagement" is adopted as vocabulary only; nothing is renamed.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (existing core-api `VettingModule` extended, `DiagnosisModule` filter extended, `ScribeModule`); `@landfall/vetting` (extended in place); `@landfall/edge-consolidation` (`ActorRef`, `sanitizeDisplayName`, the `humanActorId`/`agentInstanceId` actor model); `@landfall/events` (outbox → NATS → Socket.IO); `@landfall/persistence` (`withTenant` RLS + timeline store); `@landfall/dashboard-engine` (`DataProxy`/`SignalsDataProxy` for descriptor re-resolution); `@landfall/scribe`; `@nestjs/throttler`; React 18 web feed
**Storage**: PostgreSQL event store — **no new tables**; new event *types* on the existing `TimelineEvent` (core `projectState` ignores unknown types). **One additive nullable column** `Organization.admissionPolicy Json?` + migration, landing with US4 only
**Testing**: Jest unit gate tests for the pure lib (TDD, mirrors `libs/vetting`'s existing suites); core-api Testcontainers integration covering stage → corroborate → admit → **per-viewer agent-context assembly** → decay → close-out appendix; plus a regression run of 029's existing gate tests to prove the `quorum.ts` extraction is behavior-identical
**Target Platform**: Linux containers, multi-instance behind the Redis Socket.IO adapter
**Project Type**: Web application — NestJS backend services + React SPA in one monorepo
**Performance Goals**: Admission/demotion visible to all viewers and in the next agent turn within 5s (SC-002); staged-claim count within 5s (SC-013)
**Constraints**: Staged claims reach 0% of other participants' agent context and 0% of the main feed (SC-001); no agent-only admission above `observation` (SC-005); admitted context stays untrusted data (SC-006 — the injection boundary); admission never satisfies approval (SC-007); byte-identical replay, no state outside the log (SC-008); no configuration can cross the product floor (SC-011); enabling mid-engagement removes nothing (SC-014)
**Scale/Scope**: Per-engagement, low event volume. Viewer-scoped assembly is one shared admitted base plus a per-author staged delta (research.md D5) — no per-persona fan-out in this feature

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: **PASS.** No infrastructure is introduced; every non-core dependency (event bus/outbox, RLS tenancy, realtime fan-out, identity/attribution, throttling, the credential-proxied data path, the audit interceptor, the approval gate, the postmortem projection) is an already-adopted component reused unchanged. Authorization stays bought (existing RBAC guards + the adopted Zanzibar-style engine). The one adjacent OSS option — **OPA/Rego and AWS Cedar** as the home for the admission rules — was evaluated and rejected with reasons recorded in research.md ("Buy-vs-build evidence"). What is built is the domain decision itself, which Principle I explicitly reserves for in-house work.
- **II. Security & Multi-Tenant Isolation**: **PASS — and central.** The staging boundary is a **trust boundary**, enforced default-deny at the single existing chokepoint (`context-filter.ts`) composed with 029's quarantine filter, so a claim that has not earned admission cannot reach another participant's agent. FR-017/FR-018 keep admitted context as **untrusted data** — the evidence level is never rendered as authority, and an agent cannot launder chat or staged content into shared context by citing it; this is the prompt-injection boundary and is treated as a security requirement, not a nicety. All events are engagement-scoped and tenant-isolated via the existing `withTenant` RLS. Policy administration is authorization-checked and audited, and the **product floor is clamped inside the decision function** so a bypassed write-path validation still cannot weaken the gate (defense in depth). Rate limits + one-active-position-per-participant prevent a lone actor from admitting alone.
- **III. Scale & Statelessness**: **PASS (with a recorded note).** Every admission state is a **pure projection of the timeline**; any instance can serve any viewer or turn, and propagation rides the existing outbox → NATS → Socket.IO fan-out with no in-memory authority. *Note*: FR-015 makes agent-context assembly **viewer-dependent** for the first time (the author's own agent sees that author's staged claims). It stays stateless and pure, and the cost is bounded to one shared admitted base plus a small per-author delta (research.md D5) — but this is the seam at which the deferred persona-lens feature would multiply assemblies, and a caching story is a prerequisite for *that* feature, not for this one.
- **IV. Event-Sourced Truth & Immutable Audit**: **PASS — and central.** Staging, corroboration, contest, verification, admission, demotion, withdrawal, override, and per-engagement policy tightening are each an **appended immutable event** carrying actor and provenance; nothing mutates or deletes a claim's originating event. Invariant 5 is honored literally — there is **no hidden mutable score**: the decision is recomputed from the log, and the one time-dependent behavior (decay) either marks stale or emits an **explicit** demotion event, never a silent removal. Grandfathering is itself a visible decision trigger, not an invisible default.
- **V. Human-in-the-Loop**: **PASS — and the sharpest edge of this feature.** FR-005 (invariant 1) makes an agent quorum structurally incapable of admitting anything above an `observation`, and the one auto-admission carve-out derives its authority from the **platform's own re-resolution of a data descriptor**, never from an agent's assertion (research.md D6). A human can override in both directions (FR-009). FR-020 (invariant 6) keeps admission and approval strictly separate: an admitted directive changes no approval, dry-run, or execution state.
- **VI. Monorepo & NestJS Discipline**: **PASS.** New pure logic extends the existing monorepo lib `libs/vetting`; wiring extends the existing NestJS `VettingModule` (controller + service, existing Guards/tenant context/`@nestjs/throttler`) and the existing `DiagnosisModule` filter call sites. `libs/scribe` gains one optional section. No new deployable service, no bespoke framework primitives.
- **VII. Spec-Driven, Test-Backed**: **PASS.** specify → clarify → plan → tasks → analyze, with the pure decision gated by unit tests (tiered bars, agent-alone rejection, contradiction penalty, contest subtraction, lattice rungs, shortfall text, floor clamping, replay determinism) and a Testcontainers integration test proving the per-viewer boundary. 029's existing gate tests are re-run unchanged as the regression proof that extracting `quorum.ts` did not alter quarantine behavior.

**Result: PASS — no violations. Complexity Tracking not required.** The one deviation-shaped item (viewer-dependent assembly) is recorded above and in research.md D5 as a bounded, principle-compliant consequence of FR-015, not an unjustified complexity.

## Project Structure

### Documentation (this feature)

```text
specs/034-context-confidence-fabric/
├── BRIEF.md             # Pre-spec research seed (input)
├── spec.md              # Feature specification (+ Clarifications: 17 agent-made decisions)
├── plan.md              # This file
├── research.md          # Phase 0 output (D1–D11 + buy-vs-build evidence)
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output (lib API + filter contract + events + HTTP)
├── checklists/          # requirements.md (spec quality + invariant coverage)
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/vetting/src/                      # EXTENDED IN PLACE (not a new lib — research.md D1)
├── types.ts                           #   EXTEND: ClaimClass, AdmissionState, EvidenceLevel, Contribution,
│                                      #     Shortfall, Claim, Corroboration, VerificationRecord,
│                                      #     AdmissionPolicy, AdmissionOutcome, ClaimsProjection.
│                                      #     Documents that EvidenceLevel is NOT PathConfidence.score.
├── events.ts                          #   EXTEND: CLAIM_EVENT_TYPES + builders (claim.staged/corroborated/
│                                      #     contested/verified/admitted/demoted/withdrawn/policy.tightened)
├── quorum.ts                          #   NEW: corroboration primitives EXTRACTED from policy.ts/vetting.ts
│                                      #     (distinct-actor counting, human/member predicates, net tally),
│                                      #     consumed by BOTH decideQuarantine and decideAdmission
├── kinds.ts                           #   NEW: per-kind AdmissionPolicy constants + PRODUCT_FLOOR +
│                                      #     clampToFloor() (applied INSIDE decideAdmission)
├── admission.ts                       #   NEW: decideAdmission(claim, evidence, policy) -> AdmissionOutcome
│                                      #     (pure, total; tiered conditions; lattice rung; contributions; shortfall)
├── claims.ts                          #   NEW: projectClaims(events, opts) -> per-claim state + admittedSeqs +
│                                      #     stagedSeqsByAuthor + staleSeqs (the fold; mirrors projectVetting)
├── appendix.ts                        #   NEW: buildConsideredNotAdmitted(projection) -> close-out section
├── policy.ts                          #   REFACTOR ONLY: decideQuarantine now calls quorum.ts (behavior identical)
├── vetting.ts                         #   REFACTOR ONLY: computeTally now calls quorum.ts (behavior identical)
└── index.ts                           #   EXTEND: barrel

libs/vetting/test/                     # EXTEND — new gate suites; 029's existing suites re-run UNCHANGED

apps/core-api/src/vetting/             # EXTENDED (the same module 029 introduced)
├── context-filter.ts                  #   EXTEND — THE single enforcement chokepoint. Adds
│                                      #     admittedOnly(timeline, viewer, policy); callers compose
│                                      #     admittedOnly(excludeQuarantined(tl), viewer)
├── admission.service.ts               #   NEW — stage/corroborate/contest/withdraw/override writes; resolves
│                                      #     ActorRef server-side; appends the derived claim.admitted event
├── admission.controller.ts            #   NEW — claim HTTP surface (guarded, default-deny, throttled)
├── admission-policy.controller.ts     #   NEW (US4) — GET/PATCH /orgs/:slug/admission-policy (admin-gated,
│                                      #     audited, 422 on a PRODUCT_FLOOR violation)
├── verification.service.ts            #   NEW — re-resolves a claim's data descriptor through the existing
│                                      #     credential-proxied DataProxy; appends claim.verified
└── vetting.module.ts                  #   EXTEND — register the above

libs/config/src/                       # EXTEND — ADMISSION_GATE_ENABLED (default false, FR-037)

apps/core-api/src/diagnosis/           # EXTEND — the SAME two boundaries 029 already filters
├── diagnosis.service.ts               #   ports.room.updates: compose admittedOnly(...) with the existing
│                                      #     excludeQuarantined(...); tag retained staged rows `staged: true`
└── chat-reaction.service.ts           #   react(): same composition

libs/scribe/src/                       # EXTEND — one optional section (mirrors wrongContext?/voice?/onCall?)
├── types.ts                           #   add ConsideredNotAdmittedSection + optional field on PostmortemDraft
└── postmortem.ts                      #   fold claim.* events inside the existing switch

libs/persistence/prisma/               # US4 ONLY — ONE additive nullable column
└── schema.prisma + migrations/        #   Organization.admissionPolicy Json?  (mirrors 031's incidentCounter).
                                       #   The per-tenant enablement flag lives INSIDE that JSON
                                       #   (`{ enabled, kinds }`) so the feature adds exactly one column.

apps/web/src/…                         # EXTEND — staging area (opt-in, labeled), pending-claim count,
                                       #   "why is this here?" explanation panel, shortfall for authors,
                                       #   stale marker, close-out appendix rendering. Reuses the existing
                                       #   `incident.event` realtime channel + client re-projection.

apps/core-api/test/integration/        # NEW — admission.integration-spec.ts (Testcontainers)
```

**Structure Decision**: Web-application layout, with the decisive choice being **extension over addition**. The brief proposed a new `libs/context-fabric`; research.md D1 rejects that because the brief's own top risk is promotion and quarantine drifting apart, and two sibling libs guarantee two quorum implementations. Everything therefore lands in the modules that already own these concerns: the decision in `libs/vetting`, the enforcement in the one `context-filter.ts` that 029 already made the single chokepoint, the close-out section in `libs/scribe`'s established optional-section slot. The only genuinely new surfaces are the admission write/verification services and the web staging UI. No new lib, no new deployable service, no new tables (one additive nullable column, US4 only).

## Complexity Tracking

> No Constitution Check violations — section intentionally empty. The viewer-dependent context assembly introduced by FR-015 is recorded under Principle III above and in research.md D5 as a bounded, principle-compliant consequence, with the caching prerequisite assigned to the deferred persona-lens feature.
