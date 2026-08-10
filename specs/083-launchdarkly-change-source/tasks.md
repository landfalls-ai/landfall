# Tasks: LaunchDarkly Flag Changes as a Change Source

**Input**: Design documents from `/specs/083-launchdarkly-change-source/` (spec.md, plan.md, research.md, data-model.md, contracts/launchdarkly-adapter.md, quickstart.md)
**GitHub issue**: landfalls-ai/landfall#288 (epic #284)
**Depends on**: story #285 / `specs/077-change-source-capability/` for the `change` capability + `ChangeSourceRead` port — T003 below is the explicit integration point; everything else (the adapter itself, `verify()`, the structural read-only guarantee) is independently buildable and testable today.

**Tests**: Included — Constitution Principle VII and this codebase's existing adapter tests (e.g. `coralogix-adapter.spec.ts`) make this the norm for every adapter.

**Organization**: Tasks are grouped by user story (US1–US4, priorities P1/P1/P1/P2 per spec.md).

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [ ] T001 Create `libs/integrations/src/launchdarkly-adapter.ts` skeleton: `export class LaunchDarklyIntegrationAdapter implements IntegrationAdapter` with `id: 'launchdarkly'`, `name: 'LaunchDarkly'`, `capabilities: ['change'] as const`, `docsPath: 'integrations/launchdarkly'`, and `configSchema.fields` for `apiKey` (secret, required), `projectKey` (text, required), `environmentKey` (text, required) — mirror `libs/integrations/src/coralogix-adapter.ts`'s structure exactly (data-model.md has the full field table).

**Checkpoint**: Adapter class exists with the right shape; `verify()` and the read method are still stubs.

---

## Phase 2: User Story 3 — Read-only, structurally (Priority: P1)

**Goal**: The read-only guarantee exists from the start, so every other task is built inside a boundary that's already enforced, not retrofitted.

**Independent Test**: A structural check confirms no LaunchDarkly endpoint under `/api/v2/flags/*` (or any other mutating path) is ever constructed anywhere in the adapter.

- [ ] T002 [US3] Add a structural test (e.g. in `libs/integrations/src/launchdarkly-adapter.spec.ts`, a source-text or AST-based check à la feature 056's "no Prisma client reachable" pattern) asserting no string literal or constructed URL in `launchdarkly-adapter.ts` targets a flag-mutating LaunchDarkly endpoint. This test should pass trivially before implementation and continue to pass after — a regression guard, not a TDD-red step.

**Checkpoint**: The read-only boundary is enforced by CI before any real HTTP logic is written.

---

## Phase 3: User Story 1 — See flag flips correlated like deploys (Priority: P1) 🎯 MVP

**Goal**: The adapter's audit-log read works end to end for the happy path and appears in capability listings once configured.

**Independent Test**: Configure a connection, flip a flag in the configured environment, query for that window, confirm the flip appears with flag key/timestamp/actor preserved.

- [ ] T003 [P] [US1] Unit tests in `launchdarkly-adapter.spec.ts` for the audit-log read method (name/signature per #285's `ChangeSourceRead` port once merged — stub against the documented interface in `specs/077-change-source-capability/data-model.md` with a `// TODO(#285)` marker if not yet merged, per plan.md's dependency note): given a mocked LaunchDarkly audit-log response, returns entries with flag key/timestamp/environment/actor preserved verbatim (byte-exact, no reshaping — contracts/launchdarkly-adapter.md step 4); given no matching entries, returns an empty result distinguishable from a degraded read; asserts the adapter exposes a static `changeType: 'config'` declaration (FR-004).
- [ ] T004 [US1] Implement the read method in `launchdarkly-adapter.ts`: call LaunchDarkly's Audit Log API (`GET /api/v2/auditlog`) scoped to `projectKey` and the requested time window, via `ctx.fetchImpl ?? globalThis.fetch` (same injection convention as every other adapter). Return raw entries in a `RawResult` envelope with no field renaming/reshaping (FR-005). Also add a static `readonly changeType = 'config' as const` (or equivalent per #285's port contract) on the adapter — a fixed, adapter-level declaration, not computed per entry (FR-004; closes a coverage gap found during this spec's own `/speckit-analyze` pass — FR-004 was written as a system-level requirement with no task explicitly assigning it). Run T003's tests and confirm they pass.
- [ ] T005 [US1] Register `LaunchDarklyIntegrationAdapter` in `libs/integrations/src/registry.ts` alongside the other 10 providers — no conditional/special-cased registration path (research.md R4). Confirm (via existing registry tests, extended if needed) that `listProviders(slug, 'change')` surfaces LaunchDarkly once configured and omits it when not (FR-002/FR-011, User Story 1 Scenario 3).

**Checkpoint**: A configured LaunchDarkly connection's flag changes are readable and the adapter is discoverable via the standard capability-listing mechanism.

---

## Phase 4: User Story 2 — Environment scoping is explicit, never inferred (Priority: P1)

**Goal**: A flag change from the wrong environment is excluded; an undeterminable environment is marked unknown, never assumed production.

**Independent Test**: Submit synthetic audit-log entries for a non-configured environment and for a missing/unrecognized environment field; confirm the first is excluded and the second is marked unknown, never silently included as production.

- [ ] T006 [P] [US2] Extend `launchdarkly-adapter.spec.ts`: a mocked audit-log response containing entries from multiple environments — assert only entries matching the connection's `environmentKey` are returned as in-scope, and an entry with a missing/unrecognized environment field is returned marked as unknown (not excluded, not assumed to match) per FR-007.
- [ ] T007 [US2] Implement the environment-matching/unknown-marking logic in the read method from T004 (contracts/launchdarkly-adapter.md step 2–3). Run T006's tests and confirm they pass.

**Checkpoint**: Environment scoping is exact and legible — no false cross-environment correlation, no silent unknown-defaults-to-production.

---

## Phase 5: User Story 4 — Credentials and failure modes follow the existing pattern (Priority: P2)

**Goal**: `verify()` works narrowly and correctly; connection resolution needs zero LaunchDarkly-specific wiring beyond the config schema itself.

**Independent Test**: `verify()` succeeds for a read-only-scoped key and fails uniformly for a bad key; zero/one/two-connection resolution behaves exactly like every other provider with no special-casing.

- [ ] T008 [P] Unit tests for `verify()` in `launchdarkly-adapter.spec.ts` (mirroring `coralogix-adapter.spec.ts`'s test structure): missing field → `failed` with a field-specific detail; 401/403 → `failed` with a rejected-key detail; network error → `failed`; 2xx on the minimal audit-log read → `connected`. Assert the exact endpoint called is the minimal audit-log read (research.md R3), not a broader account/project-listing endpoint.
- [ ] T009 Implement `verify()` in `launchdarkly-adapter.ts` per contracts/launchdarkly-adapter.md's numbered behavior. Run T008's tests and confirm they pass.
- [ ] T010 Confirm (via existing 046 credential-resolver tests, extended if a gap is found — but no LaunchDarkly-specific resolver code should be needed) that zero-configured/single-configured/two-unnamed-configured LaunchDarkly connections produce the existing `not-configured`/resolved/`ambiguous` outcomes with no adapter-specific branching in the resolver itself.

**Checkpoint**: Feature is safe and consistent to operate — same credential lifecycle and failure semantics as every other provider.

---

## Phase 6: Docs (constitution v1.1.0)

- [ ] T011 Write `apps/docs/src/pages/integrations/launchdarkly.tsx` (setup guide: generate a read-scoped API token, find your project/environment keys, connect, verify), register it in `apps/docs/src/nav.ts`, and add its card to `apps/docs/src/pages/DocsIndex.tsx`, following the existing AWS/Coralogix guide pattern.

**Checkpoint**: A customer can discover and self-serve this integration without reading source code.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **US3 read-only guard (Phase 2)**: Depends on Setup — deliberately built first so every later phase's real HTTP logic lands inside an already-enforced boundary.
- **US1 (Phase 3)**: Depends on Phase 2 (T001–T002). This is the MVP.
- **US2 (Phase 4)**: Depends on US1 (T004's read method exists to extend).
- **US4 (Phase 5)**: Depends on Setup (T001) — `verify()` is independent of the read method and could be built in parallel with Phase 3/4 by a second contributor.
- **Docs (Phase 6)**: Depends on US1 (there must be something real to document) — benefits from US2/US4 being done but doesn't strictly require them.

### Parallel Opportunities

- T008 (verify tests) can proceed in parallel with T003/T004 (read-method work) since they touch independent methods on the same class — coordinate on the shared spec file, not on logic.
- T011 (docs) can start as soon as US1 is functionally complete, in parallel with US2/US4 finishing.

---

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (read-only guard) → Phase 3 (US1).
2. **STOP and VALIDATE**: a configured LaunchDarkly connection's flag changes are readable and correctly classified — this alone delivers the story's stated goal once #285's port exists to route through.

### Incremental Delivery

1. Setup + read-only guard → US1 (MVP) → US2 (correctness-critical environment scoping — do not ship without this) → US4 (operational consistency) → Docs (self-serve).
