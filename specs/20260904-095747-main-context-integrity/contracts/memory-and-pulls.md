# Contract: Org-memory extraction, backfill, and connector pulls

## Extraction on close (reactor; no route change)

On `status.changed` → resolved-like, one memory candidate per claim that is **admitted and not
quarantined** at close:

```json
{
  "subjectType": "service | alert_pattern | vendor | other",
  "subjectKey": "<service name> | <alert name> | <vendor> | incident-<id>",
  "title": "<statement, ≤80>", "summary": "<statement>",
  "confidence": "<established confidence>",
  "sourceIncidentId": "…", "sourceClaimRef": { "incidentId": "…", "seq": <claimSeq> }
}
```

Subject derivation walks the claim's provenance to its source event: `edge.finding` /
`agent.finding` `resource` → `service`; `incident.triggered` alert entity or name →
`alert_pattern`; an `agent.query` `source` → `vendor`; otherwise `other` / `incident-<id>`.
Keys are never built from statement words.

## Backfill (reactor, once per tenant)

Entries with a `sourceClaimRef` whose claim was never admitted are downgraded with reason
"never entered the main context" through the existing downgrade write path; nothing is deleted.
Completion is recorded as audit action `org-memory.backfill.completed` (target: the
organization), which is the idempotency marker.

## Read surfaces

`GET /o/:slug/memory/entries`, `/summary`, and the connector tools `query_org_memory`,
`get_org_history`, `get_org_memory_summary` are unchanged in shape; `bySubjectType` now
carries real buckets.

## Connector pulls

`get_brief` and `read_shared_context` (hosted connector, `IncidentReader`) record
`governance.pulled { humanActorId: <grant's human>, agentInstanceId: "connector:<grantId>",
route: "connector", channel: "connector", throughSeq: <head served> }`, deduped by main-context
change exactly like the CLI's frame reads. `RosterAgent.channel` / `PullSummary.channel` gain
`"connector"`; the Context tab's roster labels it "Claude.ai connector".
