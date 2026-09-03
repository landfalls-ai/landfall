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

Latest state per widget id (the status and remediation widgets are re-upserted many times):

| Field | Derivation |
|---|---|
| `building` | widget ids whose latest `agent.widget.*` event is `requested` |
| `added` | widget ids whose latest event is `executed` (rendered or no-data) |
| `failed` | widget ids whose latest event is `failed` |
| `newest` | the widget id whose **first** `executed` seq is the largest (a refreshed widget does not become newest again) |

On the `all` sub-tab it folds `agent.widget.*` and `edge.widget`; on a member's sub-tab only that
member's `edge.widget` events. Rendered only when `building + added + failed > 0`.

## 4. Post-incident remediation ledger (`libs/scribe`)

`RemediationLedgerEntry.status` gains `'applied-externally'` with `appliedBy` (display name, raw id
kept beside it, the T186 pattern), folded from a `remediation.applied-externally` event that names
a `remediationId` (a new case; the reducer has none today). New incidents show `suggested` (the
display label for `proposed`) or `applied externally`; historical `approved | executed | failed`
keep their labels. Ledger rows are keyed by `remediationId`, so only `remediation.proposed`
suggestions appear there; an `edge.action.proposed` suggestion marked applied externally shows on
the record's timeline and participant list (where edge proposals already live), not as a ledger
row. User story 1, scenario 3 is scoped accordingly.

## 5. Connector views (read-only connector, `libs/mcp-gateway/src/types.ts`)

`ProposedFixView.status` (:407-413) and `PendingDecisionView.state` (:431-442):
`'awaiting-approval'` → `'suggested'`; `actionableIn`: `'war-room'` → `'outside-landfall'`. The
brief's `approvedCount` / `executedCount` become `appliedExternallyCount`. Field names otherwise
unchanged.

## 6. Analytics (server registry, `libs/product-analytics`)

`agent_action.approved` (props `track`, `dry_run`) is replaced by `remediation.applied_externally`
(props `track?`, `origin`), same funnel position.
