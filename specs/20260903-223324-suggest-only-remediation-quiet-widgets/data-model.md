# Data Model: Suggest-Only Remediation and a Quiet Widget Indicator

No database schema change. Everything here is event-sourced on the incident timeline (Principle IV)
and projected on read.

## 1. Remediation suggestion

One of two timeline event shapes, unchanged on the wire:

- `remediation.proposed` (canonical, versioned). Payload: `remediationId`, `version`, `actionType`,
  `description`, `dryRunPreview` (kept as the "what it would touch" text; no longer labelled
  dry-run in the UI), `origin` (`war-room | edge | workflow`), optional dual-track fields (`track`,
  `kind`, `temporary`, `blastRadius`, `undo`, `followUpMitigationId`, `rootCause`,
  `rootCauseConfidence`, `rootCauseUndetermined`, `stableFix`, `provenance`,
  `insufficientEvidence`), `humanActorId` or `agentInstanceId`.
- `edge.action.proposed` (an edge companion's suggestion). Payload: `description`, `humanActorId`,
  `agentInstanceId`. Has no `remediationId` and no track.

Producers after this feature: `RemediationService.propose` (REST), `proposeAsSystem` (workflow
action steps), `refreshRemediation` (the agent's two track proposals), the edge bridge. No
producer is removed.

### State (reducer `reduceRemediation`, `libs/remediation/src/state-machine.ts`)

```
proposed ──(remediation.applied-externally naming this remediationId)──▶ applied-externally
proposed ──(new remediation.proposed, same id, new version)────────────▶ proposed (superseded lane history)
```

Historical transitions still folded for old timelines, never produced again:
`proposed → approved → executing → executed | failed`.

`RemediationStatus` = `'proposed' | 'applied-externally' | 'approved' | 'executing' | 'executed' | 'failed'`
(the last four are read-only history).

Validation: a suggestion with `insufficientEvidence: true` or `dryRunPreview === '(no action)'`
is informational; it never offers the applied-externally control.

## 2. Applied-externally record

`remediation.applied-externally`, human-only (`HUMAN_ONLY_EVENT_TYPES`), appended through the
generic incident append route. Payload: `sourceSeq` (seq of the suggestion event), optional
`remediationId` (set for track suggestions so the reducer agrees with the seq-keyed map), optional
`note`, and the server-stamped `displayName`.

Rules (unchanged from feature 20260817-095429): at most one effective record per `sourceSeq`,
first actor wins, repeats are accepted and ignored by every projection; refused on a closed room by
the existing append guard.

## 3. Widget-build indicator (derived, never stored)

Computed by the chat from the same event list it renders:

| Field | Derivation |
|---|---|
| `building` | widget ids with `agent.widget.requested` and no `executed`/`failed` yet |
| `added` | widget ids whose latest state is `executed` (rendered or no-data) |
| `failed` | widget ids whose latest state is `failed` |
| `newest` | widget id of the last `agent.widget.executed` in seq order |

On the `all` sub-tab it folds `agent.widget.*` and `edge.widget`; on a member's sub-tab only that
member's `edge.widget` events. Rendered only when `building + added + failed > 0`.

## 4. Post-incident remediation ledger (`libs/scribe`)

`RemediationLedgerEntry.status` gains `'applied-externally'` with `appliedBy` (display name, raw id
kept beside it, the T186 pattern). New incidents show `suggested` (the display label for
`proposed`) or `applied externally`; historical `approved | executed | failed` keep their labels.

## 5. Pending-decision view (read-only connector, `libs/mcp-gateway/src/types.ts`)

`PendingDecisionView.state`: `'awaiting-approval'` → `'suggested'`; `actionableIn`: `'war-room'`
→ `'outside-landfall'`. Field names unchanged.
