# Research: Decide whether the mock provider belongs in the production registry

## R1 — Enumerating every consumer of the `mock` provider id (the issue's own acceptance criterion)

**Decision**: Treat the enumeration as conclusive, not preliminary. `grep -rln "MockIntegrationAdapter\|'mock'"`
across `apps/`, `libs/`, and `specs/` (excluding unrelated `voice`/STT "mock" matches, which are a
different subsystem's own test doubles and share nothing with the integrations registry) finds exactly:

- `apps/core-api/test/integration/integrations.integration-spec.ts` — Testcontainers, asserts on
  `providers.find(p => p.id === 'mock')` at three points (listing, configure, health-freshness).
- `apps/core-api/test/integration/integration-config-durability.integration-spec.ts` — Testcontainers,
  asserts on `mock` row durability/dedup across configure calls and cross-org isolation.
- `libs/integrations/test/integrations.spec.ts` — unit-level, builds `new
  IntegrationRegistry().register(new MockIntegrationAdapter())` directly; never touches
  `IntegrationsService`.
- `apps/core-api/src/integrations/integrations.service.ts:173` — the one production registration this
  story changes.

No hit in any `specs/**/*.md` names `mock` as a dependency of a demo/CTF/onboarding flow (feature 022's
CTF harness and feature 036's guided demo were both checked by name and by grepping their own spec
directories for `mock` — neither references it).

**Rationale**: The issue is explicit that this decision must be evidence-based ("decide, don't assume"),
and the evidence is unambiguous once actually gathered — three test files, zero product surfaces. This
removes the "genuinely ambiguous product call" framing the issue leaves open as a possibility; see
spec.md Clarifications.

## R2 — The gating mechanism: `LANDFALL_FAKE_SOURCE`'s pattern, not `NODE_ENV`/`DevServiceLoginModule`

**Decision**: Gate `mock`'s registration on a new, explicit opt-in environment variable
(`LANDFALL_MOCK_PROVIDER`, or whatever exact name the implementer picks following the `LANDFALL_*`
convention `LANDFALL_FAKE_SOURCE` already established), checked the identical way:

```ts
if (process.env.LANDFALL_MOCK_PROVIDER === '1') {
  this.registry.register(new MockIntegrationAdapter());
}
```

placed in the constructor body (alongside the existing `LANDFALL_FAKE_SOURCE` conditional at
`integrations.service.ts:247-249`), with the unconditional `.register(new MockIntegrationAdapter())`
call removed from the field-initializer chain at the top of the class.

**Rationale — why not `NODE_ENV`, and why not `DevServiceLoginModule`'s pattern**: A bare
`process.env.NODE_ENV !== 'production'` check would technically work, because CLAUDE.md documents that
every AWS Terraform environment (including `dev`) hardcodes `NODE_ENV=production` — so it would
correctly exclude the mock provider from both the live AWS `dev` deployment and any future `prod` one,
while remaining available in local Jest/Testcontainers runs (where `NODE_ENV` is never `'production'`).
It is rejected anyway, in favor of the explicit-opt-in shape, for two reasons: (1) `LANDFALL_FAKE_SOURCE`
already established the more conservative "even a local run has to ask for it" posture for the identical
class of decision, four days before this spec, in the same file — using a weaker gate for an equally
sensitive adapter directly beside a stronger one would be an inconsistency the next engineer has to
puzzle out; (2) `DevServiceLoginModule`'s `isRealProduction`/`DEPLOY_ENV`-aware pattern is a **trap** for
this specific decision, not a stronger version of the same idea — it exists specifically so ITS feature
(a dev login bypass) stays reachable on AWS `dev` (issue #943 fixed exactly this: a bare `NODE_ENV` check
couldn't open there, which was a bug for that feature). Reusing it here would silently leave the mock
provider reachable on AWS `dev` — which is the live, customer-facing deployment this decision most needs
to close it in (per this repo's own "dev env is production" operating note). The two modules solve
inverted problems that happen to share a vocabulary (`isRealProduction`/`NODE_ENV`/`DEPLOY_ENV`); copying
the mechanism without re-deriving the intent would ship a fix that looks complete and isn't.

**Alternatives considered**:
- *`NODE_ENV !== 'production'`.* Rejected per above — would work, but is a weaker, less-established
  posture than the sibling pattern already sitting in the same constructor for the same class of problem.
- *`DevServiceLoginModule`'s `isRealProduction`/`DEPLOY_ENV` pattern.* Rejected — solves a different,
  inverted problem (stay reachable on AWS `dev` vs. never be reachable there); copying it would be a
  real regression relative to even the `NODE_ENV`-only alternative.
- *A per-organization feature flag (only some orgs can see `mock`).* Rejected: no evidence any
  organization needs it at all (R1); a per-org toggle would be new plumbing for a capability nothing uses.
- *Delete `MockIntegrationAdapter` entirely.* Rejected — the epic's own constraint preserves its value as
  a copyable template, and its unit test (`integrations.spec.ts`) still exercises the class directly with
  no dependency on registry visibility; deleting it would also be a larger, less reversible change than
  the registration-gating this story actually needs.

## R3 — Updating the two Testcontainers suites, mirroring `marketplace.integration-spec.ts` exactly

**Decision**: `integrations.integration-spec.ts` and `integration-config-durability.integration-spec.ts`
each gain the same `beforeAll`/`afterAll` set-and-restore block `marketplace.integration-spec.ts` already
uses for `LANDFALL_FAKE_SOURCE`:

```ts
const previousMockFlag = process.env.LANDFALL_MOCK_PROVIDER;
beforeAll(() => { process.env.LANDFALL_MOCK_PROVIDER = '1'; /* ...boot the stack... */ });
afterAll(() => {
  if (previousMockFlag === undefined) delete process.env.LANDFALL_MOCK_PROVIDER;
  else process.env.LANDFALL_MOCK_PROVIDER = previousMockFlag;
});
```

**Rationale**: A directly copyable, already-proven pattern in the same test directory — no new test
infrastructure invented. `libs/integrations/test/integrations.spec.ts` needs no such change (R1 — it
never goes through `IntegrationsService`).

## R4 — Scope boundary against sibling stories

Verified directly: this story is independent of #332/#333/#334. If `mock` stays reachable under the
opt-in flag (test/dev only), its `baseUrl` field is still discovered and guarded by story #332's
schema-driven `findUrlFields`/`checkUrlFields` and, at read time, by whatever story #333 establishes for
`VerifyContext.fetchImpl`'s production default — this story changes WHO can reach `mock` at all, never
what happens to its `baseUrl` once reached. No file this story touches overlaps with any file stories
#332/#333/#334 touch, except `integrations.service.ts` (this story: registration only, in the
constructor; stories #332/#333 there: `checkUrlFields`/`allowInsecureHttp` wiring, a different section
of the same file) — a straightforward, non-conflicting co-location, not a dependency in either direction.
