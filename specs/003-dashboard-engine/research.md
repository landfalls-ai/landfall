# Research — Feature 003: Dynamic Dashboard Engine

Phase 0 technology decisions. Many are **resolved by the team's reference engine**
(`WorkSpacePrivate/dashboard-engine/realtime-engine`), which is a working, tested prototype of this
feature. Each decision records Decision / Rationale / Alternatives, and — per constitution
Principle I — buy-vs-build evidence for any infrastructure capability.

---

## D1. Sandbox technology for untrusted agent code

**Decision**: Compile agent-generated code to **WebAssembly** and run it with **zero ambient
authority** — its only host imports are a log function and a single host-mediated data call. No
network, filesystem, syscall, or credential import exists in the instantiated module.

**Rationale**: WASM gives a deny-by-default capability model (a module has exactly the imports the
host injects, nothing more), deterministic linear-memory data exchange, and a mature multi-runtime
ecosystem. The reference proves the model end-to-end: modules import only `env.host_log`; the host
drives `build_query → data call → transform`; adversarial modules cannot reach anything except
through the host. This directly satisfies FR-001/003/004 and SC-001/003.

**Alternatives considered**: Hardened JS isolate (V8 isolates / `isolated-vm`) — weaker capability
story, larger attack surface (prototype pollution, host object leakage), rejected as the *inner*
sandbox. Ephemeral container per widget — heavy per-execution cost, coarse-grained, still needs an
inner capability model. **These are complementary, not competing**: see D2 (the microVM/isolation
layer wraps the WASM runtime).

## D2. Execution locus & isolation grade (server-side worker)

**Decision**: Run the WASM **server-side in a dedicated, horizontally-scalable `sandbox-worker`
service**, each execution wrapped in **microVM/Kata-grade isolation** (evaluate **Firecracker/Kata
Containers** vs **gVisor** vs a managed **E2B**-style sandbox in the spike; default lean:
Kata/Firecracker on the existing Kubernetes runtime). The worker runs a widget's code **once** and
publishes produced data to all viewers via the feature-001 realtime bus.

**Rationale**: The team chose server-side execution (single audited execution, easy multi-viewer
consistency, centralized provenance/audit, headless CI/eval). Because untrusted code then runs
inside our own infrastructure, the WASM capability model (D1) is **necessary but not sufficient** —
we add a VM-grade boundary so a WASM-runtime escape still lands in a throwaway microVM with no
network and no credentials, not on a shared host. This is the buy-over-build choice for isolation
(Principle I): adopt Kata/Firecracker/gVisor, do not build a sandbox.

**Buy-vs-build evidence**: Kata Containers (CNCF), Firecracker (AWS OSS), gVisor (Google OSS), E2B
(managed). All provide microVM/kernel-isolation for untrusted workloads. We adopt one; we do not
build isolation. Decision criteria in the spike: escape surface, cold-start latency (must fit the
< 2 s refresh budget, D6), K8s integration, and resource-limit fidelity.

**Alternatives considered**: Browser-side execution (the reference's model) — strongest "untrusted
code never touches our infra" story, but duplicates execution per viewer, complicates centralized
audit/provenance, and needs a separate server host for CI anyway. Rejected per the team decision;
noted as a possible future per-viewer mode. Plain Node worker threads / `vm` module — no real
isolation, rejected.

## D3. Two nested sandboxes: build-time validation + signing

**Decision**: Adopt the reference's **build-time boundary** as a NestJS build-pipeline
(`libs/dashboard-engine/build-pipeline`): compile the artifact, **validate its imports against an
allowlist** (reject anything but the sanctioned host imports — this catches WASI sockets/fs like
the reference's `evil-import`), verify the **required export ABI** is present, **sha256-hash** the
artifact, and **sign a manifest** binding `{moduleId, hash, scope, exports}` with a build key. The
signed artifact + manifest are published to a **signed registry** that refuses unsigned/tampered
manifests. The runtime worker later verifies `sha256(artifact) === manifest.hash` before
instantiating.

**Rationale**: Two independent gates (build-time capability validation + signing; runtime hash
verification) mean a malicious agent can neither smuggle forbidden capabilities past build nor
forge/tamper a manifest (no signing key), and a tampered artifact is refused at load. Ports the
reference `build-pipeline.js` + `registry.js` + `keys.js` directly.

**Alternatives**: Validate-only (no signing) — can't guarantee the artifact the worker runs is the
one that was validated; rejected. Sign-only (no import allowlist) — a signed-but-malicious module
could still request forbidden capabilities; rejected. Both gates required.

## D4. Signing key custody

**Decision**: Hold the manifest **signing key in Vault** (the platform secret store, constitution
§14 / feature-001), not in on-disk files. Use ed25519 (as the reference) or a Vault transit key;
the pipeline signs via Vault, the worker/registry verify with the public key.

**Rationale**: The reference explicitly flags "use a KMS/HSM" for production. Landfall already runs
Vault; least-privilege key access + auditable signing operations satisfy Principle II. Buy-over-
build: no custom key store.

**Alternatives**: Local ed25519 files (reference's dev default) — fine for the spike, unacceptable
for a tenant-facing security boundary; rejected for production.

## D5. The credential wall = feature-002 credential-proxied plugins (raw data)

**Decision**: The sandbox's **only** data path is a host-mediated call routed through **feature
002's read-only credential-proxied plugins** (`@landfall/signals`). The host reads the module's scoped
descriptor, and the proxy: (a) derives the **tenant from the verified session, never from
code-supplied input**; (b) checks the requested `(source, operation, resource)` against the
module's **signed manifest scope**; (c) invokes the read-only provider plugin and returns **raw**
provider data (feature-002's raw-envelope model — no normalization). The host writes the raw
payload into module memory; the module's `transform` shapes it to the widget data contract.

**Rationale**: This is the reference's BFF credential wall, mapped onto Landfall's existing proxy. It
keeps generated code credential-free (FR-004/SC-003), enforces scope **server-side** (the reference's
central lesson: isolation is enforced at the wall, not the client), and honors the RAW-data
correction (feature 002): the module consumes raw provider payloads and is resilient to provider
schema changes. Forged tenant/source/resource → default-deny (FR-005, SC-008).

**Reconciliation with the reference's integer catalog**: the reference uses a fixed integer
CloudWatch catalog. Landfall generalizes this to a **scoped plugin-invocation descriptor**: the
manifest scope constrains which `(source, operation, resource)` tuples a module may request; the
trusted tiers own the descriptor→invocation mapping (the reference's "trusted tiers own the
vocabulary" pattern), the untrusted module only fills in scoped ids. Capability minimization is
preserved without hardcoding providers.

## D6. Real-time delivery

**Decision**: Two shapes, same transform (reference model), over **feature-001's realtime bus**
(Redis pub/sub, multi-node): **poll** (worker re-runs the query on a bounded cadence) and **push**
(a data signal — e.g. a feature-002 watcher event, or a provider stream — triggers a re-run). The
worker publishes produced widget data; feature-001's gateway fans it out to all viewers. Target:
update reaches subscribers **< 2 s** after the underlying data changes (SC-006). A failed refresh
yields a **stale-with-error** state (last-good data + error badge), never a vanished/broken widget
(FR-015).

**Rationale**: Reuses feature-001 multi-node realtime (Principle III) rather than building new
transport; the "same transform in both modes" property comes free from the WASM ABI. Server-side
execution means one re-run fans out to N viewers (vs N browser re-runs).

**Buy-vs-build**: realtime transport already adopted in feature 001 (Redis pub/sub adapter); no new
infra.

## D7. Hybrid canvas: typed widget library + data-only modules

**Decision**: A **fixed, typed widget library** (chart, table, log view, stat tile, timeline, …)
renders host-side in `apps/web`. Generated WASM produces **data only** (numeric/structured payload
in linear memory via the export ABI), **never markup**. The engine **validates produced data
against the widget type's typed data contract** (zod/JSON-Schema) before render; contract-invalid
data is rejected and routed into the self-debug loop (D8).

**Rationale**: The reference's `build_query/data_ptr/transform` ABI already embodies this — modules
emit numbers, a fixed host renders. Formalizing "data only, validated against a typed contract"
gives the hybrid-canvas safety property (FR-011/012, SC-005): no path for generated code to inject
HTML/script. The widget **type** is versionable; the **data** is dynamic.

**Alternatives**: Agent emits UI markup/HTML — rejected outright (XSS/injection surface, the whole
point of the hybrid model). Agent emits a declarative spec + one trusted transform (the reference's
"own-observability" simplification) — rejected per the team's "full pipeline, agent writes code"
decision; noted as a possible simpler mode for a future non-code-gen path.

## D8. Self-debug loop

**Decision**: The engine drives an **injected `CodeGenerator` port** in a **bounded** loop: on any
failure (compile/import-validation error at build, runtime throw/timeout/limit, or data-contract
validation failure), feed the structured error back to the generator, request a revision, and
retry up to `maxAttempts`. On exhaustion, return a structured "could not produce this widget"
result with the last error (clean give-up — never a hang/infinite loop). **Total** compute/time
across a widget's attempts is bounded (FR-009). Every attempt (code + outcome) is recorded for
provenance (FR-010).

**Rationale**: The reference build-pipeline already produces clear structured `BuildError`s — the
exact signal a self-debug loop feeds back. Bounding total compute prevents a persistently-failing
widget from exhausting the worker. Stubbing the `CodeGenerator` port makes the loop deterministic
in tests (a generator that errors on attempt 1, succeeds on attempt 2).

**Alternatives**: Unbounded retry — rejected (hang/exhaustion risk, SC-004). No self-debug (fail on
first error) — rejected; model code commonly fails first try, and the user explicitly wants "debug
until it's working."

## D9. Versioned dashboard artifact & provenance

**Decision**: Persist the dashboard as an **event-sourced, per-incident, tenant-scoped versioned
artifact** in Postgres (feature-001 event store + RLS). Every change (widget added, code revised,
layout reshaped) appends a **dashboard-version event to the incident timeline** (feature-001,
`@landfall/cqrs`). A version stores the **signed module references + layout** (not frozen data); live
data resolves at view time (D5). Each widget links to its signed module + the plugin calls that
produced its data (**provenance**, no unsourced widgets).

**Rationale**: Constitution IV (event-sourced truth, provenance) + FR-016/017/018 + SC-007. Storing
code/layout (not data) makes replay meaningful and cheap; the signed manifest already carries the
integrity binding.

**Alternatives**: Snapshot frozen data per version — rejected (breaks "live data resolves at view
time"; bloats storage). Non-versioned mutable dashboard — rejected (no replay/audit, violates IV).

## D10. WASM source language for agent-generated code

**Decision (spike)**: Evaluate the source language the agent authors and the pipeline compiles.
Candidates: **AssemblyScript** (TS-like, agent-friendly, compiles to WASM), a constrained
TS→WASM path, or hand/agent-authored **WAT** (the reference's approach, maximal control, least
ergonomic). Lean: AssemblyScript for agent ergonomics, with the import-allowlist + export-ABI
validation (D3) as the safety net regardless of source language. **This is the one remaining open
technology choice**; it does not block the architecture (the build-pipeline validates the compiled
artifact, not the source).

**Rationale**: The security model depends on the compiled WASM's imports/exports, not the source
language, so this is safely deferrable to the start of implementation. Agent code-authoring
ergonomics matter for the self-debug loop's convergence rate.

---

## Summary of resolved unknowns

| Topic | Decision |
|---|---|
| Sandbox tech | WebAssembly, zero ambient authority (D1) |
| Execution locus | Server-side `sandbox-worker`, microVM/Kata-isolated (D2) |
| Build-time boundary | Compile→validate-imports→check-exports→hash→sign→publish (D3) |
| Signing key | Vault-held (D4) |
| Data path | Feature-002 credential-proxied **raw**-data plugins; scope enforced at the wall (D5) |
| Realtime | Feature-001 bus; poll + push, < 2 s (D6) |
| Canvas | Typed widget library + data-only modules, contract-validated (D7) |
| Self-debug | Bounded regenerate-on-error over injected CodeGenerator port (D8) |
| Artifact | Event-sourced versioned artifact on the timeline, provenance (D9) |
| **Open** | WASM source language (AssemblyScript vs TS→WASM vs WAT) — resolved at implementation start (D10) |
