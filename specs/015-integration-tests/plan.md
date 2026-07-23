# Plan: Integration Tests (015)
Extend `apps/core-api/test/integration/` (bootstrap.ts + flows.ts harness) with booted-Nest specs for the
005–014 features; fix stale imports; add auto-start wiring + its test. Constitution Check: PASS (tests +
a bug fix; no runtime behavior change except the additive auto-start subscription, which stays
propose-only). Gate: these run under `core-api:test:integration` (Docker), separate from the unit merge
gate; the specs must still typecheck. Structure: one `*.integration-spec.ts` per flow, reusing startStack.
