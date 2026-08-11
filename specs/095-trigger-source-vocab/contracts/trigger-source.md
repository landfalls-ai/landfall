# Contract: TriggerSource (reconciled)

This is not a new HTTP/API contract — this feature adds no route and changes no request/response
shape (FR-011). It is the internal **type contract** this feature makes authoritative, superseding
the two disagreeing declarations that existed before it.

## Canonical declaration

**Location**: `libs/contracts/src/trigger-events.ts` — the `TriggerSourceSchema` zod enum and its
inferred `TriggerSource` type. This is the ONLY declaration site after this feature (FR-001/FR-002).

**Members** (the union of both pre-existing declarations — research.md):

| Value | Introduced by | Meaning |
|---|---|---|
| `datadog` | feature 002 | Datadog monitor/webhook alert |
| `cloudwatch` | feature 002 | AWS CloudWatch alarm |
| `manual` | feature 002 | A human manually opened the incident |
| `edge-investigation` | story #192 | A person's coding agent flagged production activity (weaker, provisional signal) |
| `pagerduty` | story #206 | A PagerDuty incident/page |
| `opsgenie` | story #207 | An Opsgenie alert action |
| `coralogix` | feature 011 | A Coralogix alert |
| `grafana` | feature 011 | A Grafana unified-alerting alert |

Any string not in this list is rejected — the vocabulary stays closed (FR-005); this feature does
not add a source not already produced by an existing normalizer or ingest path.

## Consumers bound by this contract

1. **`IncidentTriggeredPayloadSchema.source`** (`libs/contracts/src/trigger-events.ts`) — validates
   every persisted `incident.triggered` timeline event. Every value above MUST validate; every
   value that validated before this feature MUST continue to (FR-007).
2. **`CanonicalTrigger.source`** (`libs/triggers/src/types.ts`) — the output shape of
   `normalizeTrigger()`. After this feature, its type is the same `TriggerSource` as (1), imported
   rather than redeclared (FR-003).
3. **`normalizeTrigger()`'s dispatch guard** (`libs/triggers/src/normalize.ts`) — rejects any
   `source` string argument not in the shared vocabulary, unchanged behavior, shared list (FR-005).
4. **`apps/core-api/src/triggers/triggers.types.ts`** — already imports `TriggerSource` from
   `@landfall/contracts`; unaffected by this feature (was already pointed at the correct side).

## Compatibility guarantee (this is the regression contract, SC-003)

- Every `source` value already present in a persisted `incident.triggered` payload today
  (`datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`) MUST continue
  to validate identically after this feature ships.
- `ingest` (`'token' | 'session' | 'sns' | 'pagerduty' | 'opsgenie'`) is a separate field and is
  NOT touched by this feature (research.md Decision 2).
- No HTTP route, guard, or response shape changes as a result of this feature.
