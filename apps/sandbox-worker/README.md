# sandbox-worker

The isolated runtime sandbox service (feature 003). Hosts `@landfall/dashboard-engine`
and runs untrusted, agent-generated WebAssembly widget modules **server-side**,
reading data only through feature-002's read-only credential proxy.

## What it does

- Builds widget modules through the engine's build-time boundary (validate
  imports → check ABI → bound memory → sha256 → sign → publish).
- Runs them via the runtime host: hash-verify vs the signed manifest, execute in
  a worker thread under hard limits, enforce the credential wall (tenant from the
  verified session, scope from the signed manifest, default-deny), fetch RAW data
  via `@landfall/signals`, shape + validate against the widget data contract.
- `SandboxService.produceWidget` runs the full self-debug loop (US2) with
  render+validate (US3) for one widget intent.

## Security model

See `libs/dashboard-engine/README.md`. The service NEVER hands credentials to
module code; the credential wall is enforced here, server-side. The adversarial
suite (`pnpm nx run dashboard-engine:test`) is the acceptance gate.

## Run

```bash
pnpm nx serve sandbox-worker      # PORT defaults to 3005
```

`GET /sandbox/info` reports the engine's import allowlist + required export ABI.

## Production hardening (open)

- **T026 — microVM/Kata isolation**: today the worker runs modules in an
  in-process worker thread (real timeout-kill, not VM-grade escape containment).
  Production wraps execution in a Firecracker/Kata microVM (research D2).
- **Signing key** moves to Vault (research D4); execution is driven per-session by
  core-api's dashboards module (US5), which supplies real tenant context and
  appends version/execution events to the incident timeline.
