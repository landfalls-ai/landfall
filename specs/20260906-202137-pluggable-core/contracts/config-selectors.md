# Contract: configuration selectors

All selectors are validated at boot by `AppConfigModule.forRoot()`. Defaults equal pre-feature
behaviour. Companion variables are validated by the resolver.

| Selector | Values (default first) | Companions | Phase |
|---|---|---|---|
| `MAIL_TRANSPORT` | `smtp`, `memory` | `smtp`: existing SMTP settings | 0 |
| `MODEL_PROVIDER` | `ollama`, `bedrock`, `anthropic`, `openai-compatible`, `memory` | `ollama`: `OLLAMA_BASE_URL`, `OLLAMA_MODEL`; `bedrock`: `BEDROCK_MODEL_ID`, AWS region; `anthropic`: `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`; `openai-compatible`: `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL` | 0 |
| `LANDFALL_AGENT_PROVIDER` | alias of `MODEL_PROVIDER` for one release; setting both to different values fails startup | | 0 |
| `BILLING_PROVIDER` | `stripe`, `memory` | `stripe`: existing `STRIPE_*` | 0 |
| `INTEGRATION_SECRETS_BACKEND` | `aws`, `memory`, `vault` | `vault`: `VAULT_ADDR`, `VAULT_TOKEN`, `VAULT_KV_MOUNT` (default `secret`) | 0 |
| `KV_STORE` | `redis`, `memory` | `redis`: `REDIS_URL` | 1 |
| `EVENT_BUS` | `nats`, `memory` | `nats`: `NATS_URL` | 1 |
| `WIDGET_EXECUTOR` | `inprocess`, `sandbox-worker` | `sandbox-worker`: `SANDBOX_WORKER_URL`, `SANDBOX_WORKER_TOKEN`; the worker reads `WIDGET_DATA_ENDPOINT`, `SANDBOX_WORKER_TOKEN` | 1 |
| `ORG_MEMORY_BACKEND` | `postgres`, `memory`, `zep` | `zep`: `ZEP_API_KEY` | 2 |
| `ONCALL_PROVIDER` | `pagerduty`, `memory` | per-tenant override from integration config | 2 |
| `AUTHORIZER` | `openfga`, `memory` | `openfga`: existing `OPENFGA_*` | 3 |
| `AUDIT_SINK` | `postgres`, `memory` | | 3 |
| `AUDIT_SINK_FANOUT` | comma list of additional sinks, default empty | | 3 |
| `FEATURE_FLAGS_PROVIDER` | `builtin`, `flagd` | `flagd`: `FLAGD_HOST`, `FLAGD_PORT` | 3 |
| `WORKFLOW_RUNNER` | `steps`, `memory` | | 3 |

`memory` values refuse to start when `NODE_ENV=production`.
