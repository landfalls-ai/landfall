# Contract: `POST /triggers/opsgenie`

Public endpoint (no session). Authenticated by a per-organization shared secret presented in a
custom header, hashed and matched against `Organization.opsgenieWebhookSecretHash`.

## Request

```
POST /triggers/opsgenie
X-Landfall-Opsgenie-Secret: <organization's shared secret>
Content-Type: application/json

<Opsgenie action webhook payload — shape defined by Opsgenie, not by Landfall>
```

Minimum fields this contract relies on (from Opsgenie's own action-webhook payload):

```jsonc
{
  "action": "Create",              // "Create" | "Acknowledge" | "Close" | (other Opsgenie actions, accepted no-op)
  "alert": {
    "alertId": "abc-123",          // stable Opsgenie-side id — the OpsgenieAlertLink key
    "message": "High latency on checkout-service",
    "priority": "P1",
    "tags": ["service:checkout-service"],
    "source": "Datadog"
  }
}
```

## Responses

| Condition | Status | Body |
|---|---|---|
| Missing/wrong/unmatched secret | `401` | `{ "error": "unauthorized" }` — byte-identical for every rejection cause (FR-003) |
| Authenticated, `action: "Create"`, no existing link for this alert | `202` | `{ "outcome": "opened", "incidentId": "<uuid>" }` |
| Authenticated, `action: "Create"`, existing OPEN link | `202` | `{ "outcome": "attached", "incidentId": "<uuid>" }` |
| Authenticated, `action: "Acknowledge"`/`"Close"`, existing link | `202` | `{ "outcome": "recorded", "incidentId": "<uuid>" }` |
| Authenticated, `action: "Acknowledge"`/`"Close"`, no link | `202` | `{ "outcome": "ignored" }` (FR-007 — accepted, nothing to attach to) |
| Authenticated, unrecognized `action` value | `202` | `{ "outcome": "ignored" }` (edge case: Opsgenie sends more action types than this story handles) |
| Authenticated, malformed body (unparseable JSON, missing `alert.alertId`) | `202` | `{ "outcome": "ignored" }` — **not** a 4xx: an authenticated-but-odd payload must never provoke Opsgenie's own webhook retry storm (mirrors feature 040's SNS posture) |
| Landfall-side failure (DB unavailable, etc.) | `503` | `{ "error": "unavailable" }` |

Every `202` response intentionally carries no information that isn't already knowable to an
authenticated caller for that organization — `incidentId` is safe to return here because the
caller already proved it holds that organization's own webhook secret.

## Non-goals of this contract

- No response field ever reveals *why* a request with a bad/missing secret was rejected (FR-003).
- This endpoint does not expose a way to read incident state back — it is write-only ingest,
  matching every other automated trigger path (`POST /triggers`, `POST /triggers/aws-sns`).
- Region (`us`/`eu`) is not a request parameter — Opsgenie's outbound payload shape does not vary
  by region (research.md Decision 5), so nothing here needs to select one.
