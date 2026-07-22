# Data Model — Feature 003: Dynamic Dashboard Engine

Entities for the dynamic dashboard engine. All tenant-scoped entities are isolated via feature-001
Postgres **RLS** (`landfall_app` role). Dashboard state is **event-sourced** (constitution IV): the
timeline is the source of truth, the artifact is a projection. Field types are logical, not final
Prisma/SQL.

---

## DashboardArtifact

The per-incident dashboard as a whole. One per incident (its versions carry the history).

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `tenantId` | uuid | RLS-scoped (feature 001) |
| `incidentId` | uuid | FK → Incident (feature 001); attaches the dashboard to the war room |
| `currentVersion` | int | points at the latest DashboardVersion |
| `createdBy` | actor ref | user or agent (the injected CodeGenerator identity) |
| `createdAt` / `updatedAt` | timestamp | |

**Relationships**: one Incident → one DashboardArtifact → many DashboardVersion.

## DashboardVersion

An immutable snapshot of the dashboard's **layout + widget definitions** at a point in time. Stores
code/layout, **not** frozen data (live data resolves at view time — D5/D9).

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `tenantId` | uuid | RLS |
| `artifactId` | uuid | FK → DashboardArtifact |
| `version` | int | monotonic per artifact (1, 2, 3…) |
| `layout` | Grid | grid geometry: ordered widget placements `{widgetId, x, y, w, h}` |
| `widgetIds` | uuid[] | Widgets present in this version |
| `timelineEventId` | uuid | FK → TimelineEvent (feature 001) — the `dashboard.version.created` event |
| `createdBy` | actor ref | |
| `createdAt` | timestamp | immutable |

**Validation**: `version` strictly increases; concurrent edits produce ordered versions (no lost
update — FR edge case). Retrieving any past version returns its layout + widget definitions
(replay, FR-018).

## Widget

One grid cell. Binds a typed widget **type** to the signed **module** that produces its data.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `tenantId` | uuid | RLS |
| `type` | WidgetType ref | from the fixed library (chart/table/logView/stat/timeline/…) |
| `title` | string | |
| `moduleId` | string | FK → ModuleManifest.moduleId — the signed WASM that produces this widget's data |
| `dataContractRef` | string | which WidgetType data contract the produced data is validated against |
| `refresh` | RefreshPolicy | `{ mode: 'poll' \| 'push', intervalSec?, signal? }` (D6) |
| `provenance` | Provenance | the module + the plugin calls that produced the last data (FR-013) |
| `lastResult` | ExecutionResult ref | last-good result (feeds the stale-with-error state, FR-015) |

**Validation**: `type` MUST be a library WidgetType (no freeform types); produced data MUST pass
`dataContractRef` before render (FR-011/012).

## WidgetType (library — reference data, not per-tenant)

A typed component in the fixed widget library. Owned by the platform, versionable.

| Field | Type | Notes |
|---|---|---|
| `type` | enum | `chart`, `table`, `logView`, `stat`, `timeline`, … |
| `dataContract` | Schema | the typed schema produced data must satisfy (zod/JSON-Schema) |
| `contractVersion` | semver | data contracts are versioned |
| `renderShell` | component ref | host-side React renderer (in `apps/web`) — the only thing that emits markup |

**Invariant**: the render shell is the **only** markup producer; modules never emit markup
(hybrid-canvas safety, FR-011, SC-005).

## ModuleManifest (signed — the security contract)

The signed binding produced by the build-time boundary (D3). Ported from the reference manifest.

| Field | Type | Notes |
|---|---|---|
| `moduleId` | string | stable id derived from `hash(widget-intent + tenant)` (reference pattern) |
| `hash` | string | `sha256:` of the WASM artifact — the runtime worker verifies this before instantiating |
| `scope` | Scope | see below — the ceiling the credential wall enforces |
| `exports` | string[] | the required export ABI actually present (validated at build) |
| `signedBy` | string | e.g. `build-farm/ed25519` or the Vault key ref (D4) |
| `createdAt` | timestamp | |
| `sig` | string | signature over the canonical manifest (everything except `sig`); registry refuses if invalid |

### Scope (embedded in ModuleManifest)

The declared authority a module is signed for. The wall denies anything outside it (default-deny).

| Field | Type | Notes |
|---|---|---|
| `tenantId` | uuid | MUST equal the verified session tenant at query time (cross-tenant → deny) |
| `sources` | string[] | allowed feature-002 plugin sources (e.g. `cloudwatch`, `datadog`) |
| `operations` | string[] | allowed read operations per source (feature-002 OperationDescriptors) |
| `resources` | string[] | allowed resource selectors (namespaces / log groups / metric names / entity ids) |

**Reconciliation with feature 002 (D5)**: `scope` constrains which `(source, operation, resource)`
plugin invocations the module may request — generalizing the reference's fixed CloudWatch catalog
to Landfall's raw-data plugins. Trusted tiers own the descriptor→invocation mapping.

## ExecutionRequest → ExecutionResult

One sandbox run of a widget's module.

**ExecutionRequest**

| Field | Type | Notes |
|---|---|---|
| `tenantId` | uuid | from the verified session (never code input) |
| `incidentId` | uuid | |
| `widgetId` | uuid | |
| `moduleId` | string | |
| `sessionRef` | token ref | the verified session the wall derives tenant + scope-checks against |
| `limits` | Limits | `{ cpuMs, wallMs, memoryBytes, maxOutputBytes }` — hard caps (FR-002) |
| `attempt` | int | which self-debug attempt this is |

**ExecutionResult**

| Field | Type | Notes |
|---|---|---|
| `outcome` | enum | `ok` \| `error` |
| `data?` | WidgetData | the produced, contract-validated data (on `ok`) |
| `error?` | StructuredError | `kind` ∈ {`build`, `import-denied`, `hash-mismatch`, `timeout`, `oom`, `output-too-large`, `runtime-throw`, `contract-invalid`, `scope-denied`}; message; feeds the self-debug loop |
| `pluginCalls` | PluginCall[] | each `(source, operation, params, fetchedAt, partial?)` — provenance (FR-013), reuses feature-002 RawResult metadata |
| `resourceUsage` | Usage | `{ cpuMs, wallMs, peakMemoryBytes, outputBytes }` — audited (FR-006) |
| `attempt` | int | |

## SelfDebugSession

The bounded retry loop for producing one widget (D8, FR-007..010).

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `tenantId` / `incidentId` / `widgetId` | uuid | |
| `maxAttempts` | int | hard bound |
| `totalBudget` | Budget | `{ cpuMs, wallMs }` across all attempts (FR-009) |
| `attempts` | Attempt[] | each `{ attempt, code (or code ref), result: ExecutionResult }` — full provenance (FR-010) |
| `finalOutcome` | enum | `produced` \| `gave-up` (with last error) |

## CodeGenerator (port — injected, not persisted)

The interface the engine drives to (re)generate a widget's code. Implemented by the Diagnosis
Agent later; **stubbed with a deterministic fixture generator** for tests/evals (SC-009).

```
generate(intent: WidgetIntent, priorError?: StructuredError): Promise<GeneratedCode>
```

- `WidgetIntent`: what the widget should show (type + the data question) — supplied by the agent
  layer (out of scope for this feature).
- `priorError`: the structured failure from the last attempt (drives self-debug).
- `GeneratedCode`: the source the build-pipeline compiles + validates + signs.

## DataProxy (port — → feature 002)

The engine's only data capability. Thin port over `@landfall/signals`:

```
invoke(session, moduleScope, descriptor): Promise<RawResult>   // read-only; enforces tenant + scope; returns RAW
```

## Reused entities (features 001/002)

- **Incident**, **TimelineEvent**, realtime channel, **audit** entry, tenancy/session — feature 001.
- **RawResult**, **PluginInvocation / OperationDescriptor**, the read-only **plugin registry +
  credential proxy** — feature 002 (`@landfall/signals`). The engine adds **no** new data sources.

## Entity relationships (summary)

```
Incident (001) ─1:1─ DashboardArtifact ─1:N─ DashboardVersion ──ref──> TimelineEvent (001)
                                       └─1:N─ Widget ──ref──> WidgetType (library)
                                                    └─ moduleId ──> ModuleManifest (signed) ── scope ──> (source,operation,resource) over @landfall/signals (002)
Widget ──produces──> ExecutionResult  (via SelfDebugSession over the CodeGenerator port; run in sandbox-worker)
```
