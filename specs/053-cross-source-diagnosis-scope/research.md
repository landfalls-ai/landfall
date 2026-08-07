# Research: Diagnosis Scope & Query Routing Follow Configured Sources

## R1 — Where does `ctx.scope` come from today, and does it differ live vs. fixture?

**Decision**: Only widen `ctx.scope` construction on the **live** data-source path
(`AppConfigService.diagnosisDataSource === 'live'`, wired in `buildLiveDataPorts`). The
fixture/demo path (`DIAGNOSIS_DATA_SOURCE` unset/`'fixture'`) keeps reading
`SCENARIO.ctx.scope` verbatim — it never contacts a real provider (`ports.data.query`
just indexes into the static `SCENARIO.data` object keyed by resource name), so there is
no organization-connection question to answer there at all. Widening it would be
pointless work with no observable effect and a needless drift point from the recorded
eval cassette.

**Rationale**: `apps/core-api/src/diagnosis/diagnosis.service.ts:100-112` shows the fork
plainly — `ctx` is built once from `SCENARIO.ctx.scope` regardless of mode, and `live`
(the `buildLiveDataPorts(...)` object) is only constructed, and only substituted for
`ports.data.query`/`ports.discover`, when live mode is on. The demo/eval scenario
(`dashboard-live-demo.integration-spec.ts`, `libs/diagnosis-agent/eval.mjs` +
`cassettes/cloudfront-5xx.json`) depends on exactly this constant, unconditionally, to
stay byte-reproducible.

**Alternatives considered**: Making `ctx.scope` conditional inside `scenario.mjs` itself
(reading configuration from within the pure agent-core module) — rejected because
`scenario.mjs`/`guards.mjs` are deliberately dependency-free (no Nest, no Prisma, no
signals client) so they can run under plain `node --test`; pulling in a tenant lookup
there would break that isolation for no benefit, since `diagnosis.service.ts` already
knows the tenant and already special-cases `live` vs. fixture at the one call site that
matters.

## R2 — How to compute the configured-source scope without a second hand-maintained list

**Decision**: Build `ctx.scope` for a live run from `SignalsService.listPlugins(tenantId)`
— the same per-organization capability listing `buildLiveDataPorts`'s existing `offers()`
helper already calls, and the same one the integrations page and `SignalsController`
already expose. `sources` = the returned plugins' `source` values; `operations` = the
union of every returned plugin's `OperationDescriptor.operation` names (each
`ConnectedPlugin` already carries its own `operations()` list — feature 002); the
canonical CloudFront-5xx `resources` list is kept as a base default so the existing
scenario resources stay valid the moment CloudWatch is among the configured sources
(additive, per FR-003), and is not otherwise restricted per-source (`resources` stays a
flat allow-list exactly as `guards.mjs`'s `isScopedResource`/`inScope` already treat it —
unchanged shape, per FR-007).

**Rationale**: `listPlugins()` is already the single per-tenant source of truth (feature
046, FR-033) — `apps/core-api/src/diagnosis/live-data.ts:83-91`'s `offers()` reads it,
`SignalsController.listPlugins` (`apps/core-api/src/signals/signals.controller.ts:49`)
reads it for the integrations page. Deriving `ctx.scope.sources`/`.operations` from it
satisfies SC-004/FR-009 structurally: a new plugin (Coralogix #277, Azure #278, GCP #279)
becomes reachable the moment it is registered and configured, because the scope-builder
never lists a source by name — it only ever asks the registry what is connected.

**Alternatives considered**: A second `CROSS_SOURCE_SCOPE` map, `{ datadog: {...},
coralogix: {...} }`, populated by hand per source — explicitly rejected by the story
itself ("Hardcoding a `datadog` branch next to the `cloudwatch` one would just move the
drift risk from #275's table to this one"); also rejected: deriving `operations` from a
fixed allow-list per source (same drift risk, and duplicates data the registry already
carries on `ConnectedPlugin.operations`).

## R3 — Making `query_metric`'s query port honor `i.source` without breaking existing non-agent callers

**Decision**: Extend `LIVE_RESOURCES` entries to each own their provider `source` (all
existing entries stay `'cloudwatch'` — no behavior change for them), and add a generic
fallback: when the requested `i.resource` is a known `LIVE_RESOURCES` key, resolve
exactly as today (ignoring/validating `i.source` against the key's own recorded source);
when it is **not** a known key, route generically — call
`signals.invoke(i.source, i.operation, i.params, tenant, incidentId)` directly using
what the model supplied via `query_metric`'s own `operation` field (already present on
the tool's `inputSchema`) and whatever param hints the discovery step surfaced, rather
than adding a second per-source resource-to-params map.

**Rationale**: Two existing callers — `chat-reaction.service.ts:182` and
`verification.service.ts:60` — call `buildLiveDataPorts(...).query(null, { resource })`
directly, **without a `source` field at all**, and only ever pass canonical
`LIVE_RESOURCES` keys (`resourceForQuestion()` in `reaction-events.ts:26-38` only ever
returns `cloudfront/5xxErrorRate` / `origin/p99` / `alb/HealthyHostCount` /
`cloudfront/CacheHitRate` / `deploy/changes` / `cloudfront/errorlogs`). Keeping the
known-key path source-implicit (defaulting to the key's own recorded `'cloudwatch'`
source) means both callers keep working with **zero changes**, satisfying FR-011 (the
CloudFront-5xx path stays byte-identical) without special-casing them.

**Alternatives considered**: Requiring every caller to pass `source` explicitly — rejected,
it would force edits to `chat-reaction.service.ts` and `verification.service.ts` for no
functional gain (they only ever address canonical CloudWatch resources today) and widens
this feature's blast radius past what the story asks for. A second hardcoded
`DATADOG_RESOURCES` map mirroring `LIVE_RESOURCES` — rejected per the story's explicit
preference for the generic `signals.invoke` route (avoids a second hand-maintained
resource table with the same drift risk as R2).

## R4 — Per-source operation vocabulary vs. the shared flat `scope.operations` list

**Finding (not a gate, a recorded constraint)**: `guards.mjs`'s `inScope`/`canDiscover`
check `ctx.scope.operations.includes(operation)` as one flat, source-independent list —
they do **not** cross-validate that a given operation is legal for a given source. Adding
Datadog's `queryMetrics`/`listLogs` to `ctx.scope.operations` (per R2) therefore also,
incidentally, makes those operation *names* nominally "in scope" if paired with
`'cloudwatch'` as the source — but such a pairing is harmless: `signals.invoke('cloudwatch',
'queryMetrics', ...)` fails inside the CloudWatch plugin (unknown operation) exactly the
way an already-existing mismatched pairing would, degrading gracefully per the registry's
FR-010 contract. This is pre-existing guard behavior, unchanged by this feature — recorded
here so it is not mistaken for a new gap introduced by R2.

## R5 — Testing approach

**Decision**: Extend the existing test suites rather than add new ones:
- `libs/diagnosis-agent/test/guards.test.mjs` (pure, `node --test`) — add cases with a
  multi-source `ctx.scope` (cloudwatch + datadog) proving `inScope`/`canDiscover` behave
  identically to today, just with a wider scope; no changes to guard logic itself.
- A new `apps/core-api/src/diagnosis/live-data.spec.ts` (or extend an existing signals
  test) — unit-level, mocking `SignalsService.listPlugins`/`.invoke`, asserting: (a) scope
  built from a Datadog-only org includes `datadog` and excludes `cloudwatch`; (b) a query
  for a Datadog resource calls `signals.invoke('datadog', ...)`, asserted on the mock's
  received arguments, not just the return shape (this is exactly what acceptance criterion
  3 on the story requires); (c) an unconfigured-source query/discovery attempt is denied
  before `signals.invoke` is ever called.
- `apps/core-api/test/integration/dashboard-live-demo.integration-spec.ts` — run
  unmodified; it is the regression oracle for FR-011/SC-003.
- A new structural test (SC-004) asserting the diagnosis scope-builder's source list is
  computed *from* `SignalsService.listPlugins`/`PluginRegistry` output and contains no
  literal per-source string other than the CloudWatch default-resources bootstrap —
  mirrors the existing feature-046 structural tests that assert no bespoke registry
  construction outside the DI-provided one.

**Rationale**: Matches Constitution Principle VII (scenarios double as evals; CI gates on
green) and the existing test-layout convention in this codebase (pure `node --test` for
the security-critical guard layer, Jest/Testcontainers for the Nest-wired layer).
