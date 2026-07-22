# Contracts — Feature 003: Dynamic Dashboard Engine

Authoritative interface contracts (constitution VII). Kept in sync with implementation.

| File | Contract |
|---|---|
| `module-abi.md` | The WASM module export ABI + host-import allowlist — the data-only sandbox contract. Ported/generalized from the reference engine's `build_query`/`data_ptr`/`transform`. |
| `manifest.schema.json` | The signed ModuleManifest (JSON Schema) — the security contract the credential wall enforces. |
| `dashboard-api.yaml` | REST (OpenAPI) for building/modifying/getting/replaying a per-incident dashboard (served by `core-api`). |
| `realtime-events.md` | The realtime + timeline events the engine emits (feature-001 bus): widget data updates + dashboard version events. |
| `widget-data-contracts.md` | The typed data contracts per WidgetType — what produced data must satisfy before render. |

**Security invariants that every contract upholds** (adversarial suite gates these — SC-001/003/005/008):
- A module's only imports are the allowlisted host functions (`module-abi.md`); anything else is rejected at build.
- The credential wall derives tenant from the **verified session, never** from module/query input.
- A request outside the signed manifest **scope** is **denied** (default-deny).
- A module produces **data only**; only the host-side render shell emits markup.
- The runtime refuses any artifact whose `sha256` ≠ the signed manifest `hash`.
