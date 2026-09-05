# Research: Paging-Tool Ingest Hardening

## R1: What "cost-ascending, oracle-free rejection" concretely means here

**Decision**: Reuse feature 040's `SnsSignatureGuard` (`apps/core-api/src/selfmon/sns-signature.guard.ts`) ordering as the template: (1) zero-cost structural/header pre-filter, (2) parse + schema-validate the body, (3) fail-closed on missing configuration *before* any secret/signature check, (4) the actual signature/HMAC/secret verification, (5) only then any database read. Every rejection at any step throws the same uniform, reason-free body for its status class; the real reason goes to an audit log, not the response.

**Rationale**: This is the one in-repo precedent for exactly this threat model (a public, credential-bearing ingest endpoint that must not become a database-amplification vector or a configuration oracle). PagerDuty/Opsgenie use a shared-secret/HMAC model rather than SNS's CA-signed-certificate model, so the specific cryptographic primitive differs, but the *ordering discipline* — cheap checks before expensive ones, uniform rejection body, fail-closed on missing config — transfers directly and #206/#207 are expected to already implement their own guards in this shape (this story's job is to prove it, not invent it a second time).

**Alternatives considered**:
- Inventing a bespoke ordering per-provider — rejected: two different orderings for structurally identical threat models is pure inconsistency with no benefit, and it would fork the audit/rejection-reason vocabulary feature 040 already established (`RejectionReason` enum shape).
- A generic rate-limiter (`@nestjs/throttler`) as the *only* defense — rejected as insufficient on its own: throttling caps request rate but does not by itself guarantee a rejected request skips the database; the ordering requirement is what guarantees that, and throttling remains a reasonable secondary/defense-in-depth layer if #206/#207 already apply it (not introduced fresh by this story).

## R2: How "replay" is verified without a new persisted concept

**Decision**: Treat replay/idempotency as an assertion against state #206/#207 already persist — a linkage row + timeline event keyed by the provider's own alert/incident identifier (`OpsgenieAlertLink`-shaped per #207's `specs/052-opsgenie-webhook-ingest/`, and #206's analogous PD linkage). This story's integration tests POST the identical payload twice and assert: exactly one incident, exactly one `*.created`-class timeline event, and no duplicate linkage row.

**Rationale**: Feature 048's precedent (`utteranceId` timeline-identity check, referenced in CLAUDE.md) and #207's task T021a/T021b (`recordAction` idempotency mirroring that pattern) establish that idempotency in this codebase is done as a **read-before-append check against the incident's own timeline**, not a separate dedup table or a Redis-based nonce cache. This story verifies that mechanism holds under an actual redelivered webhook, it does not add a new one.

**Alternatives considered**:
- A dedicated Redis-based delivery-id dedup cache (as some webhook consumers use) — rejected: introduces new stateful infrastructure for a guarantee the timeline-identity-check pattern already provides for free, violating Principle III's "no new state unless durable and necessary" spirit and Principle I's buy-over-build discipline (nothing to buy or build here — reuse what exists).

## R3: Where the setup documentation lives

**Decision**: `docs/integrations/paging-tool-setup.md`, a new file under a new `docs/integrations/` directory.

**Rationale**: Surveyed the repo for an existing home for admin-facing, provider-specific setup instructions (as opposed to internal engineering docs like `EDGE_AGENT_INTEGRATION.md` or `docs/strategy/PRODUCT_PLAN.md`). None exists yet — prior integration work (feature 018's ten providers, feature 041's config UI) documents *configuration* in-app (the integrations page) but has not needed a step-by-step "go to your PagerDuty account and click X" doc before, because those are pull-based (Landfall calls out) rather than push-based (the provider calls in) and so needed no external-facing webhook setup instructions. This is the first push-based, customer-configured-webhook integration in the repo, so a new doc location is a reasonable, minimal addition rather than overloading an unrelated existing doc.

**Alternatives considered**:
- Inline in the in-app integrations page only (no markdown doc) — rejected: FR-008/FR-009 need something an admin can follow *before* or *while* configuring the external provider's UI, which is naturally a doc, not a runtime UI string; an in-app pointer to the same content is a reasonable follow-up but not a replacement.
- `specs/052-opsgenie-webhook-ingest/` / a hypothetical `specs/0NN-pagerduty-webhook-ingest/` quickstart.md — rejected as the *sole* location: those are engineering quickstarts for verifying the feature works, not durable, discoverable admin-facing docs; this story's doc is written for an audience that will never open `specs/`.

## R4: Test file organization — one suite or two

**Decision**: Two new integration-test files, one per provider (`trigger-pagerduty-hardening.integration-spec.ts`, `trigger-opsgenie-hardening.integration-spec.ts`), each covering that provider's valid/invalid-signature/replay/malformed-shape matrix from FR-001, plus a small shared "unrecognized-shape-vs-all-three-providers" assertion co-located with whichever file is created second (to avoid a third near-empty file). If #207's own task set already created an Opsgenie-specific integration spec covering some of this matrix, this story's tasks (`/speckit.tasks`) extend that file rather than duplicating it — `/speckit.tasks` will check the actual state of `apps/core-api/test/integration/` at task-generation time.

**Rationale**: Matches the existing one-file-per-concern convention in `apps/core-api/test/integration/` (e.g., `trigger.integration-spec.ts` for the base CloudWatch/Datadog contract, `voice.integration-spec.ts` for the voice module) rather than one large cross-provider file, which existing files avoid.

**Alternatives considered**: A single `ingest-hardening.integration-spec.ts` covering both providers — considered but rejected as the default because it would either duplicate provider-specific Testcontainers setup or force an awkward shared fixture; kept as a fallback only if `/speckit.tasks` finds the per-provider split creates excessive duplication once #206/#207's actual code shape is visible.

## R5: Structural verification of "no database call before signature check"

**Decision**: Verify FR-002/FR-006 (zero DB calls on early rejection) via a spy/mock on the Prisma/repository layer injected into the guard under a standalone Nest testing module (unit-test level, not full Testcontainers) — assert the mock's call count is zero after an early-stage rejection. This mirrors how a guard's internal ordering is typically verified without needing a real database at all for *this specific* assertion, while the Testcontainers suite (FR-001) still exercises the full real-database path for the end-to-end scenarios.

**Rationale**: A full Testcontainers integration test *can* prove "an incident was not created," but proving "zero queries were issued" is more directly and cheaply verified by intercepting the DB client than by inference from the absence of a side effect; using the lightest-weight tool for each claim keeps the suite fast, consistent with the repo's general pattern of unit tests for internals and integration tests for cross-boundary contracts.

**Alternatives considered**: Relying solely on the Testcontainers suite's absence-of-incident assertion as indirect proof of "no DB call" — rejected as weaker evidence (an incident could be absent for reasons other than "no query was ever issued," e.g. a query that ran and correctly found nothing to do) and less precise for SC-002's explicit "verified by an automated assertion" wording.
