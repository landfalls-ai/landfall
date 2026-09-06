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

# Secrets in OpenBao (dev mode)
docker run --rm -p 8200:8200 -e BAO_DEV_ROOT_TOKEN_ID=root openbao/openbao server -dev
INTEGRATION_SECRETS_BACKEND=vault VAULT_ADDR=http://localhost:8200 VAULT_TOKEN=root pnpm nx serve core-api

# Organization memory in Zep Cloud
ORG_MEMORY_BACKEND=zep ZEP_API_KEY=... pnpm nx serve core-api

# Widgets in the isolated executor
WIDGET_EXECUTOR=sandbox-worker SANDBOX_WORKER_URL=http://localhost:3020 pnpm nx serve core-api
```

A wrong or half-configured value fails startup with the variable name and accepted values.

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
