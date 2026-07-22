# Contract: Remediation Execution (007)

Base: `@Controller('o/:slug/incidents/:incidentId/remediation')` under `SessionAuthGuard + PoliciesGuard`
`@RequirePermission('member', ...)`. The approver/proposer/executor human is ALWAYS `req.user.sub`.

## Propose
```
POST /remediation/proposals
body: { actionType, params?, description, dryRunPreview, origin?: 'war-room'|'edge', agentInstanceId? }
→ 201 { remediationId, version, status: 'proposed' }
```
Version = stable hash of {actionType, params, description}. An edge proposal (006 edge.action.proposed)
may be promoted here with origin 'edge' + the member's agentInstanceId.

## Approve (HUMAN only)
```
POST /remediation/proposals/:remediationId/approve
body: { version }
→ 202 { status: 'approved' }
```
Records `remediation.approved` with approver = the human session subject. Rejected if the version does
not match the current proposal (FR-006). Agents cannot call this (no agent session).

## Execute (gated)
```
POST /remediation/proposals/:remediationId/execute
→ 202 { status: 'executed'|'failed', simulated, output?|reason? }
```
Server re-derives state from the timeline and applies the guard: requires a human approval of the
current version, not already executed, and a registered adapter for the actionType. On pass it invokes
the adapter (dry-run/simulation only in this feature) and appends executing→executed|failed. Otherwise
appends nothing and returns the guard reason (INV-1..4).

## Read
```
GET /remediation/proposals → { items: RemediationState[] }   # projected from the timeline
```

## Invariants (verified by the lib spec)
INV-1 no execute without human approval of current version · INV-2 human-only approval · INV-3
at-most-once · INV-4 no-adapter rejected · INV-5 dry-run/simulation default (no real write).
