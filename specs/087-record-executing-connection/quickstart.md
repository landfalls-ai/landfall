# Quickstart: Record which organization connection executed an approved action

## Verifying the fix locally

1. **Unit level (fast, no infra)**:
   - `libs/remediation`: `executingEvent()`/`executedEvent()` include `connection` when provided and
     omit it entirely when not (byte-identical to today's payload in that case).
     `reduceRemediation()` carries `p.connection` onto `state.connection` without altering `status`;
     a pre-feature fixture event (no `connection` field) leaves `state.connection` unset.
   - `apps/core-api/src/remediation`: given a stubbed `ConfigStore.list()` returning one role-mode
     connection and one keys-mode connection, `RemediationService.execute()` attaches
     `{connectionId, label, accountId}` for the role-mode case and `{connectionId, label}` (no
     `accountId`) for the keys-mode case; a non-AWS-shaped action attaches no `connection` at all.
   - `libs/scribe`: `buildPostmortem()` on a fixture timeline whose `remediation.executed` event
     carries `connection` renders it in the ledger/summary text; a fixture without it renders
     unchanged from today.
   - `libs/mcp-gateway`: `buildManagerBrief()`'s containment detail sentence for an executed action
     optionally names the connection/account when known.

2. **Integration level (Testcontainers)**: extend
   `apps/core-api/test/integration/remediation.integration-spec.ts` with:
   - A role-mode AWS connection executes an approved action → the resulting `remediation.executing`
     and `remediation.executed` events both carry `connection.accountId` matching the account
     embedded in that connection's configured role ARN.
   - A keys-mode AWS connection executes an approved action → the events carry `connection.connectionId`
     and `connection.label` but no `accountId`.
   - After a successful execution, rename (or delete) the connection that executed it, then re-read
     the incident's timeline → the already-recorded event's `connection` fields are unchanged.
   - A deliberate dry-run (no real adapter for the action type) → no `connection` field appears on
     its `remediation.executed` event.
   - Replay a fixture timeline recorded before this feature (no `connection` field on any event) →
     reduces without error; `state.connection` is unset, read as unknown, never fabricated.

3. **Manual smoke test** (`pnpm nx serve core-api`, `pnpm nx serve web`): in a war room with a named
   AWS connection configured, approve and execute a supported action. Confirm the incident's
   postmortem page names the connection/account, and (if `MCP_GATEWAY_ENABLED`) the manager brief's
   containment sentence does too.

## What does NOT change (verify these stay green, unmodified)

- `libs/remediation/test/remediation.spec.ts`'s existing guard/reducer/event-builder cases.
- The existing simulation-adapter test(s) (feature 007) — no `connection` field ever appears for a
  simulated execution.
- `apps/core-api/test/integration/remediation.integration-spec.ts`'s existing approval-gate and
  execution scenarios.
- Every REST route and response field that existed before this feature.
