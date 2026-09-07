# sandbox-worker

The isolated runtime sandbox service (feature 003). Hosts `@landfall/dashboard-engine`
and runs untrusted, agent-generated WebAssembly widget modules **server-side**,
reading data only through feature-002's read-only credential proxy.

## What it does

- Never generates code. core-api compiles, validates and signs widget modules
  (codegen stays where the agent is); this worker receives the finished artifact
  plus its manifest on `POST /sandbox/publish`, re-runs the engine's build-time
  checks on it (hash vs manifest, import allowlist, ABI, bounded memory) and
  re-signs it under its own key (`adoptModule`).
- Runs them on `POST /sandbox/render` via the runtime host: hash-verify vs the
  signed manifest, execute in a worker thread under hard limits, enforce the
  credential wall (tenant from the verified session, scope from the signed
  manifest, default-deny), fetch RAW data ONLY through core-api's `widget-data`
  endpoint with the per-render capability token (feature 046), shape the result.

## HTTP surface (pluggable-core, `WIDGET_EXECUTOR=sandbox-worker`)

Both `POST` routes require `Authorization: Bearer <SANDBOX_WORKER_TOKEN>` (the same
value core-api reads as `config.widgetExecutor.workerToken`). The guard fails
closed: an empty configured token means 403 for everyone.

| Route | Body | Response |
| --- | --- | --- |
| `GET /sandbox/info` (open) | – | engine import allowlist + required exports |
| `POST /sandbox/publish` | `{ manifest: ModuleManifest, artifact: <base64 wasm> }` | `200 { moduleId }`, `422 { error: 'rejected', message }` |
| `POST /sandbox/render` | `RenderRequest & { capabilityToken?: string }` | `200 ExecutionResult`, `404 { error: 'not-found', moduleId }` |

`WIDGET_DATA_ENDPOINT` (read through `AppConfigService.widgetDataEndpoint`) is
where the capability-token proxy fetches widget data; it is this process's only
egress.

## Security model

See `libs/dashboard-engine/README.md`. The service NEVER hands credentials to
module code; the credential wall is enforced here, server-side. The adversarial
suite (`pnpm nx run dashboard-engine:test`) is the acceptance gate.

## Run

```bash
pnpm nx serve sandbox-worker      # PORT defaults to 3005
```

## Production hardening (open)

- **T026 — microVM/Kata isolation**: today the worker runs modules in an
  in-process worker thread (real timeout-kill, not VM-grade escape containment).
  Production wraps execution in a Firecracker/Kata microVM (research D2).
- **Signing key** moves to Vault (research D4); execution is driven per-session by
  core-api's dashboards module (US5), which supplies real tenant context and
  appends version/execution events to the incident timeline.
