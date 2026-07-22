# Data Model: Remediation Execution (007)

No new tables — event-sourced on the incident timeline. Reuses the 006 actor model (humanActorId +
agentInstanceId).

## Timeline event vocabulary (pass through the forward-compatible default)
| Event type | When | Key payload |
|------------|------|-------------|
| `remediation.proposed` | war-room or promoted edge proposal | `{ remediationId, version, actionType, params, description, dryRunPreview, origin, humanActorId?, agentInstanceId? }` |
| `remediation.approved` | a HUMAN approves a specific version | `{ remediationId, version, approvedBy (human), at }` |
| `remediation.executing` | gate passed, adapter invoked | `{ remediationId, version, adapterId, executor, at }` |
| `remediation.executed` | adapter returned success | `{ remediationId, version, adapterId, simulated, output, executor, at }` |
| `remediation.failed` | adapter error / timeout / rejected | `{ remediationId, version, reason, executor, at }` |

## Projected state (pure fold in `libs/remediation`)
- **RemediationState**: `{ remediationId, version, status: 'proposed'|'approved'|'executing'|'executed'|'failed', approvedByHuman: boolean, approvedVersion?: string, executed: boolean, result?, origin, proposer }`.

## Guard
`canExecute(state, approverActorTypeIsHuman): { ok: boolean; reason?: string }` — ok ONLY if
`status==='approved'` AND `approvedByHuman` AND `approvedVersion===version` AND `!executed`. Else a
specific reason ('not-approved' | 'approver-not-human' | 'version-mismatch' | 'already-executed').

## Write adapter port
`interface WriteAdapter { readonly id: string; supports(actionType: string): boolean; execute(action, ctx): Promise<AdapterResult> }`
`AdapterResult = { ok: boolean; simulated: boolean; output?: string; error?: string }`.
Registered: `SimulationWriteAdapter` (supports all action types; always `simulated:true`; deterministic).

## Invariants
- **INV-1**: no `remediation.executing`/`executed` without a prior `remediation.approved` of the current
  version by a human.
- **INV-2**: approver actorType is human (never agent).
- **INV-3**: at most one execution per approved proposal version.
- **INV-4**: no registered adapter for the action type → rejected, nothing runs.
- **INV-5**: default adapter is dry-run/simulation; results labeled `simulated:true`; no real write.
