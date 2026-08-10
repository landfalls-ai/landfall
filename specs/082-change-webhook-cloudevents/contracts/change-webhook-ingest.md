# Contract: Change Webhook Ingest Endpoint

## `POST /triggers/changes/ingest`

Public, feature-flagged (`CHANGE_WEBHOOK_ENABLED`). **Does not exist** as a route when the flag is unset (FR-012) — a request to this path then returns whatever the application's generic unmapped-route response is, not a feature-specific body.

**No organization slug appears in the URL** — this mirrors the existing `POST /triggers` ingest route (`apps/core-api/src/triggers/triggers.controller.ts:34`) exactly: the tenant is resolved *from the presented token itself* (research.md R2), never from a path segment, which removes org-slug enumeration as a concern for this endpoint by construction rather than by a byte-identical-response discipline alone.

### Authentication

A per-tenant, hashed shared-secret token — a **new**, independent column on `Organization` (`changeWebhookIngestTokenHash`), structurally identical to feature 002's `triggerIngestTokenHash` but with its own value and its own revocation lifecycle (research.md R2). Presented as:

```
Authorization: Bearer <token>
```

There is no alternative auth mode — no query-string token (would leak into access logs, the same reasoning feature 040 records for SNS), no per-request signature (no PKI to verify against for an arbitrary CI tool, per research.md R2).

### Request — binary content mode

```
POST /triggers/changes/ingest
Authorization: Bearer <token>
ce-specversion: 1.0
ce-id: 3f8a1c2e-...
ce-source: /gitlab-ci/deploy-pipeline/482
ce-type: com.gitlab.pipeline.deploy
ce-time: 2026-08-10T14:32:00Z
ce-subject: web-edge
Content-Type: application/json

{ "pipelineId": 482, "commit": "a1b2c3d", "environment": "production" }
```

### Request — structured content mode

```
POST /triggers/changes/ingest
Authorization: Bearer <token>
Content-Type: application/cloudevents+json

{
  "specversion": "1.0",
  "id": "3f8a1c2e-...",
  "source": "/gitlab-ci/deploy-pipeline/482",
  "type": "com.gitlab.pipeline.deploy",
  "time": "2026-08-10T14:32:00Z",
  "subject": "web-edge",
  "datacontenttype": "application/json",
  "data": { "pipelineId": 482, "commit": "a1b2c3d", "environment": "production" }
}
```

### Responses

**Every rejection reason below returns the identical response** (FR-004/SC-002) — status, headers, and body are byte-for-byte the same regardless of which check failed. The table lists the internal reason recorded to the audit log; none of it is observable from the HTTP response itself.

| Outcome | HTTP status | Body | Notes |
|---|---|---|---|
| Accepted (new or duplicate `id`) | `202 Accepted` | `{}` | Duplicates are a success-shaped no-op (FR-007) — the sender cannot tell a duplicate from a first delivery, which is correct retry semantics |
| Any rejection (missing/wrong token, oversized body, malformed CloudEvents envelope) | `401 Unauthorized` | `{}` (fixed body — exact bytes finalized during implementation, matching whatever `IngestTokenGuard`/feature 040's SNS guard already return for consistency across the codebase's public-ingest endpoints) | Reason is recorded server-side only, via `ChangeWebhookRejectionAudit`, mirroring `apps/core-api/src/selfmon/rejection-audit.ts` and `IngestTokenGuard`'s own `auditRejection()` |

Note there is no separate "unknown org slug" rejection reason (unlike a slug-addressed endpoint) — because the tenant is derived from the token, "wrong token" and "token matching no organization" collapse into the same case `IngestTokenGuard` already has (`apps/core-api/src/triggers/ingest-token.guard.ts:63-67`).

### Rejection check order (FR-005, cost-ascending — no step below runs if an earlier one already rejected)

1. Body size vs. cap (no parsing, no I/O)
2. Presence + format of the `Authorization` bearer token (string comparison against nothing yet fetched — reject immediately if header is absent/malformed)
3. Token verification: SHA-256 hash the presented token, look up `Organization.findFirst({ where: { changeWebhookIngestTokenHash: hash } })` — the first DB read, and the step that resolves the tenant
4. CloudEvents envelope validation (`specversion`, `id`, `source`, `type` present; content-mode-appropriate parsing) — via the `cloudevents` SDK (research.md R1)
5. `changeType` derivation + entity resolution + persistence (`StoredChange` insert, retroactive-correlation check)

### Idempotency

Re-sending the same `(tenantId resolved from token, CloudEvents id)` pair at any time returns the same `202 Accepted` with no second `StoredChange` row and no second `change.detected` event (FR-007), enforced by the `@@unique([tenantId, sourceEventId])` DB constraint (data-model.md), correct across replicas by construction (research.md R3).

## Admin surface (FR-015, session-authenticated, admin-gated, mirrors `POST /o/:slug/triggers/ingest-token`)

- `GET /o/:slug/changes/webhook-config` — returns the ingest URL (`https://<host>/triggers/changes/ingest`, the same for every tenant since the tenant is carried by the token, not the URL), whether a token currently exists + its creation date (never the token value itself after initial mint), and request-shaping requirements (supported content modes, required CloudEvents attributes).
- `POST /o/:slug/changes/webhook-config/rotate` — mints a new `changeWebhookIngestTokenHash`, returns the new token **once**, and immediately invalidates the old one (old token's next request hits the same "token matching no organization" rejection as any invalid token).
