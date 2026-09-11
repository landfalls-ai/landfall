# Tasks: Decide whether the mock provider belongs in the production registry

**Status: IMPLEMENTED** (2026-09-11), in the same PR as siblings #332/#333/#334. This is this
story's FIRST `tasks.md` — the design (`LANDFALL_MOCK_PROVIDER=1` opt-in, mirroring
`LANDFALL_FAKE_SOURCE`) was already unambiguous per `research.md`; the review's one finding
(M11) is folded in below.

**Input**: `specs/335-mock-adapter-registry-decision/{spec.md,plan.md,research.md,data-model.md}`

## Phase 1 — Gate the registration (US1)

- [X] T001 `apps/core-api/src/integrations/integrations.service.ts`: removed
  `.register(new MockIntegrationAdapter())` from the unconditional field-initializer `registry`
  chain; added `if (process.env.LANDFALL_MOCK_PROVIDER === '1') { this.registry.register(new
  MockIntegrationAdapter()); }` in the constructor body, alongside the existing
  `LANDFALL_FAKE_SOURCE` conditional — the identical, already-established pattern for "a
  provider that exists for test/dev purposes and must never be visible to a real customer."
  Explicit opt-in, not `NODE_ENV`/`DEPLOY_ENV` (research.md R2's reasoning: `DevServiceLoginModule`'s
  `isRealProduction` pattern solves the INVERTED problem of staying reachable on AWS `dev` — the
  one environment this decision most needs to close it in).

**Tests**: `listProviders`/`configure`/`health-check` against `mock` without the flag now behave
exactly like any other unregistered id (`unknown integration "mock"`) — covered implicitly by
every OTHER test file needing the flag explicitly (below); no new dedicated "absent by default"
test was added beyond that implicit proof, matching the story's own acceptance-scenario framing.

## Phase 2 — Update every real consumer (US1/US2, M11 fix)

- [X] T002 `apps/core-api/test/integration/integrations.integration-spec.ts`: `beforeAll`/
  `afterAll` set/restore `LANDFALL_MOCK_PROVIDER=1`, mirroring
  `marketplace.integration-spec.ts`'s existing `LANDFALL_FAKE_SOURCE` pattern exactly.
- [X] T003 `apps/core-api/test/integration/integration-config-durability.integration-spec.ts`:
  same, via this file's own pre-existing `setEnv`/`savedEnv` restore helper (already used for its
  other process-wide env repoints).
- [X] T004 **(M11 fix — a real consumer the story's own R1 enumeration missed)**
  `apps/core-api/src/integrations/integrations-analytics.spec.ts`: constructs a real
  `IntegrationsService` and calls `service.configure('landfall', 'mock', ...)` in 5 places — set/
  restore `LANDFALL_MOCK_PROVIDER=1` added; without this every one of those 5 calls would have
  started failing "unknown integration \"mock\"" the moment this story shipped, in normal
  (non-Testcontainers) CI.
- [X] T005 `apps/core-api/src/integrations/integrations.service.spec.ts` (NEW — sibling story
  #332's own file, which exercises the real `mock` schema for `checkUrlFields` coverage) also
  sets/restores the flag.
- [X] Confirmed unaffected, no change needed: `libs/integrations/test/integrations.spec.ts`
  (builds its own `IntegrationRegistry` directly, never through `IntegrationsService`'s gated
  registration) and `apps/core-api/test/integration/{voice,voice-streaming}.integration-spec.ts`
  (their `'mock'` string is an unrelated voice-engine value, not this provider id).

## Checkpoint / Success Criteria

- SC-001/R1: every real consumer of provider id `'mock'` enumerated and accounted for — the
  count grew from R1's original 3 test files + 1 production registration to include the 2 spec
  files M11 found (`integrations-analytics.spec.ts`, and sibling #332's new
  `integrations.service.spec.ts`), all now correctly opted in.
- SC-002: `listProviders` never returns `mock` on a deployment without the flag (the safe
  default — unset/misspelled/empty resolves to "not registered").
- SC-004: `MockIntegrationAdapter`'s own class/exports/file are unchanged beyond the
  registration-gating change itself (verified: `libs/integrations/src/mock-adapter.ts` untouched
  in this PR's diff).
- Cross-story note (S9): since #332/#333 land in the SAME PR, #333's User Story 2 framing ("the
  mock adapter puts an org's API key on the wire to an arbitrary host") is restated in
  `specs/107-url-read-time-revalidation/spec.md`'s 2026-09-11 Clarifications to reflect that the
  mock adapter is dev/test-only reachable after this story, not a production SSRF vector.
