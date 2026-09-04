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
`agent.finding` `resource` → `service`; the trigger's `entity` or alert name → `alert_pattern`;
an `agent.query` `source` → `vendor`; otherwise `other` / `incident-<id>`. Keys are never built
from statement words. Extraction re-runs on a later close (completion marker carries the
closing seq) and revises an existing entry matched by `sourceClaimRef` rather than duplicating
it.

## Backfill (reactor, at start, idempotent)

Entries with a `sourceClaimRef` whose claim was never admitted are downgraded with
`memory.entry.downgraded { reason: "never entered the main context", actor: "system:backfill" }`;
nothing is deleted. Entries already downgraded are skipped, so the pass can run at every reactor
start.

## Read surfaces

`GET /o/:slug/memory/entries`, `/summary`, and the connector tools `query_org_memory`,
`get_org_history`, `get_org_memory_summary` are unchanged in shape; `bySubjectType` now
carries real buckets.

## Connector pulls

`get_brief` and `read_shared_context` (hosted connector, `IncidentReader.managerBrief` /
`sharedContext`) record `governance.pulled { humanActorId: <grant's human>, agentInstanceId:
"connector:<grantId>", route: "connector", channel: "connector", throughSeq: <head served> }`,
deduped by main-context change exactly like the CLI's frame reads. `PULL_CHANNELS` and
`PULL_ROUTES` (`libs/contracts`) gain `"connector"`; the governance roster lists a member from a
pull row alone; the Context tab's roster labels the channel "Claude.ai connector".
