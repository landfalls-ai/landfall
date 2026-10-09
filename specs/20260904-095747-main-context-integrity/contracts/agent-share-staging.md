# Contract: Agent shares are staged claims

## `POST /o/:slug/incidents/:incidentId/edge/contributions` (existing; behaviour extended)

Unchanged request. Guards unchanged (edge grant). Response unchanged: `202 { ok, type, seq }`
where `seq` is the edge event's seq (the CLI's retry contract).

Side effects (new): for `kind: 'finding'` without `contributionKind: 'note'`, and for
`kind: 'hypothesis'`, the edge event's payload carries `gated: true`, and the server then
appends a `claim.staged` event (skipped, with the contribution still recorded, when the
incident is closed):

```json
{
  "claimClass": "observation | causal",
  "statement": "<sanitized text | statement>",
  "provenance": [{ "sourceType": "finding | hypothesis", "sourceSeq": <edge seq>, "quote": "<statement>" }],
  "confidence": <agent's stated confidence, if a finite number>,
  "actor": { "humanActorId": "…", "agentInstanceId": "…", "displayName": "…", "kind": "agent" }
}
```

- Dedupe: if a claim by the same author key with an identical sanitized statement is still
  `staged`, no second `claim.staged` is appended; the edge event is still appended.
- Gate off / report-only: `AdmissionService.reconcile` materializes the entry as for a human
  proposal (`gate-off` / `gate-shadow` entry reason).
- A `note` (`contributionKind: 'note'`) stages nothing.

## Agent reads (frame, delta, search, events with an agent grant)

`admittedOnly` (reached through `agentVisible`) now also gates rows carrying `gated: true`: such
an `edge.finding` / `edge.hypothesis` is delivered to an agent viewer only when a claim whose
`provenance[].sourceSeq` is that row's seq is admitted, or when the viewer is bound to the row's
author. This holds whether or not a claim has been staged yet. Once the claim is admitted the row
is delivered exactly as before (no framing, no endorsement). The same rule applies to the
realtime push (`edge.finding` / `edge.hypothesis` join the filterable types) and to the hosted
connector's `read_shared_context`, which now filters through `agentVisible` with an agent viewer.

Voting: positions on an agent-staged claim by the author's owning human are excluded from the
bar, like the author's own.

## Governance view

The staged item appears in `items[]` with `kind: 'finding'`, `proposer.kind: 'agent'`,
`proposer.displayName` = the human's display name, `proposer.agentLabel` = the edge agent label,
`statedConfidence` = the agent's confidence, and the class's bar. No new field.

## Web feed (members)

The edge message stays visible to members and carries a "waiting for the room" badge while its
claim is staged (derived client-side from `GET …/claims` `staged[]` by provenance `sourceSeq`).
