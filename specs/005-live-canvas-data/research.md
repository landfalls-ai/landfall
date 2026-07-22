# Research: Live Canvas Data (005)

Phase 0 technology & integration decisions. Grounded in the code map of features 002/003/004.

## D1 — Where does the "real CodeGenerator" live, and what does it generate?

**Decision**: Add a deterministic **template WAT generator** in `libs/dashboard-engine`
(`TemplateCodeGenerator implements CodeGenerator`), a parameterized generalization of the existing
`stub-generator.ts` `honestModule(name)`. It takes a `WidgetIntent` (+ resolved descriptor slots) and
emits `GeneratedCode { name, wat }` whose `build_query` writes the descriptor for the requested
source/operation/resource and whose `transform` applies the requested transform
(passthrough/clamp-negative/last-value/rate).

**Rationale**: The agent does NOT write WASM — it emits a *structured request* (widgetType, resource,
transform). The "code behind the widget" that must be validated+executed is the WAT the engine builds
from that request. `honestModule` already proves the shape works through the full
build→sign→execute→transform→validate pipeline (`eval.spec.ts`). Making it parameterized keeps the
generator deterministic and **jest-testable without the Strands ESM lib** (Constitution VII), and
keeps the security surface identical (same ABI, same allowlist).

**Alternatives rejected**: (a) LLM emits WAT directly — non-deterministic, unbounded, and the eval
could not be a stable regression; also a far larger injection surface. (b) A JS/TS widget executed
directly — bypasses the WASM sandbox and the whole point of feature-003's isolation.

## D2 — Agent request → engine intent mapping, and the operation-name mismatch

**Decision**: A plain-TS mapper `widget-request.ts` in the `dashboards` module converts the agent's
`add_widget` spec into `{ intent: WidgetIntent, scope: Scope, descriptor }`. Reconcile the operation
name: `codegen.mjs buildWidgetSpec` currently emits `getMetricStatistics`, but the engine ABI catalog
(`abi.ts`) knows `getMetricData`/`filterLogEvents`/`queryMetrics` and the CloudWatch plugin supports
all three. **Align the agent's `OP_FOR` map to `getMetricData` for chart/stat/table** (the operation
the engine + plugin agree on) and `filterLogEvents` for logView/timeline. Keep the mapping table in ONE
place (the mapper) so the agent's spec stays UI-level and the engine-facing names are derived.

**Rationale**: A single reconciliation point avoids drift; `getMetricData` is already what
`dashboards.engine.ts` scopes to and what the LocalStack harness seeds, so the canonical scenario
resolves real data. **Alternatives rejected**: teaching the ABI `getMetricStatistics` as a synonym —
adds catalog surface for no benefit and risks two names for one operation.

## D3 — How executed data reaches the canvas

**Decision**: Reuse the existing `GET /o/:slug/incidents/:incidentId/widgets/:widgetId/data` endpoint
(`DashboardsController` → `DashboardsService.getWidgetData` → `DashboardsEngine.renderWidget`). The web
`Widget` component, given a `widgetId` (+ type) from the lifecycle event, fetches executed data from
this endpoint and renders `shapeWidgetData`/`validateWidgetData` output. **Delete** the `SERIES`/`LOGS`
constants in `WarRoom.tsx`.

**Rationale**: The endpoint already executes the signed module through the credential wall and returns
contract-validated data or a handled error — exactly the "executed, per-viewer, no-fabrication"
guarantee. No new transport needed. **Alternatives rejected**: pushing executed data inside the
timeline event payload — would freeze data into the event (violates "resolve on demand at view time",
`artifact.ts:8-11`) and bloat the log; the endpoint resolves live per viewer instead.

## D4 — Live refresh mechanism

**Decision**: For the MVP, the web polls the widget-data endpoint on a **15s interval per rendered
widget** (configurable), independent of the 1s timeline poll. Off-interval refresh is triggered when a
new timeline event changes the incident's active window or a widget's data source (FR-007). The engine
already has `WidgetRefresher`/`startPolling` (`refresh/refresh.ts`) and stale-with-error semantics;
the server side stays pull-based (no new fan-out) since realtime already exists for events.

**Rationale**: Pull keeps per-viewer enforcement trivially correct (each viewer's fetch re-runs the
wall) and avoids caching stale cross-viewer data. 15s balances liveness vs. load on the proxied
sources. **Alternatives rejected**: server push of widget data over the realtime bus — would need
per-viewer scoping on the fan-out path (premature for single-agent MVP; revisit in 006).

## D5 — Overlapping refresh / consistency (FR-014)

**Decision**: The web guards each widget with an in-flight flag + a monotonically increasing request
token; only the latest resolved response is applied (drop stale). Server `renderWidget` is stateless
per call, so concurrency is a client-apply concern.

**Rationale**: Simple, correct, no server state. **Alternatives rejected**: server-side per-widget
locking — unnecessary for stateless render.

## D6 — Failure, no-data, and honesty (FR-004/006, US2)

**Decision**: Widget states are explicit: `pending` (requested, not yet executed) → `rendered` (data)
| `no-data` (valid empty result for the window) | `failed` (self-debug exhausted or execution error,
carries the error). The engine's `runSelfDebug` (bounded attempts, reused as-is) runs at build; a
build/execute error surfaces as `failed` with the reason. The web never substitutes `SERIES` on error.

**Rationale**: Matches the engine's existing `ExecutionResult { outcome:'ok'|... , error?, data? }` and
`getWidgetData` handled-error path. **Alternatives rejected**: silent fallback to placeholder (the
exact anti-behavior this feature removes).

## D7 — Testing strategy under the ESM↔CommonJS constraint

**Decision**: Keep the LLM agent behind `esm-loader`. Unit-test (jest) the **plain-TS** pieces: the
template generator (build→sign→execute→transform→validate on the CloudFront-5xx fault window, asserting
real series values, adversarial fixtures still rejected) and the request→intent mapper. Extend the
existing `dashboard-photo-data.integration-spec.ts` (LocalStack) to assert the agent-driven widget path
resolves live data and that lifecycle events land on the timeline with provenance. No jest test loads
Strands.

**Rationale**: This is the established pattern (`dashboards` engine is pure TS and already
jest/integration-tested; the agent is script-exercised). Preserves the green merge gate.
**Alternatives rejected**: `--experimental-vm-modules` jest run of the agent — brittle, and unnecessary
because the seam is plain TS by design.
