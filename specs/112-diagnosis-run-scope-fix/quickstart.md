# Quickstart: Verifying the Fix

## 1. Zombie-run cancellation (R1/R2)

1. Temporarily lower `diagnosisRunTimeoutMs` (or use the existing test hook, if
   `run-deadline.spec.ts`/`diagnosis.service.spec.ts` already exercises this) so a run reliably
   exceeds its budget quickly in a test.
2. Start a diagnosis run against a scenario the fixture model cannot conclude on (the existing
   eval/fixture harness already has this shape — see `libs/diagnosis-agent/eval.mjs`).
3. Assert: within 15 seconds of the `agent.run.gaveup` event landing, no further `agent.query` (or
   any other agent-authored) event lands on the incident's timeline — a durable, timeline-based
   assertion, not a process-internal one, so it proves the fix the same way the live incident
   symptom was observed (reading the timeline), not just that a promise settled.
4. Start a second run on an incident whose first run is still active (no terminal event yet) and
   assert one well-defined outcome (per the final task-level decision: a refusal, or a clean
   supersession) — never two runs both appending events.

## 2. Real CloudWatch scope (R3)

1. Unit level (fast, no infra): `deriveLiveResources(['cloudwatch'], CANONICAL)` now equals
   `[...CANONICAL, 'cloudwatch/query']` (updating the existing `opening-context.spec.ts` case that
   currently asserts the old, narrower value).
2. Regression: `dashboard-live-demo.integration-spec.ts` and `libs/diagnosis-agent/eval.mjs`'s
   recorded CloudFront-5xx scenario both still pass unmodified — proves the demo/eval path is
   byte-for-byte unaffected (SC-004).
3. Live-shaped check (mirrors the original incident): for a non-demo organization with CloudWatch
   connected, a diagnosis run whose opening narrative names a real log group that is **not** one of
   the six canonical keys is no longer refused by `guards.mjs`'s `inScope()` purely for not
   matching the fixed demo list (SC-003) — a request with `resource: 'cloudwatch/query'`,
   `operation: 'filterLogEvents'`, `params: { logGroupName: '<the real group>' }` reaches
   `live-data.ts`'s already-dynamic generic route.

## Re-checking against the motivating incident

The original incident (`019fffb7-4c34-…`) is already resolved operationally (the zombie run was
stopped by restarting `core-api` on dev). This feature does not need to be re-run against that
specific incident to be considered fixed — SC-001 through SC-006 in spec.md are the acceptance
bar, verified via the regression/unit/integration coverage above.
