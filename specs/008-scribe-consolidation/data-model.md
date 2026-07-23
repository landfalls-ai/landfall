# Data Model: Scribe Consolidation (008)

No new tables. Draft is a projection; the only new event is the saved snapshot.

## PostmortemDraft (projection)
- `incidentId`, `summary: string`
- `rootCause?: { statement, confidence? }` · `consideredHypotheses: {statement,confidence?}[]`
- `timeline: { seq?, at?, kind, text, actor? }[]` (key events, chronological)
- `widgets: { widgetId, title, type, status }[]`
- `participants: { humanActorId, agentInstanceId?, edgeAgentLabel?, contributions, items[] }[]`
- `remediations: { remediationId, description?, status, approvedBy?, executor?, simulated? }[]`

## New event
| Event type | When | Payload |
|------------|------|---------|
| `scribe.postmortem.drafted` | a human saves a draft snapshot | `{ author, at, summary }` |

## Invariants
- INV-1 pure projection (same events → same draft). · INV-2 no fabrication when data absent.
- INV-3 no cross-participant leakage. · INV-4 failed remediations shown as failed.
- INV-5 read-only; saving only appends the snapshot event; no external publish.
