# Quickstart: Durable, Secret-Manager-Backed Integration ConfigStore (feature 035)

## Local dev

The dev stack already runs everything this feature needs — Postgres and LocalStack are both in
`deploy/docker/docker-compose.yml`. The only change is that LocalStack must expose `secretsmanager`.

```bash
pnpm install
pnpm dev:up                                   # postgres + localstack (+ the rest)
pnpm nx run persistence:db:generate           # regenerate the Prisma client (new IntegrationConfig model)
(cd libs/persistence && pnpm exec prisma migrate deploy)   # applies 0013_integration_configs
pnpm nx serve core-api
```

Relevant environment (all defaulted in `libs/config/src/config.schema.ts`; see `.env.example`):

```bash
INTEGRATION_SECRETS_BACKEND=aws               # 'memory' is TEST-ONLY and rejected in production
INTEGRATION_SECRETS_PREFIX=landfall/tenants
AWS_ENDPOINT_URL=http://localhost:4566        # LocalStack (existing key, reused)
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=test                        # LocalStack dummies — never real
AWS_SECRET_ACCESS_KEY=test
```

### Try it end to end

```bash
SLUG=my-org

# 1. Configure a provider (admin session cookie/token required, as today)
curl -X POST "localhost:3000/o/$SLUG/integrations/mock/configure" \
  -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
  -d '{"config":{"apiKey":"sk-SENTINEL","baseUrl":"https://example.test"}}'

# 2. Listing shows it configured — with the secret KEY name, never the value
curl -s "localhost:3000/o/$SLUG/integrations" -H "Authorization: Bearer $TOKEN" | grep -c 'sk-SENTINEL'   # → 0

# 3. Restart core-api (Ctrl-C, `pnpm nx serve core-api`) and list again — still configured.

# 4. Prove the value is not in the database
psql "$DATABASE_URL" -c "SELECT * FROM integration_configs;" | grep -c 'sk-SENTINEL'                     # → 0

# 5. Prove the value IS in the secret manager, under a tenant-scoped name
awslocal secretsmanager get-secret-value \
  --secret-id "landfall/tenants/$TENANT_UUID/integrations/mock" --query SecretString --output text
```

## Tests

```bash
# Unit — pure pieces (secretRef naming/tenant boundary, in-memory backend, row↔port mapping)
pnpm nx test integrations
pnpm nx test core-api

# Integration — Postgres + LocalStack; restart durability, no-leak, isolation, rotation, fail-closed
pnpm nx run core-api:test:integration --testPathPattern=integration-config-durability

# Regression gate for "same port, no caller changes" — these must pass UNCHANGED
pnpm nx run core-api:test:integration --testPathPattern='integrations|oncall-egress-mode'
```

## Deploying

### What changes operationally

1. **Run the migration.** `0013_integration_configs` creates one tenant-scoped, RLS-protected table.
   Nothing to backfill — the previous store was in-memory, so there is no prior durable state.
2. **Grant the application access to the secret manager.** The app now *writes* per-tenant secrets at
   runtime, so its identity needs `secretsmanager:CreateSecret`, `PutSecretValue`, `GetSecretValue` and
   `DeleteSecret` **scoped to the `landfall/tenants/*` name prefix** — deliberately a different prefix
   from the `landfall/app` + `landfall/database` platform secrets the External Secrets Operator reads,
   so the two grants stay separable and least-privilege.
3. **External Secrets is unchanged.** `deploy/external-secrets/` keeps syncing *platform* secrets into
   the cluster at boot exactly as before. ESO has no runtime write API, which is why per-tenant secrets
   go to the upstream secret manager directly (research.md §1). Two paths, one secret manager.
4. **On Fly.io / non-Kubernetes**, ESO is not in play at all; the app talks to the secret manager with
   its own scoped identity, same as it already does for S3 artifacts.

### Two consequences to communicate before deploying

- **Admins re-enter provider credentials once.** Nothing was ever persisted by the old store, so every
  tenant's configured integrations are empty after this deploys — the same state a restart produced
  yesterday, except this is the last time.
- **A tenant's real-egress opt-in now survives a restart.** Feature 028's `oncall-egress` marker is
  stored through this same port, so a tenant that *explicitly* enabled real Slack/PagerDuty egress stays
  enabled across restarts instead of silently reverting to OFF. The default for anyone who never opted
  in is unchanged (OFF), and the opt-in remains admin-gated and audited — but if operators were
  informally relying on restarts to reset it, that no longer happens.

### If the secret manager is down

- `GET /o/:slug/integrations` still works — the listing reads Postgres only.
- Configuring a provider fails cleanly; nothing is recorded as configured.
- Anything needing credentials fails closed: no external provider call is made with empty or partial
  credentials.

## Switching the secrets backend

`SecretsBackend` is a port. `INTEGRATION_SECRETS_BACKEND=vault` is reserved in the config schema and
currently fails fast at boot; landing `VaultSecretsBackend` (KV v2 at the same logical path) is a new
adapter file plus one factory branch — no caller, table, or contract change.
