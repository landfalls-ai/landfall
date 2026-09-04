# Contract: Agent shares are staged claims

## `POST /o/:slug/incidents/:incidentId/edge/contributions` (existing; behaviour extended)

Unchanged request. Guards unchanged (edge grant). Response unchanged: `202 { ok, type, seq }`
where `seq` is the edge event's seq (the CLI's retry contract).

Side effect (new): for `kind: 'finding'` without `contributionKind: 'note'`, and for
`kind: 'hypothesis'`, the server appends a `claim.staged` event after the edge event:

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

`admittedOnly` now also gates the SOURCE rows of staged claims: an `edge.finding` /
`edge.hypothesis` whose seq appears as `provenance[].sourceSeq` of a claim that is not admitted
is dropped for every agent viewer except one bound to the claim's author. Once the claim is
admitted the row is delivered exactly as before (no framing, no endorsement).

## Governance view

The staged item appears in `items[]` with `kind: 'finding'`, `proposer.kind: 'agent'`,
`proposer.viaAgent` = the human's display name, `proposer.agentLabel` = the edge agent label,
`statedConfidence` = the agent's confidence, and the class's bar. No new field.

## Web feed (members)

The edge message stays visible to members and carries a "waiting for the room" badge while its
claim is staged (derived client-side from `GET …/claims` `staged[]` by provenance `sourceSeq`).
