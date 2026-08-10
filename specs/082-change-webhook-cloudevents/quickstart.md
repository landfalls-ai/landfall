# Quickstart: Generic Inbound Change Webhook (CloudEvents)

## For an operator (once shipped and enabled)

1. In Landfall's admin integrations screen, open **Change correlation → Generic webhook** and click **Generate ingest token**. Copy the shown URL (`https://<your-landfall-host>/o/<your-org-slug>/changes/ingest`) and token — the token is shown once.
2. In your CI/CD tool (GitLab CI, Jenkins, Argo CD, Spinnaker, Terraform Cloud, or any CloudEvents-native emitter), configure a webhook/sink pointed at that URL with header `Authorization: Bearer <token>`.
3. Trigger a deploy. Within the change-correlation window (24h by default), that deploy is visible to anyone investigating an incident against the affected entity — before or after the incident opens.
4. If the token is compromised or you want to stop sending events, click **Revoke** — the endpoint immediately rejects all further requests using that token (byte-identical to any other rejection, so nothing about the revocation is observable to a caller beyond "requests now fail").

## For local development / verification

```bash
# 1. Enable the feature flag (default-OFF)
export CHANGE_WEBHOOK_ENABLED=true

# 2. Run migrations (adds the stored_changes table)
pnpm nx run persistence:db:migrate

# 3. Start core-api
pnpm nx serve core-api

# 4. Mint a token for a dev org (via the admin endpoint or a seed script — see tasks.md)

# 5. Send a structured-mode CloudEvent
curl -X POST http://localhost:3000/o/<org-slug>/changes/ingest \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/cloudevents+json" \
  -d '{
    "specversion": "1.0",
    "id": "test-event-1",
    "source": "/local/test",
    "type": "com.example.deploy",
    "subject": "web-edge",
    "data": { "note": "manual test" }
  }'
# → 202 {}

# 6. Re-send the identical body — confirm still 202, and confirm via the DB
#    that no second stored_changes row was created (idempotency, FR-007)

# 7. Flip CHANGE_WEBHOOK_ENABLED off, restart, confirm the route 404s (FR-012)
```

## Verifying the canonical scenario is unaffected

This feature adds a new *input* to change correlation; it must not alter the existing simulator-driven CloudFront 5xx scenario. Run:

```bash
pnpm nx run simulation:test  # or the eval runner covering cloudfront-5xx.evals.ts
```

and confirm it still passes unchanged — the simulator's own change source (registered under #285) is untouched by this feature.

## What this quickstart deliberately does not cover

- Live enablement on the `dev`/`prod` AWS environments — that is an operator runbook step (SSM parameter + targeted `terraform apply`, per `CLAUDE.md`'s AWS-apply guidance), not exercised here.
- The docs-site customer guide content itself (FR-016) — see `apps/docs/src/pages/integrations/change-webhook.tsx` once written; this quickstart is the developer-facing counterpart, not the customer-facing one.
