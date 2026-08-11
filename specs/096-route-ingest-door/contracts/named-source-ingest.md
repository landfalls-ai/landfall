# Contract: `POST /triggers/:source`

**Authoritative** for this feature's new route, in the sense feature 040's `sns-ingest.md`
establishes for its own endpoint — the tests in the implementing PR assert against this document.

Traces to: FR-001, FR-002, FR-004, FR-005, FR-006, FR-007, FR-009.

## 1. Route

```
POST /triggers/:source
Authorization: Bearer <ingest-token>
Content-Type: application/json
```

`:source` MUST be one of `datadog`, `coralogix`, `grafana` (the set `libs/triggers`'s
`normalizeTrigger` handles, per spec Assumptions — `pagerduty`/`opsgenie` keep their own
dedicated routes). Any other value is a rejection (§3).

**Auth**: identical to `POST /triggers` — `IngestTokenGuard`, unchanged. The tenant is resolved
from the bearer token; `:source` never carries tenant information.

**Coexists with `POST /triggers`** (no `:source` segment) — that route's behavior, including its
own 422 message for an unrecognized body, is completely unchanged by this feature (FR-003).

## 2. Success

| Status | Body | Condition |
|---|---|---|
| 201 | `TriggerResult` (existing shape — incident id, entity, proposed severity, workspace URL) | Body matches `:source`'s expected shape; exactly one incident created |

Every success creates exactly one incident via the same `TriggersService.ingest()` core every
other trigger path uses — same two seed timeline events (`incident.triggered`,
`severity.proposed`), same audit entry shape.

## 3. Rejection (uniform — FR-005, FR-006)

| Condition | Status | Body |
|---|---|---|
| `:source` not one of `datadog`/`coralogix`/`grafana` | (same as below) | (same as below) |
| Body does not parse as valid JSON | (same as below) | (same as below) |
| Body parses but does not match `:source`'s expected shape | (same as below) | (same as below) |

All three conditions above MUST produce a **byte-identical** status and body — no field, message,
or status code differs based on which check failed. The exact status/body is an implementation
choice for tasks.md (a natural default is 422 with a fixed, reason-free JSON body, consistent
with the existing ingest surface's status-code family), but whatever is chosen, it is chosen ONCE
and used for all three cases.

**No incident, no partial timeline entry, is ever created on any rejection** — verified by
checking the database state after a rejected request, not only the HTTP response.

Every rejection is recorded via the existing `WebhookRejectionAudit` service (aggregated per
`(sourceIp, reason)`, feature 054's existing posture) — the *reason* is in the audit log, never in
the response body.

## 4. Rate limiting (FR-007)

Both `POST /triggers` and `POST /triggers/:source` are guarded by a new
`TriggerIngestThrottlerGuard` (extends `@nestjs/throttler`'s `ThrottlerGuard`), keyed per-tenant
(the token-resolved `org.id`). A tenant exceeding the configured limit receives the throttler's
standard 429; a different tenant's concurrent requests are unaffected.

## 5. Compatibility guarantee (SC-002 — this is the regression contract)

- `POST /triggers` (no `:source`) behaves identically before and after this feature: same
  sniffing logic, same 422 message on an unrecognized body, same success shape, same `source`
  value in `incident.triggered`.
- `POST /o/:slug/triggers/:source/normalize` (the existing preview endpoint) is unchanged in
  behavior and continues to create nothing — it remains a read-only preview.
- Naming `datadog` explicitly through the new route MUST produce identical entity/severity
  resolution to the same payload sent unnamed through `POST /triggers` (research.md Decision 2 —
  resolved by whichever of the two options tasks.md selects).
