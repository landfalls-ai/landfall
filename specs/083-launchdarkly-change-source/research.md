# Research: LaunchDarkly Flag Changes as a Change Source

## R1 — Read the Audit Log API, not the flag-evaluation SDK

**Decision**: Call LaunchDarkly's REST Audit Log endpoint (`GET /api/v2/auditlog`, filterable by `after`/`before` timestamps and `q`) via plain injected `fetch`, exactly like every other adapter in `libs/integrations` (Coralogix, Datadog, AWS) calls its provider's REST API. Do **not** add the `launchdarkly-node-server-sdk` npm package — that SDK is built for flag *evaluation* (streaming connections, flag-value caching), a completely different job from "list what changed in a time window."

**Rationale**: The source story is explicit that current flag values answer a different question than "what changed and when" — the audit log is the only surface with that shape. Adding the evaluation SDK would be new-dependency weight (Principle I: adopt only what's needed) for a capability (flag evaluation) this feature doesn't use.

**Alternatives considered**:
- **LaunchDarkly's official Node SDK.** Rejected: it evaluates flags against a streaming connection; audit-log history isn't in its scope, so it would be a dependency that solves a different problem while leaving this one unsolved.
- **Poll current flag state and diff against the last poll.** Rejected outright by the story itself — this loses the actor and the precise timestamp, and requires this feature to keep its own polling state (violates Principle III statelessness for no benefit over a documented, purpose-built audit endpoint).

## R2 — Environment and project are both explicit, required config fields

**Decision**: `LaunchDarklyIntegrationAdapter.configSchema` requires three fields: `apiKey` (secret), `projectKey` (text, required), `environmentKey` (text, required) — no `select` populated from a live API call (that would require a privileged pre-auth call before the key is even verified), just required plain fields the administrator fills in from their own LaunchDarkly dashboard.

**Rationale**: FR-006 (environment) is explicit in the source story; FR-013 (project) is this plan's extension of the same principle, recorded in spec.md's Assumptions because the story didn't call it out directly but the identical "which one is production" ambiguity applies. Keeping both as plain required text fields (not a live-populated dropdown) avoids adding a privileged "list projects" pre-verification call, keeping the same low-privilege posture `verify()` itself commits to (R3).

**Alternatives considered**:
- **Auto-detect environment from the API key's scope.** Rejected: LaunchDarkly API keys aren't necessarily environment-scoped in a way that's safe to infer from, and the story explicitly forbids inference here.
- **A `select` field populated by calling LaunchDarkly's projects/environments list API during configuration.** Rejected for now: doable later as a UX improvement, but it requires a working, sufficiently-scoped key before the field can even render, complicating the configuration flow's error states for no correctness benefit this increment needs.

## R3 — `verify()` targets the narrowest read that proves the key works

**Decision**: `verify()` calls `GET /api/v2/auditlog?limit=1` (or the equivalent smallest-payload query the Audit Log API supports) — a single, minimal read against the exact endpoint this adapter actually needs, not a broader "list all my projects" or "list all my flags" call.

**Rationale**: FR-009 requires `verify()` to prove the key works "without implying project-wide read access." Hitting the *exact* endpoint the adapter will actually use for real reads (rather than some other, broader endpoint) is both the simplest and the most honest proof — it verifies exactly the capability the feature depends on, no more, no less.

**Alternatives considered**: Calling a generic account/user-info endpoint. Rejected: proves the key is *valid* but not that it can read the audit log specifically — a key valid for the account but lacking audit-log read permission would falsely verify as healthy, which is a worse property than what's specified here.

## R4 — Registry integration: additive, not a special case

**Decision**: `LaunchDarklyIntegrationAdapter` is registered in `libs/integrations/src/registry.ts` exactly like the other 10 providers — no conditional logic, no separate registration path for "change-capable" adapters. `SOURCE_TO_INTEGRATION` (`tenant-credential-resolver.ts`) gains one entry once #285 defines what source identifier the `change` capability's callers use to look this adapter up (a decision that belongs to #285's plan, not this one — this adapter simply declares `capabilities: ['change']` and lets the existing `listProviders(slug, capability)` mechanism find it).

**Rationale**: FR-002/FR-011 require this adapter to appear/disappear from capability listings using the exact same mechanism every other adapter already relies on — no new listing logic, per Principle I's "reuse over reinvention" and per #285's own design constraint 040 warns against ("do not collide with #276's SOURCE_TO_INTEGRATION comment").

**Alternatives considered**: A LaunchDarkly-specific registration/listing path. Rejected outright — there is no reason this adapter needs one, and creating one would be exactly the kind of avoidable special-casing the constitution's buy/adopt principle warns against for infra-shaped code.
