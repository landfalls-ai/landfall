# Quickstart: Pluggable Core

## Prove the default is unchanged

```bash
pnpm install
pnpm nx run-many -t typecheck,test        # every existing suite, plus the new selectors-default spec
pnpm nx run core-api:test -- selectors-default ports-injected-by-token
```

## Swap a component by configuration

```bash
# In-memory mail for a local run
MAIL_TRANSPORT=memory pnpm nx serve core-api

# Investigator on any OpenAI-compatible server (vLLM, LiteLLM, LM Studio, OpenRouter)
MODEL_PROVIDER=openai-compatible OPENAI_COMPAT_BASE_URL=http://localhost:8000/v1 \
OPENAI_COMPAT_MODEL=qwen3-coder:30b pnpm nx serve core-api

# Secrets in OpenBao (dev mode) — `pnpm dev:up` already starts one on :8200 (see below)
INTEGRATION_SECRETS_BACKEND=vault VAULT_ADDR=http://localhost:8200 VAULT_TOKEN=root pnpm nx serve core-api

# Organization memory in Zep Cloud
ORG_MEMORY_BACKEND=zep ZEP_API_KEY=... pnpm nx serve core-api

# Widgets in the isolated executor
WIDGET_EXECUTOR=sandbox-worker SANDBOX_WORKER_URL=http://localhost:3020 pnpm nx serve core-api
```

A wrong or half-configured value fails startup with the variable name and accepted values.

## Secrets in OpenBao locally

`pnpm dev:up` (`deploy/docker/docker-compose.yml`) now includes an `openbao` service in dev
mode: KV v2 mounted at `secret/`, in-memory storage, auto-unsealed, root token `root`, on
`http://localhost:8200`. Nothing uses it until you opt in:

```bash
pnpm dev:up
INTEGRATION_SECRETS_BACKEND=vault VAULT_ADDR=http://localhost:8200 VAULT_TOKEN=root pnpm nx serve core-api
# VAULT_KV_MOUNT defaults to `secret`; a real Vault/OpenBao only needs a token with
# create/read/delete on `<mount>/data/landfall/*` and delete on `<mount>/metadata/landfall/*`.

# See what landed (values are per-tenant integration secrets, never in Postgres):
curl -s -H 'X-Vault-Token: root' http://localhost:8200/v1/secret/metadata/landfall?list=true
```

`VAULT_ADDR` or `VAULT_TOKEN` missing fails startup naming the variable. The same backend is
proven against a real OpenBao by
`apps/core-api/test/integration/vault-secrets-backend-conformance.integration-spec.ts`
(Testcontainers `startOpenBao()` from `@landfall/testing`; Docker required, run via
`pnpm nx run core-api:test:integration`). The battery it runs,
`apps/core-api/src/secrets/conformance/secrets-backend-conformance.ts`, is the same one the
in-memory backend passes in the unit project.

## Run a conformance suite against a new implementation

```ts
// libs/org-memory/test/my-backend.conformance.spec.ts
import { runMemoryConformance } from '../conformance/memory-conformance';
runMemoryConformance(async () => ({ store: new MyStore(), retriever: new MyRetriever(), freshTenant: () => randomUUID() }));
```

## Connect a vendor MCP server as a telemetry source (local, no credentials)

```bash
pnpm nx run signals:mcp-fixture-server   # replays the recorded mcp-grafana capture on :8931
# Settings -> Integrations -> "MCP server": URL http://localhost:8931/mcp, no token
# The investigator's catalog now lists the server's read-only tools.
```

## Per-phase verification

Each phase's PR checklist (in `tasks.md`) runs `pnpm nx affected -t lint,typecheck,test`, the
conformance suites the phase added, and the integration suite on the `dev` push after merge.
