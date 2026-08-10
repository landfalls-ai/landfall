# Quickstart: Explicit no-connection outcome for remediation execution

## Verifying the fix locally

1. **Unit level (fast, no infra)**:
   - `libs/remediation`: `connectionRefusedEvent()` produces the expected `remediation.failed`
     payload shape; `reduceRemediation()` projects `status: 'no-connection'` when
     `connectionReason` is present and `status: 'failed'` when it is absent (including replay of a
     fixture event recorded before this feature — no `connectionReason` field at all).
   - `apps/core-api/src/remediation`: `RemediationService.execute()`, with a stubbed `ConfigStore`,
     for each of: zero AWS connections, two unnamed AWS connections, a named-but-nonexistent
     connection, an AWS-shaped action with exactly one usable connection (falls through to normal
     adapter selection, unaffected), and an action type no real adapter supports for a
     no-connection organization (still reaches `SimulationWriteAdapter`, reports a deliberate
     dry-run).
   - `libs/dual-track`: existing tests continue to pass unmodified (no code change there — verify
     `TrackProposal.status` includes the new value with zero edits, per research.md R5).
   - `libs/scribe`: `buildPostmortem()` on a fixture timeline containing a no-connection event
     tallies it separately from `failed` in `buildSummary()`.
   - `libs/mcp-gateway`: `buildManagerBrief()` given `remediation.noConnectionCount > 0` and
     `executedCount === 0 && approvedCount === 0 && proposedCount === 0` reports containment
     distinctly from the `state: 'unknown'` fallback.
   - `apps/web`: `deriveRemediationStatus()` on a fixture event list containing a
     `remediation.failed` event with `connectionReason` set returns `stage: 'no-connection'`.

2. **Integration level (Testcontainers)**: extend
   `apps/core-api/test/integration/remediation.integration-spec.ts` with:
   - An organization with no AWS connection approves and executes a supported AWS-shaped action →
     `status: 'no-connection'`, `connectionReason: 'not-configured'`, zero AWS requests made (assert
     against the LocalStack/mock request log, not just the response).
   - An organization with two unnamed AWS connections → `connectionReason: 'ambiguous'`.
   - A proposal naming a connection id that does not exist → `connectionReason: 'unknown-connection'`.
   - The existing "deliberate dry-run" scenario(s) pass **unmodified** (SC-003) — do not edit their
     assertions, only add new ones alongside.
   - An organization WITH a working AWS connection whose action type has no real adapter still
     reports a deliberate simulated dry-run (Edge Case: the two "falls through to simulation"
     causes stay distinct and both reachable).
   - (If story #290 has landed on this branch by the time this runs) an organization with a working
     AWS connection and a real adapter failure still reports plain `status: 'failed'`, distinct from
     `'no-connection'`.

3. **Manual smoke test** (`pnpm nx serve core-api`, `pnpm nx serve web`): in a war room with no AWS
   connection configured for the organization, propose and approve an AWS-shaped remediation action
   (e.g. an ECS action type). Confirm the chat feed shows a distinct "couldn't run — no cloud
   connection" note (not "executed", not the generic "execution failed" note), and that the
   incident's postmortem page and (if `MCP_GATEWAY_ENABLED`) the manager brief both reflect it.

## What does NOT change (verify these stay green, unmodified)

- `libs/remediation/test/remediation.spec.ts`'s existing guard/reducer/event-builder cases.
- The existing simulation-adapter test(s) (feature 007).
- `apps/core-api/test/integration/remediation.integration-spec.ts`'s existing approval-gate and
  dry-run scenarios.
- `libs/dual-track`'s existing tests (no code change in that library at all).
