# @landfall/dashboard-engine

The dynamic dashboard engine (feature 003): safely runs **agent-generated code** to build a
per-incident dashboard. Derived from the team's reference engine
(`WorkSpacePrivate/dashboard-engine/realtime-engine`). This package ships **US1 — safe server-side
WASM execution** (the security core); US2–US5 build on it.

## The model: two nested sandboxes + a credential wall

1. **Build-time boundary** (`build-pipeline/`): compile the agent's WAT → WebAssembly, **validate
   imports against an allowlist** (only `env.host_log`; rejects WASI sockets/fs), check the required
   export ABI (`memory`/`build_query`/`data_ptr`/`transform`), enforce a **bounded memory** within
   `MAX_MEMORY_PAGES`, `sha256` the artifact, and **ed25519-sign** a manifest binding `{hash, scope}`.
   A malicious agent can't smuggle forbidden capabilities past it or forge a manifest (no key).
2. **Runtime host** (`host/`): verify `sha256(artifact) === manifest.hash`, run the module in a
   **worker thread with a hard wall-clock timeout** (an infinite loop is `terminate()`d), with zero
   ambient authority.
3. **Credential wall** (in `host/` + `proxy/`): tenant is derived from the **verified session, never
   module input**; the module's descriptor is mapped through a **trusted catalog** and checked
   against the **signed manifest scope** (default-deny); only then is RAW data fetched through
   feature-002's read-only credential proxy (`@landfall/signals`). The module never holds credentials
   and has no network path — the host does the fetch between `build_query` and `transform`.

Modules produce **data only** (numbers in linear memory); a typed widget library renders host-side.

## Test it

```bash
pnpm nx run dashboard-engine:test        # the adversarial security suite (real WASM)
pnpm nx run dashboard-engine:typecheck
```

The suite proves containment: forbidden-import → rejected at build; tampered artifact → hash
mismatch; forged tenant / out-of-scope resource → denied at the wall; no session → unauthenticated;
cross-tenant → denied; infinite loop → killed at the limit (host stays healthy); oversized output →
rejected; honest module → clamped series through the proxy, audited with provenance.

## Production notes (where this hardens)

- **Signing key** → Vault (constitution §14); `EphemeralKeyProvider` is the dev/test stand-in.
- **Isolation** → the worker runs inside a microVM/Kata boundary (research D2, task **T026**); the
  worker-thread runner here is the in-process fallback used for unit tests and dev.
- **Registry/artifacts** → Postgres (RLS) + object storage; in-memory here.
- **CodeGenerator** → the Diagnosis Agent (later feature); `StubCodeGenerator` is the deterministic
  fixture used for tests/evals.
