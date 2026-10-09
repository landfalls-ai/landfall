# Feature Specification: Decide whether the mock provider belongs in the production registry

**Feature Branch**: `335-mock-adapter-registry-decision`
**Created**: 2026-09-11
**Status**: Draft
**Input**: GitHub issue #335 (Epic #331) — "`MockIntegrationAdapter` ships in the production registry and will send a secret to any URL"

## Clarifications

### Session 2026-09-11

- Q: The issue frames this as "decide, don't assume" and lists three plausible outcomes in rough order of preference — is this a genuinely ambiguous product call, or does the evidence conclusively point one way? → A: Conclusively one way — not a product-judgment call left open by this planning pass. Every current consumer of the `mock` provider id was enumerated by direct grep across `apps/`, `libs/`, and `specs/` (the issue's own acceptance criterion): `apps/core-api/test/integration/integrations.integration-spec.ts`, `apps/core-api/test/integration/integration-config-durability.integration-spec.ts`, and `libs/integrations/test/integrations.spec.ts` — all three are tests, and the last one builds its own throwaway `IntegrationRegistry` directly (`new IntegrationRegistry().register(new MockIntegrationAdapter())`), never going through the production `IntegrationsService` registry at all. No CTF fixture (feature 022), no guided-demo seed (feature 036), no marketplace/demo script anywhere in the tree references provider id `'mock'`. It is exactly what its own file header says: "a template/test IntegrationAdapter" — genuinely just test scaffolding that leaked into the production registry, matching the epic's own third-listed-but-actually-correct hypothesis.
- Q: Is there already an established, in-repo pattern for "a provider that exists for test/dev purposes and must never be visible to a real customer," rather than needing to invent a new gating mechanism? → A: Yes, and it is nearly exact — found in the SAME constructor `MockIntegrationAdapter` is registered in. `FakeSourceIntegrationAdapter` (added 2026-09-06, feature `20260906-204144-data-source-sdk`, four business days before this spec) is registered conditionally on an explicit opt-in env var, `LANDFALL_FAKE_SOURCE === '1'`, with a comment reasoning through precisely this question: *"a development aid, never a provider a customer should see. Gated on an explicit opt-in flag rather than on nodeEnv, so even a local run has to ask for it and a production process cannot list it."* Its own Testcontainers test (`marketplace.integration-spec.ts`) sets/restores that env var around the suite (`process.env.LANDFALL_FAKE_SOURCE = '1'` in `beforeAll`, restored in `afterAll`) — a directly copyable pattern for this story's own `LANDFALL_MOCK_PROVIDER` flag and its two Testcontainers consumers.
- Q: Would gating on a bare `NODE_ENV !== 'production'` check (or `DevServiceLoginModule`'s `DEPLOY_ENV`-aware `isRealProduction` pattern) be an acceptable alternative? → A: `NODE_ENV !== 'production'` alone would work (per CLAUDE.md, every AWS Terraform environment including `dev` hardcodes `NODE_ENV=production`, so this correctly excludes the mock provider from both the live `dev` and any future `prod` AWS deployment while remaining available to local Jest/Testcontainers, where `NODE_ENV` is not `'production'`) but is explicitly NOT the pattern this story should copy: `DevServiceLoginModule`'s `isRealProduction`/`DEPLOY_ENV` logic was built specifically so ITS feature stays reachable on AWS `dev` (issue #943 — a bare `NODE_ENV` check couldn't open there, which was the bug). Copying that pattern here would be a real, non-obvious mistake: it would leave the mock provider reachable on AWS `dev` — which, per this repo's own operating note, IS the live, customer-facing product today, the one environment this vulnerability actually matters in. `LANDFALL_FAKE_SOURCE`'s explicit-opt-in shape (never on unless a `.env`/test setup asks for it) is both simpler and strictly safer than either `NODE_ENV`-only or `DevServiceLoginModule`'s pattern, and is the one already living beside this exact registration call — adopted as this story's mechanism.

### Session 2026-09-11 (senior design review resolution)

- **M11 (a real consumer was missed)** — fixed: `apps/core-api/src/integrations/
  integrations-analytics.spec.ts` constructs a real `IntegrationsService` and calls
  `service.configure('landfall', 'mock', ...)` in 5 places; it now sets/restores
  `LANDFALL_MOCK_PROVIDER=1` around the suite (`beforeAll`/`afterAll`), the same pattern
  `marketplace.integration-spec.ts` already established for `LANDFALL_FAKE_SOURCE`. Re-verified:
  no other production/test file beyond the three named in R1 (plus this one) references `mock`.
- **S8 (file-tree claim)** — corrected: `apps/core-api/src/integrations/
  integrations.service.spec.ts` did not exist before this epic; it is NEW (also created by
  sibling story #332, which needed it for `checkUrlFields` coverage and itself sets
  `LANDFALL_MOCK_PROVIDER=1` since it exercises the real `mock` schema).
- **S9 (cross-story sequencing)** — since #332/#333/#334/#335 land together in one PR, `#333`'s
  User Story 2 rationale ("the mock adapter puts an org's API key on the wire to an arbitrary
  host") is restated in `specs/107-url-read-time-revalidation/spec.md` to reflect that the mock
  adapter is dev/test-only reachable after this story ships, not a production SSRF vector
  needing its own read-time guard priority.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A customer administrator never sees the mock provider as something they can connect (Priority: P1)

An organization administrator opens the integrations wizard's chat-provider list. Today, `mock` — a template/test adapter that fetches an admin-supplied `baseUrl` with the organization's own API key as a bearer token, with no address or scheme constraint — appears in that list on any real deployment, because it is unconditionally the first adapter registered. After this feature, it does not appear, and cannot be configured, on any deployment except one that has explicitly opted into it for test/development purposes.

**Why this priority**: This is the entire risk this story exists to close — not "the mock adapter is unsafe," but "the mock adapter is reachable by a real customer at all," which is a registry/visibility decision, not a validation one (stories #332/#333 already cover its `baseUrl` if it stays reachable; this story decides whether that coverage is ever exercised by a real customer in the first place).

**Independent Test**: Boot `core-api` without the new opt-in flag set (the shape of every real deployment, including AWS `dev`) and call `listProviders(slug, 'chat')`; confirm `mock` is absent. Boot it with the flag set (the shape of local Jest/Testcontainers runs) and confirm `mock` behaves exactly as it does today.

**Acceptance Scenarios**:

1. **Given** `core-api` running without `LANDFALL_MOCK_PROVIDER=1` set (every real deployment: AWS `dev`, any future AWS `prod`, and a default local `pnpm nx serve core-api` with no `.env` override), **When** an admin lists chat providers or attempts `POST mock/configure`, **Then** `mock` is absent from the list and the configure call is refused as an unknown provider — the same shape as any other unregistered id, not a new error type.
2. **Given** `core-api` running with `LANDFALL_MOCK_PROVIDER=1` set (the existing Testcontainers integration suites, updated to set it the same way `marketplace.integration-spec.ts` already does for `LANDFALL_FAKE_SOURCE`), **When** the existing `integrations.integration-spec.ts`/`integration-config-durability.integration-spec.ts` assertions against `mock` run, **Then** they pass unmodified — `mock`'s own behavior (including the address/scheme validation stories #332/#333 add) is unchanged; only its default reachability changes.
3. **Given** `libs/integrations/test/integrations.spec.ts`'s own throwaway `IntegrationRegistry` (never routed through `IntegrationsService`'s gated registration), **When** its existing assertions run, **Then** they are unaffected — this story changes nothing about the adapter class itself or about a registry a caller builds directly.

---

### User Story 2 - The adapter's value as a copyable template for new providers is preserved (Priority: P2)

`mock-adapter.ts`'s own header describes it as "a template/test IntegrationAdapter" that real provider adapters "follow this shape" of. This story removes it from the production registry's default reachability, not from the tree — an engineer building a new adapter still has the file to copy from, and the existing unit test (`libs/integrations/test/integrations.spec.ts`) still exercises the class directly.

**Why this priority**: Named explicitly in the epic's own constraint ("its value as a copyable template for new adapters is genuine and is not affected by any of these [outcomes] — that value lives in the file, not in the registry"). Lower priority than US1 because it is a preservation of existing value, not new risk reduction.

**Independent Test**: Confirm `MockIntegrationAdapter` remains exported from `@landfall/integrations`, the file and its doc comment are untouched beyond what US1 requires, and its own unit test suite still passes.

**Acceptance Scenarios**:

1. **Given** the change ships, **When** a developer opens `libs/integrations/src/mock-adapter.ts`, **Then** the file, its class, and its exports are unchanged — only `IntegrationsService`'s registration of it becomes conditional.

---

### Edge Cases

- An organization that HAD `mock` configured before this change ships (extremely unlikely given zero real usage found, but not provably impossible) sees its stored connection's row untouched — this story changes reachability going forward, not existing data; `GET :id/connections` for an org that somehow has a stored `mock` row is out of scope to specifically handle, since no such org is known to exist (see Clarifications — zero non-test consumers found).
- The flag's absence must be the SAFE default — mirroring `LANDFALL_FAKE_SOURCE`'s own posture, an unset/misspelled/empty env var must resolve to "not registered," never to "registered unless explicitly disabled."
- A future engineer adding a genuinely new test/dev-only adapter (not a real provider) has a directly copyable precedent after this ships: two examples (`fake`, now `mock`) rather than one, reinforcing the pattern rather than each staying a one-off.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST NOT register the `mock` provider in `IntegrationsService`'s production registry unless an explicit opt-in environment variable is set, mirroring `LANDFALL_FAKE_SOURCE`'s established shape (a new, similarly-named flag — e.g. `LANDFALL_MOCK_PROVIDER=1`).
- **FR-002**: The system MUST default to NOT registering `mock` when the opt-in variable is unset, empty, or any value other than the documented on-value — the safe default is "absent."
- **FR-003**: The system MUST make `listProviders` (and any other capability-listing surface) not return `mock` to an organization when it is not registered, using the same "not registered" mechanism every other absent provider already uses — no new error shape or listing exception.
- **FR-004**: The system MUST refuse `configure`/`health-check` against `mock` with the same "unknown provider" response an unregistered id already produces, when the opt-in flag is not set.
- **FR-005**: The system MUST NOT change `MockIntegrationAdapter`'s own class, exports, or file-level documentation beyond what registration-gating requires — its value as a copyable template is preserved.
- **FR-006**: The system MUST update the existing Testcontainers integration suites that exercise `mock` through the real controller (`integrations.integration-spec.ts`, `integration-config-durability.integration-spec.ts`) to set the new opt-in flag around their run, mirroring `marketplace.integration-spec.ts`'s existing set/restore pattern for `LANDFALL_FAKE_SOURCE`.
- **FR-007**: The system MUST leave `libs/integrations/test/integrations.spec.ts` unaffected, since it constructs its own registry directly and never goes through `IntegrationsService`'s gated registration.
- **FR-008**: The system MUST NOT introduce a second, independent mechanism for "test/dev-only provider" gating — reuse the `LANDFALL_FAKE_SOURCE` shape rather than `NODE_ENV` or `DevServiceLoginModule`'s `DEPLOY_ENV`-aware pattern, both of which either couple this decision to an unrelated concept or (in `DevServiceLoginModule`'s case) would leave the mock provider reachable on AWS `dev` — the one environment this decision most needs to close it in.

### Key Entities

- **`mock` provider registration**: not a new entity — a conditional applied to an existing `IntegrationRegistry.register()` call in `IntegrationsService`'s constructor, moved out of the unconditional field-initializer chain the same way `FakeSourceIntegrationAdapter`'s registration already lives in the constructor body rather than the chain.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every current consumer of the `mock` provider id is enumerated (done in Clarifications above) — three test files, zero product/demo/CTF dependents.
- **SC-002**: `listProviders` never returns `mock` to an organization on a deployment without the opt-in flag set, verified by a test.
- **SC-003**: The existing Testcontainers suites that assert on `mock` continue to pass, using the opt-in flag, with zero change to their assertions about `mock`'s own behavior.
- **SC-004**: `MockIntegrationAdapter`'s class/exports/file are unchanged beyond the registration-gating change itself.
- **SC-005**: No demo, CTF, or guided-onboarding flow regresses — verified by the same grep this spec's Clarifications already ran finding zero such dependents, re-run once more immediately before implementation as a final check.

## Assumptions

- This story does not depend on or block stories #332/#333/#334 — if `mock` stays reachable under the opt-in flag in a test/dev environment, its `baseUrl` is still subject to whatever those stories establish; this story only changes default production reachability, never the address/scheme validation itself.
- The chosen mechanism (an explicit opt-in env var, not `NODE_ENV`) is a deliberate, evidence-based choice recorded in Clarifications, not left open for the implementation to decide differently — a future engineer revisiting this should read the corrected `DevServiceLoginModule` contrast above before considering `NODE_ENV`/`DEPLOY_ENV` as an alternative.
- No `needs-human` escalation is warranted for the product-decision angle the epic's issue text raised as a possibility — the evidence conclusively resolves it (zero real usage, an existing near-identical precedent), so this is a straightforward implementation, not a design fork requiring operator input.
