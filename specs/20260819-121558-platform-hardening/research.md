# Phase 0 Research: Platform Hardening (Config Validation, Tracing Wiring, Distributed Rate Limiting, CORS/Helmet)

Every decision below was verified by reading the live source in this worktree. Where the source
issues (#166/#167/#170/#171) or spec.md describe something that is **not** what the code actually
does, that is called out explicitly as a correction rather than carried forward. Six such
corrections are material enough to change what Phase 1 must design (R3, R4, R6, R8, R9, R15).

---

## R0: Scope re-confirmation (apps that exist, files that exist)

**Decision**: spec.md's scope correction holds. `/bin/ls apps` returns exactly
`core-api`, `docs`, `landing`, `marketing`, `sandbox-worker`, `web`. No `gateway`, no `billing`.
FR-019's "out of scope, app no longer exists" is correct.

**Finding, one addition spec.md does not mention**: there is a sixth app, `apps/docs` (the public
docs site, a Vite SPA). It is not named anywhere in spec.md. It matters only for Story 4: if the
docs site made runtime cross-origin calls to core-api it would need an allow-list entry. It does
not. Every `fetch(` hit under `apps/docs/src` is inside a displayed code sample string
(`apps/docs/src/pages/integrations/CloudwatchAlerts.tsx:128` is `await fetch('${API_URL}/triggers'`
in single quotes, i.e. documentation text, not an interpolated call), and `apps/marketing/src` /
`apps/landing/src` contain no `fetch(` or `VITE_API` reference at all. **No allow-list entry is
needed for docs/marketing/landing**, but Phase 1 should record this as a verified fact rather than
leave it unstated, because narrowing CORS is exactly the change that would silently break them.

**Also confirmed**: exactly one `app.enableCors(` and one `helmet(` call exist in the entire tree,
both in `apps/core-api/src/main.ts`. There is no second CORS surface to find.

---

## R1: `PORT` has two different live defaults, so a single schema default is wrong

**Decision**: Declare `PORT` in `config.schema.ts` as
`PORT: z.coerce.number().int().default(3001)` (matching the existing `SMTP_PORT`
/`CLI_REFRESH_TOKEN_TTL` style exactly: `z.coerce.number().int().default(N)`), expose it as
`get port(): number` on `AppConfigService`, **and** have each `main.ts` keep its own
service-specific fallback rather than assume the schema default is right for it.

**Finding (correction to FR-001's "a documented default", singular)**: `PORT` is read raw in two
places with **two different defaults**:

- `apps/core-api/src/main.ts:118` — `const port = process.env.PORT ?? 3001;`
- `apps/sandbox-worker/src/main.ts:22` — `const port = process.env.PORT ?? 3005;`

One shared schema key with one default cannot preserve both behaviours. If the schema defaults to
3001, `sandbox-worker` silently moves from 3005 to 3001 in every environment that does not set
`PORT` (local dev, CI, integration bootstrap). That is a behaviour change disguised as a
validation fix, and it is exactly the class of silent-default problem Story 1 exists to remove.

Two viable shapes for Phase 1 to choose between and record:
  (a) `PORT` optional in the schema (`z.coerce.number().int().optional()`), accessor returns
      `number | undefined`, each `main.ts` supplies its own literal fallback. Validation still
      catches `PORT=not-a-number` (coercion produces `NaN`, which `.int()` rejects) while
      preserving both current defaults byte-for-byte.
  (b) A single default plus a per-app override variable. Rejected as inventing a second config
      concept for one number.

(a) is recommended: it satisfies SC-001 ("fails at startup with a message identifying the
variable") without changing any live port.

**Mechanism note that makes this work at all**: `PORT` is read in `main.ts` **after**
`NestFactory.create(...)`, so `AppConfigService` is genuinely reachable there via
`app.get(AppConfigService)`. This is unlike R2's and R3's call sites. `PORT` is the one Story 1
item with an ordinary DI fix available.

**`.env.example` style to match** (verified, 116 lines): a `# Section` comment, then a
`# explanatory sentence`, then `KEY=value`, with intentionally-off keys left commented
(`.env.example:42` is literally `# OTEL_SDK_DISABLED=false`). `PORT`, `OTEL_TRACES_EXPORTER`,
`OTEL_METRICS_EXPORTER` and `MCP_GATEWAY_RATE_LIMIT` are all currently absent from the file.

---

## R2: The three feature-flag modules genuinely cannot use `AppConfigService`; the fix is the exported `validate()` free function

**Decision**: Replace the raw comparisons with a shared, module-composition-time helper that calls
`libs/config`'s already-exported `validate(process.env)` free function and reads the typed result,
rather than trying to reach `AppConfigService` (which is impossible at that moment) and rather than
leaving three independent `process.env` string comparisons.

**Finding**: All three reads are inside a `static register(): DynamicModule`, i.e. evaluated while
the module graph is being *built*, before any Nest injector exists:

- `apps/core-api/src/mcp-gateway/mcp-gateway.module.ts:41` — `const enabled = process.env.MCP_GATEWAY_ENABLED === 'true';`
- `apps/core-api/src/selfmon/selfmon.module.ts:29` — `const enabled = process.env.SELFMON_ENABLED === 'true';`
- `apps/core-api/src/tenant-idp/tenant-idp.module.ts:61` — `const enabled = process.env['TENANT_IDP_ENABLED'] === 'true';`

`AppConfigService` is `@Injectable()` and constructor-injects `ConfigService` (`app-config.service.ts:13`),
so it cannot be constructed at that point. **FR-002's own wording already anticipates this**
("while still resolving the flag during module composition (before Nest's DI container exists)"),
and the codebase has already written this reasoning down once:
`app-config.service.ts:382-390`'s `voiceAudio` docblock says outright that
"the module-level registration check reads `process.env.VOICE_AUDIO_ENABLED` directly (module
metadata is computed before DI exists)". So the current code is not an oversight; it is a
documented constraint.

**What is genuinely reachable**: `libs/config/src/config.schema.ts:388` exports
`export function validate(config: Record<string, unknown>): AppConfig` as a plain function with no
Nest dependency. `app-config.module.ts:21` passes it to `ConfigModule.forRoot({ validate })`, but
nothing prevents a second, direct call. So the honest fix for FR-002/SC-002 is:
`validate(process.env).MCP_GATEWAY_ENABLED === 'true'` behind one small shared helper, which
delivers the real benefits (the value is schema-validated, the key name is typo-checked by
TypeScript, and a bad value fails at boot) without pretending DI is available.

**Correction to Acceptance Scenario 2 and SC-002 as written**: the scenario says each module
"reads its already-existing `AppConfigService` accessor". That specific outcome is not
achievable, and the Independent Test's claim that it can then "be overridden through `ConfigModule`
in a test without mutating `process.env` directly" is also not achievable for these three modules:
`register()` runs before `ConfigModule` has done anything. Phase 1 should restate this as "reads
the validated schema result" and keep `process.env` mutation as the test mechanism for these three.
`AppConfigService.mcpGateway.enabled` / `.selfMonitoring.enabled` / `.tenantIdp.enabled` **do** all
exist and are correctly typed (`app-config.service.ts:214`, `:282`, `:473`); they are simply the
wrong tool for a `static register()`.

**Cost note**: `validate()` runs a full `configSchema.safeParse` over the whole env each call.
Three calls at boot is negligible, but a memoised single call is trivially cheaper and avoids three
separate throw sites producing three near-identical error dumps.

---

## R3: The OTEL "fixed enum" clarification does not survive contact with `telemetry.ts` (correction)

**Decision**: Declare `OTEL_SDK_DISABLED: z.string().default('false')` (matching the house
string-flag pattern used by `VOICE_AUDIO_ENABLED`, `SELFMON_ENABLED`, etc.) and
`OTEL_TRACES_EXPORTER: z.enum(['otlp', 'none']).default('otlp')`. For `OTEL_METRICS_EXPORTER`,
declare it with the same enum **but record in the plan that it has no functional effect today**,
or drop it from FR-004. Do **not** claim the enum "matches exactly the exporter names
`telemetry.ts`'s own conditional logic already branches on" without qualification, because that set
is not what the Clarifications session assumed.

**Finding, read line by line from `libs/observability/src/telemetry.ts`**:

1. `:22` — `String(process.env.OTEL_SDK_DISABLED ?? '').toLowerCase() === 'true'`. Standard
   string-flag idiom. Fine.
2. `:105` — the **only** branch on the traces exporter:
   `...(String(process.env.OTEL_TRACES_EXPORTER ?? '').toLowerCase() === 'none' ? {} : { traceExporter: new OTLPTraceExporter({...}) })`.
   There is exactly **one** recognised name: `none`. Every other value, including `otlp`,
   `console`, `zipkin`, empty, and a typo like `nome`, falls into the identical "install the OTLP
   HTTP exporter" branch. So the honest enum of values the code *distinguishes* is `{none, everything-else}`,
   not a list of exporter names.
3. `:127` — `OTEL_METRICS_EXPORTER` is read **once, only to compose a `diag.debug` string**
   (`metrics=${metricsOff ? 'none' : 'otlp'}`). The `NodeSDK` at `:87-122` is constructed with
   **no `metricReader` and no metrics exporter of any kind**. `OTEL_METRICS_EXPORTER` therefore has
   zero behavioural effect in this codebase today; its only observable output is a debug log line.
   Schema-ing it is defensible as documentation, but FR-004's "a documented default matching
   current behavior" is vacuous for this key and the plan should say so rather than imply the
   variable does something.
4. **A real hazard for FR-005**: in the `'none'` branch, `traceExporter` is simply omitted from the
   `NodeSDK` options, at which point **the OpenTelemetry SDK reads `OTEL_TRACES_EXPORTER` from
   `process.env` itself** to decide it should export nothing. The "no exporter" behaviour is
   therefore produced jointly by our branch *and* by the SDK's own env-var reading. Any Phase 1
   implementation that routes these through validated config **must not** delete, rewrite, or stop
   populating `process.env.OTEL_TRACES_EXPORTER`, or the SDK's own default (OTLP) reasserts itself
   and dev's exporter retry loop, closed deliberately in feature 040 T008, comes straight back.
   Reading the validated value is safe; normalising `process.env` is not.
5. **Live deployment reality**: `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl:98-99`
   sets `OTEL_TRACES_EXPORTER: "none"` and `OTEL_METRICS_EXPORTER: "none"` on **every** AWS
   environment. A schema enum that does not include `'none'` would fail boot on live dev
   immediately. `'none'` is not a theoretical value; it is the deployed one.
6. `OTEL_EXPORTER_OTLP_ENDPOINT` **is** already in the schema (`config.schema.ts:64`,
   `z.string().default('http://localhost:4318')`) with accessor
   `AppConfigService.otelExporterOtlpEndpoint` (`app-config.service.ts:73`), and `.env.example:40`
   documents it. `telemetry.ts:83` nonetheless re-reads `process.env.OTEL_EXPORTER_OTLP_ENDPOINT`
   against its own duplicated `DEFAULT_OTLP_ENDPOINT` constant (`:18`). This duplicate default is
   real drift and is worth closing under FR-005.

**Ordering constraint (verified, and it is the reason the whole story is shaped this way)**:
`initTelemetry(...)` is the **first statement of `bootstrap()`** in both apps
(`apps/core-api/src/main.ts:24`, `apps/sandbox-worker/src/main.ts:14`), before
`NestFactory.create`. It cannot use DI. But it **can** import `validate` from `@landfall/config`:
`libs/config/package.json` depends only on `@nestjs/common`, `@nestjs/config` and `zod`, and has
**no dependency on `@landfall/observability`**, so adding `observability -> config` is a clean,
acyclic new package edge. (`libs/observability/package.json` currently depends on `@landfall/persistence`
plus the OTel packages.) This is the mechanism FR-005 needs and it is available.

**Caution worth recording**: `OTEL_SDK_DISABLED` and `OTEL_TRACES_EXPORTER` are
OpenTelemetry-*specification* variables, not Landfall-invented ones. Constraining them to a
two-value enum makes any spec-legal value an operator has a right to set (`console`, `zipkin`,
`otlp/http`) a hard boot failure. That is exactly the Clarifications-chosen fail-loud posture, so it
is a deliberate trade rather than a bug, but the plan should state it as a trade.

---

## R4: `MCP_RATE_LIMIT` is decorator metadata, so FR-003 needs a different mechanism than "change where the constant reads from" (correction)

**Decision**: Make `McpThrottlerGuard` inject `AppConfigService` and override
`handleRequest(requestProps)` to substitute `limit` with `this.config.mcpGateway.rateLimit` before
delegating to `super.handleRequest(...)`. Keep `MCP_RATE_LIMIT` as the decorator's compile-time
placeholder, or delete the decorator's limit entirely once the guard supplies it.

**Finding**: `apps/core-api/src/mcp-gateway/mcp-throttle.guard.ts:14` is
`export const MCP_RATE_LIMIT = Number(process.env.MCP_GATEWAY_RATE_LIMIT ?? 60);` — a module-scope
constant evaluated **at import time**. It is not used inside the guard at all. Its three consumers
are **decorators** on the controller:

```
apps/core-api/src/mcp-gateway/mcp-gateway.controller.ts:319, :327, :335
  @Throttle({ default: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })
```

Decorator arguments are evaluated when the class is defined, so simply repointing the constant at
`AppConfigService` is impossible: there is no injector at class-definition time, which is the same
wall as R2. FR-003's "read live from `AppConfigService`'s `mcpGateway.rateLimit` accessor at the
time a request is evaluated" is the right *goal* but is not achievable by editing
`mcp-throttle.guard.ts:14`.

**Two supported escape hatches, both verified against the installed `@nestjs/throttler@6.5.0`**
(resolved at `node_modules/.pnpm/@nestjs+throttler@6.5.0_.../dist`):

1. `throttler-module-options.interface.d.ts:4` defines
   `type Resolvable<T> = T | ((context: ExecutionContext) => T | Promise<T>)`, and `limit`/`ttl` are
   `Resolvable<number>`. `throttler.guard.js` resolves them **per request**
   (`const limit = await this.resolveValue(context, routeOrClassLimit || namedThrottler.limit)`).
   So a function is legal in the decorator. The catch: the resolver receives only an
   `ExecutionContext`, from which `AppConfigService` is not directly obtainable, so this alone does
   not solve the DI half.
2. `throttler.guard.d.ts:18` declares `protected handleRequest(requestProps: ThrottlerRequest)`, and
   `throttler.guard.interface.d.ts` shows `ThrottlerRequest` carries an already-resolved
   `limit: number`. A subclass that injects `AppConfigService` (the base constructor is
   `(options, storageService, reflector)`; adding a fourth injected parameter is ordinary Nest) can
   override `handleRequest` and pass `{ ...requestProps, limit: this.config.mcpGateway.rateLimit }`
   to `super`. This is fully DI-driven, evaluated per request, and is the recommended shape.

`McpThrottlerGuard` is already DI-constructed: it is applied by class reference via
`@UseGuards(McpThrottlerGuard)` (`mcp-gateway.controller.ts:318, :326, :334`), which Nest
instantiates through the host module's injector, resolving its constructor dependencies from that
context. (It is deliberately **not** in `McpGatewayModule`'s `providers` array; verified against
`mcp-gateway.module.ts:48-58`. That is fine for an enhancer applied by type, and `AppConfigService`
is `@Global()` via `AppConfigModule`, so it resolves regardless.) Option 2 is therefore mechanically
reachable. Confirmed:
`mcp-throttle.guard.ts:18` really is `export class McpThrottlerGuard extends ThrottlerGuard` and
overrides only `getTracker`.

**Second-order finding worth recording**: because `ThrottlerGuard` is also registered globally
(`app.module.ts:158`, `{ provide: APP_GUARD, useClass: ThrottlerGuard }`), an MCP request is
evaluated **twice**: once by the global guard and once by `McpThrottlerGuard`, both against the
`default` named throttler and both picking up the route's `@Throttle` override, but under different
tracker keys (IP for the global guard, `mcp:<sub>` for the MCP guard). That is not double-counting
of a single budget, but it does mean each MCP request writes two storage entries. With an
in-memory store that is invisible; with a shared Redis store it becomes two round trips per request
on the connector's hot path. Phase 1 should size for that or scope the MCP guard to its own named
throttler.

---

## R5: FR-006's deferral is real, and `libs/diagnosis-agent` actively fights `process.env` snapshots

**Decision**: FR-006 (defer `BEDROCK_MODEL_ID`, `LANDFALL_AGENT_PROVIDER`, `OLLAMA_BASE_URL`,
`OLLAMA_MODEL`) is confirmed correct and should be kept as written.

**Finding**: `libs/diagnosis-agent/package.json` declares **no `@landfall/*` dependency at all**
(it is a standalone `.mjs` package loaded through an ESM loader). Its config surface is
`libs/diagnosis-agent/src/model.mjs`, which reads `process.env.LANDFALL_AGENT_PROVIDER` (`:18`),
`OLLAMA_MODEL` (`:22`), `OLLAMA_BASE_URL` (`:24`), `AWS_REGION` (`:47`) and `BEDROCK_MODEL_ID`
(`:48`) directly. There is no zod, no `@nestjs/config`, no import path to `libs/config`. Pulling
these into the shared schema is genuinely a separate piece of work, not a line change.

**Unflagged hazard found while verifying this**: `model.mjs:39-41` **deletes** three environment
variables at runtime:

```
delete process.env.AWS_ENDPOINT_URL;
delete process.env.AWS_ACCESS_KEY_ID;
delete process.env.AWS_SECRET_ACCESS_KEY;
```

This matters to Story 1 beyond FR-006: it proves `process.env` is **mutated in-process after boot**
in this codebase. Any design that assumes "read `process.env` late and get the boot-time value" is
unsafe. It is an additional argument for R2/R3's approach of validating once and reading the parsed
result, and Phase 1 should note it rather than discover it later.

---

## R6: `withSpan` has no attributes parameter, so FR-007/FR-008 are not expressible as written (correction)

**Decision**: Extend `withSpan` in `libs/observability/src/propagation.ts` to accept an optional
third argument, e.g.
`withSpan<T>(name: string, fn: () => Promise<T> | T, attributes?: Attributes): Promise<T>`, passed
into `tracer.startSpan(name, { attributes })`. The alternative (call
`trace.getActiveSpan()?.setAttributes({...})` from inside every `fn`) works but pushes OTel API
imports into `IncidentsService`/`DiagnosisService`, which is exactly the coupling the helper exists
to avoid.

**Finding**: the current signature (`propagation.ts:123`) is

```
export async function withSpan<T>(name: string, fn: () => Promise<T> | T): Promise<T>
```

It calls `tracer.startSpan(name)` with **no options object**. There is no way to attach
`incident.id` or `tenant.id` through it. FR-007 and FR-008 both require attributes
("carrying incident and tenant identifiers as span attributes"), and Acceptance Scenarios 1 and 2
restate it. As written, both requirements are unimplementable against the existing helper. This is
a small change but it must be in the plan, because both FRs read as pure call-site wiring today.

**Exports verified** (`libs/observability/src/index.ts:36-42`): `injectTraceContext`,
`extractTraceContext`, `tracedFetch`, `withSpan`, `TraceContextMiddleware`, all defined in
`propagation.ts` except the middleware.

**"Zero real call sites" confirmed independently**: a repo-wide grep for `withSpan|tracedFetch`
excluding `libs/observability/src` returns **no matches** in `apps/` or `libs/`. The issue's premise
is accurate.

---

## R7: There is no method named `append` on `IncidentsService`; there are four, and they nest

**Decision**: Wrap `appendEventInTx` (`incidents.service.ts:302`), not the public entry points.

**Finding**: the real shape (`apps/core-api/src/incidents/incidents.service.ts`):

- `:243 async appendEvent(slug, incidentId, dto, actor)` — public, human actor. Delegates.
- `:278 async appendSystemEvent(slug, incidentId, dto, actorId)` — public, system actor. Delegates.
- `:393 private async appendInternal(slug, incidentId, dto, actorType, actorId)` — resolves the org
  to a `tenantId` (`:400-401`), opens one `withTenant` transaction, then runs post-commit effects.
- `:302 async appendEventInTx(tx, tenantId, incidentId, dto, actorType, actorId)` — the actual
  insert + refold + outbox enqueue.

Neither the issue's "append" nor spec.md's "timeline-append path" names any of these exactly.

**Why `appendEventInTx` is the right seam**: it is the single point every append passes through,
**including** `PostgresContextDriver.append()`, which its own docblock (`:287-301`) records as
calling it directly to keep the CXI idempotency write in the same transaction. Wrapping
`appendInternal` instead would leave the entire context-driver path untraced. `appendEventInTx`
also has both attribute values already in hand as plain parameters (`tenantId`, `incidentId`), plus
`dto.type` and `actorType`, so no extra lookup is needed. Trade-off to record: the span then sits
**inside** a caller-owned transaction, so its duration measures the DB work rather than the whole
public operation. If Phase 1 wants both, two nested spans (one at `appendInternal`, one at
`appendEventInTx`) is the honest answer, but one span at `appendEventInTx` satisfies FR-007.

---

## R8: `startRun` is fire-and-forget, so wrapping it would time the wrong thing (correction)

**Decision**: Wrap the **inner async IIFE** inside `startRun`
(`apps/core-api/src/diagnosis/diagnosis.service.ts:278` `void (async () => {` through `:553` `})();`),
not the `startRun` method itself.

**Finding**: `:203 async startRun(slug, incidentId, _actor)` acquires the run-start lock, appends
`agent.run.started`, sets up the append queue, emits the initial widgets, then launches the real
investigation with `void (async () => { ... })()` and **returns immediately** at `:555`
(`return { status: 'started', incidentId };`). The actual run, including
`withDeadline(runInvestigation(...), this.config.diagnosisRunTimeoutMs, ...)` at `:533-541`, is
bounded by `DIAGNOSIS_RUN_TIMEOUT_MS` (default 120,000 ms per `config.schema.ts:150`) and can
legitimately last minutes.

A `withSpan('diagnosis.run', () => this.startRun(...))` would therefore produce a span measuring
only the lock acquisition and a couple of appends: a handful of milliseconds. It would look
successful even when the run it nominally covers times out or throws, because the IIFE's `catch`
(`:546-551`) swallows the error into an `agent.run.gaveup` timeline append and never propagates.
User Story 2's stated purpose ("an unusually slow or failed run is identifiable on a trace") would
be actively defeated.

Wrapping the IIFE body gets the real duration and lets `withSpan`'s error path record the failure,
since the `try` at `:279` is inside it. `tenantId` is resolved at `:280` inside the IIFE, so
attribute values are available without restructuring. Note this means the span's parent is the
HTTP request context only if the IIFE is started synchronously within it (it is), so context
propagation works, but the span will outlive its parent server span. That is normal and correct for
a background operation; worth one sentence in the plan so it is not later reported as a bug.

---

## R9: The issue names 7 fetch call sites; only 3 files (5 calls) are real, and one live site the issue never saw is missing (correction)

**Decision**: Scope FR-009 to the **three real files** below, and decide explicitly whether to add
the fourth, newer site the issue predates.

**Finding**: grepped each of the seven paths individually.

**Real bare global `fetch(` HTTP calls (in scope):**

| File | Line(s) | Shape |
|---|---|---|
| `apps/core-api/src/sso/keycloak-admin.service.ts` | 72, 79, 118 | `fetch(url, { method, headers, body })`; `:118`'s body is a `URLSearchParams` |
| `apps/core-api/src/selfmon/selfmon.service.ts` | 138 | `fetch(checked.url.toString(), { signal: AbortSignal.timeout(5_000), redirect: 'error' })` |
| `libs/self-monitoring/src/cert.ts` | 88 | `fetch(url, { signal: AbortSignal.timeout(CERT_TIMEOUT_MS), redirect: 'error' })` |

**Not real (false positives in the issue's list):**

- `libs/mcp-gateway/src/registration-policy.ts:27` — the string `fetch(` appears **only inside a
  code comment** illustrating a `javascript:fetch('https://evil/'+location.hash)` redirect attack.
  There is no `fetch` call anywhere in the file.
- `libs/dashboard-engine/src/proxy/signals-data-proxy.ts:36` — `async fetch(ctx: CallerContext, invocation: Invocation)`
  is a **method named `fetch`** implementing the `DataProxy` port. Not the global.
- `libs/dashboard-engine/src/ports/ports.ts:47` — `fetch(ctx, invocation): Promise<RawData>;` is an
  **interface method signature**. Not the global.
- `libs/dashboard-engine/src/host/host.ts:176` — `await this.deps.proxy.fetch(session, {...})`
  calls that port method. Not the global.

So the issue's list was assembled by a `fetch(` grep and four of its seven entries are grep
artifacts. SC-004's "100% of the bare-`fetch` call sites named in issue #167" should be restated
against the verified three, or it will be trivially satisfiable/unsatisfiable depending on
interpretation.

**One genuine site the issue does not name** (it postdates #167, added by the GitHub integration
feature): `apps/core-api/src/integrations/github-repo-mapping.service.ts:167`, a real
`await fetch(...)` against `GITHUB_API_BASE + '/installation/repositories?per_page=100'`. Phase 1 should
either include it (consistent with the story's intent) or record its exclusion; silently omitting
it would leave the newest outbound HTTP path the least traced. Related outbound GitHub calls in
`libs/integrations/src/github-app-auth.ts:128,:166` and `libs/integrations/src/github-adapter.ts:68`
go through an injected `f`/fetch implementation, so they are a different (and cleaner) pattern.

`libs/testing/src/containers.ts:303` also calls `fetch` but is test infrastructure and is out of
scope.

---

## R10: `tracedFetch` is call-shape compatible with all five sites, but is NOT assignable to `typeof fetch`

**Decision**: Convert the five call sites by direct substitution. Do **not** attempt to use
`tracedFetch` as a drop-in for the codebase's injected-`fetch` convention without a signature
widening.

**Finding**: `tracedFetch(url: string | URL, init: RequestInit = {})` (`propagation.ts:52`) spreads
`{ ...init, headers }` into the real `fetch`, so every option the five call sites use survives:
`method`, `headers`, `body` (string and `URLSearchParams`), `signal: AbortSignal.timeout(...)`, and
`redirect: 'error'`. All five sites pass a `string` or `URL` first argument. Direct substitution
works.

**The incompatibility**: several places use the pattern
`private readonly fetchImpl: typeof fetch = globalThis.fetch`
(`apps/sandbox-worker/src/sandbox/capability-token-proxy.ts:31`, `libs/signals/src/plugins/github/github.plugin.ts:239`,
`libs/integrations/src/github-adapter.ts:68`). `typeof fetch` is
`(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>`. `tracedFetch`'s first
parameter is `string | URL`, which is narrower, and `tsconfig.base.json:12` sets `"strict": true`
(so `strictFunctionTypes` is on and function-typed properties are checked contravariantly).
Assigning `tracedFetch` to a `typeof fetch` slot will not typecheck. If Phase 1 wants tracing on
those injected-fetch paths too, `tracedFetch`'s parameter must be widened to `RequestInfo | URL`
first. That is a separate, deliberate change, not part of FR-009.

**Package-edge check**: `libs/self-monitoring/package.json` currently depends on **`zod` only**.
Converting `cert.ts:88` adds a `self-monitoring -> observability` dependency.
`libs/observability/package.json` does not depend on `self-monitoring`, so the edge is acyclic and
legal. A lighter alternative exists and is worth recording: `fetchCertificate` is already bound as
an injectable value (`selfmon.module.ts:41`, `{ provide: SELFMON_CERT_FETCHER, useValue: fetchCertificate }`),
so tracing could be applied at the binding in core-api instead of inside the shared lib, keeping
`libs/self-monitoring` dependency-free.

---

## R11: `ThrottlerModule.forRoot([...])` today; the storage swap needs `forRootAsync` and a store this repo writes itself

**Decision**: Convert to
`ThrottlerModule.forRootAsync({ imports: [...], inject: [AppConfigService], useFactory: (cfg) => ({ throttlers: [{ ttl: 60000, limit: 300 }], storage: new RedisThrottlerStorage(cfg.redisUrl), skipIf: ... }) })`
with a small in-repo `ThrottlerStorage` implementation built on the existing `ioredis` dependency.
Do **not** add `@nestjs/throttler-storage-redis`.

**Finding**:

- Current call is `apps/core-api/src/app.module.ts:61` — `ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }])`,
  the array (v5/v6) form, **not** `forRootAsync`. The global guard is
  `app.module.ts:158` — `{ provide: APP_GUARD, useClass: ThrottlerGuard }`.
- `@nestjs/throttler-storage-redis` is **absent** from `package.json` (root), from
  `apps/core-api/package.json`, and from `pnpm-lock.yaml` (grep returns nothing). It would be a new
  dependency.
- `ioredis` **is** present: `apps/core-api/package.json:51` — `"ioredis": "^5.4.0"`.
  `@nestjs/throttler` is `apps/core-api/package.json:43` — `"^6.2.0"`, resolving to **6.5.0**
  installed. `helmet` is `apps/core-api/package.json:50` — `"^8.0.0"`.
- `AppConfigService.redisUrl` (`app-config.service.ts:27`) already exists and is what
  `RedisIoAdapter`, `SloBurnRateCache` and `SharedRateWindow` all use. A new storage must reuse it,
  not re-parse `REDIS_URL`.
- The interface to satisfy is tiny. `throttler-storage.interface.d.ts`:
  ```
  export interface ThrottlerStorage {
    increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string): Promise<ThrottlerStorageRecord>;
  }
  ```
  One method. `ThrottlerStorageRecord` is `{ totalHits, timeToExpire, isBlocked, timeToBlockExpire }`.
- `ThrottlerModuleOptions`'s object form accepts `storage?: ThrottlerStorage` alongside
  `throttlers: [...]` (`throttler-module-options.interface.d.ts:16-25`), so no provider override is
  needed; the storage is passed straight into the options object.

**Buy-vs-build note for the Constitution Check** (Principle: buy/adopt over build): the CNCF-first
principle points at adopting `@nestjs/throttler-storage-redis`. Against that: this repo already
owns two hand-written Redis coordination primitives using the identical idiom (R12), the interface
is a single method, and the package would bring its own connection lifecycle that does not match
the established lazy-connect pattern FR-014 explicitly mandates. Writing ~40 lines against the
existing `ioredis` dependency is the smaller, more consistent change. Phase 1 must record this
evaluation explicitly, since the constitution requires a plan proposing to build infra plumbing to
say what OSS was evaluated and why it was rejected.

---

## R12: `shared-rate-window.ts` and `slo-burn-rate.cache.ts` really are the same idiom (claim verified, provenance corrected)

**Decision**: FR-014 stands. Copy the idiom exactly.

**Finding**: the two files are structurally identical on every point FR-014 cares about.

| | `slo/slo-burn-rate.cache.ts` | `diagnosis/shared-rate-window.ts` |
|---|---|---|
| Class shape | `@Injectable() ... implements OnModuleDestroy` (`:51-52`) | same (`:58-59`) |
| Client field | `private client?: Redis;` (`:54`) | same (`:61`) |
| Construction | `constructor(private readonly config: AppConfigService)` (`:56`) | same (`:63`) |
| Lazy getter | `private get redis(): Redis { if (!this.client) { this.client = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 }); this.client.on('error', e => this.logger.warn(...)); } return this.client; }` (`:68-74`) | byte-for-byte equivalent (`:68-74`) |
| Teardown | `onModuleDestroy` -> `try { await this.client.quit(); } catch {}` (`:76-83`) | same (`:76-83`) |
| Failure posture | try/catch per operation, `logger.warn`, degrade rather than throw (`:91-95`, `:111-116`, `:145-150`) | try/catch, `logger.warn`, `return true` (admit) (`:102-105`) |

`shared-rate-window.ts:11-13` even names the other file as its model
("Mirrors this codebase's own established Redis idiom (SloBurnRateCache, ...)").

**Correction to the framing**: these are not "the same idiom established twice this week."
`SloBurnRateCache` is a feature-032 follow-up (its own header: "the shared, cross-instance store for
the LATEST burn-rate result per SLO (feature 032 follow-up)") and predates `SharedRateWindow`
(header: "feature 20260818-202035 (T002)") by a considerable margin. The idiom is *established and
then reused*, which is a stronger basis for FR-014 than "written twice recently", but the
provenance in the task framing was wrong.

**Detail FR-014 should inherit and spec.md does not mention**: `lazyConnect: true` exists
specifically so integration specs that never touch the feature do not leave an open Redis handle
(Jest exits non-zero on outlived handles). A throttler storage is touched by **every** request, so
this benefit does not apply to it in production, but it still matters for the many unit/integration
specs that boot `AppModule` and issue few or no HTTP requests. Keep `lazyConnect: true`.

---

## R13: Fail-open (FR-013) requires an explicit catch; nothing in the current stack provides it

**Decision**: Implement fail-open **inside** the new storage's `increment`, returning a
"not blocked" `ThrottlerStorageRecord` (e.g. `{ totalHits: 0, timeToExpire: ttl/1000, isBlocked: false, timeToBlockExpire: 0 }`)
and logging a warning, exactly mirroring `SharedRateWindow.tryAcquire`'s
`catch -> logger.warn -> return true`.

**Finding**: `throttler.guard.js`'s `handleRequest` does
`const { totalHits, ... } = await this.storageService.increment(key, ttl, limit, blockDuration, throttler.name);`
with **no try/catch**, and `canActivate` awaits `handleRequest` with no try/catch either. A storage
that rejects therefore propagates out of the guard and Nest turns it into a **500 on every
request**: not fail-open and not fail-closed (429), but a hard outage. With the default
`ThrottlerStorageService` (a plain in-memory `Map`) `increment` can never reject, which is why no
handling exists today.

This means FR-013 is not a policy toggle to configure; it is code that must be written, and it must
live in the storage rather than in a guard override, so that **both** the global `ThrottlerGuard`
and `McpThrottlerGuard` inherit it with no per-guard work. That also satisfies FR-012 exactly as
the issue claims.

Edge case from spec.md ("unreachable mid-request, not just at connect time") is satisfied by the
same catch: `ioredis` with `maxRetriesPerRequest: 2` rejects the pending command on either failure
mode, and both land in the same handler. The "first query after a cold start" edge case is also
satisfied: Redis `INCR`-family operations on a missing key create it, so no special-casing is
needed.

---

## R14: `McpThrottlerGuard` does inherit shared storage automatically (issue's claim verified)

**Decision**: No change needed to `McpThrottlerGuard` for FR-012 specifically.

**Finding**: `mcp-throttle.guard.ts:18` — `export class McpThrottlerGuard extends ThrottlerGuard`,
overriding only `getTracker` (`:19-33`). `ThrottlerGuard`'s constructor
(`throttler.guard.d.ts:14`) injects `(options, storageService, reflector)`, and the storage is
resolved from the `ThrottlerStorage` DI token, which `ThrottlerModule` binds from module options. A
subclass that does not declare its own constructor inherits that injection, so reconfiguring
`ThrottlerModule` reaches it with no edit. Issue #170's claim is accurate.

Note this interacts with R4: if FR-003's fix adds a constructor to `McpThrottlerGuard` to inject
`AppConfigService`, that constructor **must** re-declare and forward the three base parameters, or
storage injection silently breaks. This is the single most likely implementation mistake in Story 1
+ Story 3 combined, and Phase 1 should call it out.

---

## R15: A shared store hard-breaks two existing integration specs; FR-015 is not hypothetical (correction)

**Decision**: FR-015 must include replacing the two `drainThrottle` helpers, not merely "adjust
limits if needed."

**Finding**: two integration specs reach **into the in-memory storage's internals**:

```
apps/core-api/test/integration/mcp-connector.integration-spec.ts:55-58
function drainThrottle(app: INestApplication): void {
  const storage = app.get<ThrottlerStorageService>(ThrottlerStorage as never, { strict: false });
  storage.storage.clear();
}

apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts:61-64
function drainRouteThrottle(app: INestApplication): void { /* identical body */ }
```

`storage.storage` is a `Map<string, ThrottlerStorageOptions>` exposed only by
`ThrottlerStorageService` (`throttler.service.d.ts:8`). It is **not** part of the `ThrottlerStorage`
interface. A Redis-backed storage has no `.storage` Map, so both helpers throw
(`storage.storage is undefined`) the moment the swap lands. They are called at six sites
(`mcp-connector` lines 814, 1046, 1226; `opsgenie-ingest` lines 1172, 1369, 1504, 1617, 1810).

Both files document **why** they exist: the global 300/60s limit is keyed on the socket address, so
every supertest request in a file shares one bucket, and each file has grown past the budget, making
late-running blocks draw 429s "for reasons of file ORDER, not behavior" (issue #1162). That problem
gets **worse** with a shared store, because the bucket now also persists across separate test
processes and across CI runs against the same Redis.

Concrete options for Phase 1:
  (a) Give the storage a key namespace/prefix derived from a per-run value, and have the test
      helpers delete by prefix instead of clearing a Map. Also solves cross-run bleed.
  (b) Have the storage fall back to the in-memory `ThrottlerStorageService` when `NODE_ENV === 'test'`.
      Simplest, but then SC-005's two-instance shared-store integration test cannot run under the
      same switch, so it needs a deliberate carve-out.
  (a) is recommended; (b) needs an explicit exception for the SC-005 test.

Also relevant: the integration bootstrap does **not** disable throttling
(`apps/core-api/test/integration/bootstrap.ts:243-251` builds from `AppModule` via
`Test.createTestingModule` and `createNestApplication`), so there is no existing "tests bypass the
throttler" precedent to lean on. It does set `process.env.OTEL_SDK_DISABLED = 'true'`
(`bootstrap.ts:161`, `:360`), which is the established precedent for env-based test-mode gating and
is directly relevant to R3.

---

## R16: The health-probe exemption cannot use `@SkipThrottle()`, because the controller lives in a shared lib (correction)

**Decision**: Implement the probe exemption via `skipIf` in the `ThrottlerModule` options (the
object form accepts `skipIf?: (context: ExecutionContext) => boolean`), matching on the request path
(`/health/live`, `/health/ready`). Do not add a decorator to `HealthController`.

**Finding**: `/health/live` and `/health/ready` are routed by
`libs/observability/src/health/health.controller.ts:81-111` — `@Controller('health')` with
`@Get('live')` (`:95`) and `@Get('ready')` (`:104`). That controller is in
**`@landfall/observability`**, a shared library imported by **both** `core-api`
(`app.module.ts` -> `CoreApiHealthModule` -> `HealthModule.forRootAsync`) and `sandbox-worker`
(`apps/sandbox-worker/src/app.module.ts` imports `HealthModule` directly).

Adding `@SkipThrottle()` there would require `@nestjs/throttler` as a dependency of
`libs/observability` (whose `package.json` currently has `@nestjs/common`, `@nestjs/terminus`, the
OTel packages and `@landfall/persistence`) and would therefore pull the throttler into
`sandbox-worker`, which has no throttler at all (`apps/sandbox-worker/package.json` lists only
`@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express` and four `@landfall/*` workspace deps).
That is a real dependency-graph cost for a decorator that would be inert in one of the two
consumers.

`skipIf` is evaluated per throttler in `throttler.guard.js`'s `canActivate`
(`if (skip || skipIf?.(context)) { continues.push(true); continue; }`), applies to the global guard
without touching any controller, and lives in the same `forRootAsync` factory FR-011 already
requires. It is strictly less invasive.

Note the exemption is genuinely worth having on its own merits: the readiness probe is configured
with three real dependency checks (`apps/core-api/src/health/core-api-health.module.ts`: Postgres,
Redis, NATS), so it is a real, frequently-polled endpoint, and the default tracker is the socket
address, meaning a single load balancer or kubelet source address would otherwise share one 300/60s
bucket with everything else arriving from it.

---

## R17: The CORS allow-list source is `WEB_BASE_URL`; `PUBLIC_BASE_URL` is the API's own origin

**Decision**: Build the allow-list primarily from `AppConfigService.webBaseUrl`, include
`publicBaseUrl` as the API's own origin (for same-host callers such as the Swagger UI the API itself
serves), normalise both to bare origins, and allow requests with **no** `Origin` header through, per
FR-016 and the spec's edge case.

**Finding, verified rather than trusted**: both variables exist in the schema with string defaults
(`config.schema.ts:67-68` — `PUBLIC_BASE_URL: z.string().default('http://localhost:3000')`,
`WEB_BASE_URL: z.string().default('http://localhost:5173')`) and both have accessors
(`app-config.service.ts:77` `get publicBaseUrl(): string`, `:81` `get webBaseUrl(): string`). The
issue's and spec's assumption is correct on existence.

**But their meanings are not interchangeable**, which the phrase "built from
`WEB_BASE_URL`/`PUBLIC_BASE_URL`" obscures. Read from the ~25 live usages:

- `publicBaseUrl` is **the API's own public base**: it builds SCIM endpoint URLs
  (`scim.service.ts:693`), Keycloak/OIDC callback URLs (`keycloak-auth.service.ts:87`,
  `tenant-auth.service.ts:84`), MCP OAuth resource URLs (`mcp-gateway.service.ts:87,:118`,
  `oauth-provider.ts:118`), and incident share links (`edge-share.service.ts:87`).
- `webBaseUrl` is **the SPA's base**: password-reset links (`password-reset.service.ts:53`),
  post-SSO redirects (`tenant-auth.controller.ts:107`, `keycloak-auth.controller.ts:61`), war-room
  deep links (`triggers.service.ts:406`, `pagerduty.service.ts:338`, `selfmon.service.ts:395`).

Live dev confirms the split: `deploy/aws/envs/dev/main.tf:206-207` sets
`PUBLIC_BASE_URL = "https://api-dev.landfalls.ai"` and `WEB_BASE_URL = "https://dev.landfalls.ai"`.
So `PUBLIC_BASE_URL` is the API host itself, which a browser would essentially never send as a
cross-origin `Origin`. Including it is harmless and defensible (it covers the API-hosted OpenAPI UI,
which `main.ts:94`'s `setupOpenApi(app)` mounts when `OPENAPI_DOCS_ENABLED=true`), but the plan
should say *why* it is included rather than imply the two are parallel front-end origins.

Local dev note that must not be lost: default `WEB_BASE_URL` is `http://localhost:5173` (Vite), and
Vite silently increments the port when 5173 is taken. A strict single-origin allow-list will break
a developer running on 5174. Phase 1 should decide deliberately (comma-separated list support, or a
localhost carve-out for `NODE_ENV !== 'production'`) rather than discover it on first run.

---

## R18: The Socket.IO CORS fix belongs in `RedisIoAdapter.createIOServer`, not the gateway decorator

**Decision**: Set the allow-list in `RedisIoAdapter.createIOServer(port, options)` by merging it
into `options.cors` before calling `super.createIOServer(...)`. Leave (or simplify) the decorator.

**Finding**: the current config is
`apps/core-api/src/realtime/realtime.gateway.ts:64-67`:

```
@WebSocketGateway({
  namespace: '/realtime',
  cors: { origin: true },
})
```

That is a **decorator argument**, evaluated at class-definition time, so it has the same DI wall as
R2 and R4: `AppConfigService` cannot be read there. (`RealtimeGateway` *does* inject
`AppConfigService` at `:75`, but only for its constructor body, long after the decorator ran.)

`apps/core-api/src/realtime/redis-io.adapter.ts` already provides the seam:
- `:30` — `constructor(private readonly app: INestApplicationContext)`.
- `:40` — `const config = this.app.get(AppConfigService);` inside `connectToRedis()`, proving
  `AppConfigService` is reachable from the adapter.
- `:52-58` — `override createIOServer(port: number, options?: ServerOptions): Server` already exists
  and already post-processes the server.

Nest merges the gateway decorator's options into the options passed to `createIOServer`, so setting
`options.cors` there before `super` wins.

**Testability bonus, and the reason this placement is strictly better**: the integration bootstrap
never runs `main.ts`, so `app.enableCors(...)` and `helmet(...)` are **not** exercised by any
existing test (`apps/core-api/test/integration/bootstrap.ts:243-251` builds the app from
`AppModule`). But it **does** construct the adapter for the realtime tests
(`bootstrap.ts:314-324`: `const { RedisIoAdapter } = ...; const adapter = new RedisIoAdapter(app); app.useWebSocketAdapter(adapter);`).
Putting the WS allow-list in the adapter makes FR-017 reachable by the existing multi-instance
realtime integration test, whereas putting it in the decorator makes it reachable by nothing.

For FR-016 (REST), the same testability gap means Phase 1 should extract the allow-list itself into
a **pure exported function** (e.g. `buildCorsOrigins(config): string[]` or a
`CorsOptions['origin']` callback factory) that a unit test can assert directly, since `main.ts`
itself is untested by construction.

---

## R19: `sandbox-worker` has no helmet at all, and must not copy core-api's relaxed options

**Decision**: Add `helmet` to `apps/sandbox-worker/package.json` and apply it in
`apps/sandbox-worker/src/main.ts` with **default** options, not core-api's relaxations.

**Finding**:
- `apps/sandbox-worker/src/main.ts` is 27 lines and contains no `helmet` import, no `app.use`, and
  no `enableCors`. Confirmed: a repo-wide grep for `helmet(` returns exactly one hit,
  `apps/core-api/src/main.ts:80`.
- `apps/sandbox-worker/package.json` dependencies are `@nestjs/common`, `@nestjs/core`,
  `@nestjs/platform-express`, `@landfall/config`, `@landfall/dashboard-engine`,
  `@landfall/observability`, `@landfall/signals`. **No `helmet`.** It must be added.
  `helmet` is not in the root `package.json` either; it is declared only at
  `apps/core-api/package.json:50` (`^8.0.0`), so the sandbox-worker entry should pin the same range.
- core-api's current options (`main.ts:79-84`) are
  `helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false })`, and the comment
  above them (`:74-78`) explains exactly why: core-api serves a cross-origin SPA and a Socket.IO
  gateway, so CSP would block the Socket.IO client and CORP must stay open for cross-origin XHR/WS.
  **Neither reason applies to `sandbox-worker`**, whose only controller is
  `apps/sandbox-worker/src/sandbox/sandbox.controller.ts` plus the shared health routes. Copying the
  relaxations would ship a weaker posture than default for no reason. FR-018's "adapted as
  appropriate for a service with no browser-facing HTML/CSP needs of its own" is correct, and the
  correct adaptation is **fewer** relaxations, not the same ones.

---

## R20: What this pass deliberately does not do (FR-010's honest-gaps requirement)

**Decision**: Record these as follow-ups in plan.md rather than expanding scope.

**Verified state of each named gap:**
- `LoggerModule` and `STRUCTURED_LOGGER` are exported (`libs/observability/src/index.ts:30`) and
  `TraceContextMiddleware` at `:42`. A grep for `withSpan|tracedFetch` outside the lib returns
  nothing, so the tracing helpers really are dead exports today; the logger/middleware disposition
  is a separate question this pass does not settle.
- Full span coverage of `DashboardsEngine` / `McpGatewayController` / `SloEvaluatorService` is out of
  scope per FR-010.
- FR-006's diagnosis-agent config surface: see R5.
- The MCP/SNS fail-closed differentiation: deferred per spec.md's Clarifications and Assumptions.
- `apps/core-api/src/integrations/github-repo-mapping.service.ts:167`'s untraced `fetch`: newly
  surfaced by this research (R9); include or explicitly defer.
- `tracedFetch`'s incompatibility with the `typeof fetch` injected-fetch convention (R10): affects
  `capability-token-proxy.ts`, `github.plugin.ts`, `github-adapter.ts`. Not fixed here.
- `apps/docs` / `apps/marketing` / `apps/landing` make no runtime API calls today (R0), so the
  narrowed allow-list does not cover them. If any of them later calls the API, the allow-list must
  grow with it.

---

## Summary of corrections to spec.md / the source issues

| # | Where | Correction |
|---|---|---|
| R1 | FR-001 | `PORT` has **two** live defaults (3001 core-api, 3005 sandbox-worker); one shared schema default silently moves sandbox-worker's port. |
| R2 | FR-002, AS-2, SC-002, Independent Test | The three modules cannot reach `AppConfigService` at `static register()` time. The achievable fix is the exported `validate()` free function, and the "override through `ConfigModule` in a test" mechanism does not apply to them. |
| R3 | Clarifications Q3, FR-004 | `telemetry.ts` recognises exactly one exporter value, `'none'`; `OTEL_METRICS_EXPORTER` has **no functional effect at all** (no metric reader is configured, it only feeds a debug log). Live AWS sets both to `none`. The implementation must not stop `process.env` carrying these to the SDK. |
| R4 | FR-003 | `MCP_RATE_LIMIT` is consumed by `@Throttle(...)` **decorator metadata** at import time, not by the guard. Repointing the constant cannot make it live; the fix is a `handleRequest` override on the DI-constructed guard. |
| R6 | FR-007, FR-008 | `withSpan(name, fn)` accepts **no attributes**; both FRs are unimplementable until the helper is extended. |
| R7 | FR-007 | There is no `IncidentsService.append()`. Four methods nest; `appendEventInTx` is the only seam that also covers the CXI context-driver path. |
| R8 | FR-008 | `startRun` is fire-and-forget and returns in milliseconds; wrapping it would produce a span that measures setup and reports success on a failed run. Wrap the inner IIFE. |
| R9 | FR-009, SC-004 | 4 of the 7 named "fetch call sites" are grep artifacts (a code comment and three port methods named `fetch`). 3 files / 5 real calls remain, plus one newer real site the issue predates. |
| R12 | FR-014 | The two Redis precedents genuinely share one idiom, but they were not both "established this week": `SloBurnRateCache` is a feature-032 follow-up that `SharedRateWindow` explicitly copied. |
| R13 | FR-013 | Fail-open is not configuration; `ThrottlerGuard` has no try/catch around `storage.increment`, so an unhandled Redis error is a **500 on every request**, not a 429 and not an allow. |
| R15 | FR-015, SC-008 | Two integration specs call `storage.storage.clear()` on the in-memory `ThrottlerStorageService` at six sites. A Redis storage has no such Map, so this is a **hard break**, not a limits-tuning risk. |
| R16 | Clarifications Q2 | `@SkipThrottle()` cannot be used: `HealthController` lives in `libs/observability`, shared with `sandbox-worker`, which has no throttler dependency. Use `skipIf` in the module options. |
| R17 | FR-016 | `PUBLIC_BASE_URL` is the **API's own** origin, not a second front-end origin. Also: default `WEB_BASE_URL` is Vite's `:5173`, which increments when taken. |
| R18 | FR-017 | The `@WebSocketGateway({cors})` decorator cannot read config; `RedisIoAdapter.createIOServer` can, and is the only one of the two that any existing test exercises. |
| R19 | FR-018 | `helmet` is **not** a dependency of `apps/sandbox-worker` and must be added. core-api's CSP/CORP relaxations are SPA/Socket.IO-specific and must **not** be copied. |
| R0 | scope | A sixth app exists (`apps/docs`) that spec.md never names. Verified it makes no runtime API calls, so no allow-list entry is required. |

---

## Senior Design Review Corrections (Opus, 2026-08-19)

The constitution v1.3.0-mandated senior design review (a separate, more capable model instructed
to verify this plan's reuse/mechanism claims against live source, not just internal consistency)
found 5 must-fix, 6 should-fix, and 6 nit findings against the draft of spec.md/plan.md/
data-model.md/contracts/*.md that existed at that point. All 17 are resolved directly in
spec.md/plan.md/data-model.md/contracts/*.md/quickstart.md; this section is the historical record
of what was found and independently re-verified, kept alongside R0–R20 rather than folded silently
into them, since these are corrections to *this plan's own design*, not to the original GitHub
issues' text.

Notably, the reviewer independently re-verified roughly 25 of R0–R20's own file:line citations by
reading those files itself and found them accurate — R0, R1, R3, R4's decorator sites, R6, R7, R9,
R11, R12, R14's class shape, R16, R17, R18, and R19 all held up under a second, skeptical read. The
17 findings below are a different class of error: three contradicted the *installed packages'
actual runtime behavior* rather than this codebase's own source (`@nestjs/config`'s
`ConfigService.get` snapshot semantics, `@nestjs/throttler`'s global-guard/decorator interaction,
and Jest-plus-shared-Redis test isolation), and one contradicted the exact control flow of the code
it proposed wrapping (the diagnosis IIFE's error-swallowing catch).

### §1 (must-fix) — `AppConfigService` is boot-frozen, not live-mutable

**What was claimed**: FR-003/AS-3/SC-002 (pre-review) said the MCP rate limit would be "resolved
live, per request... verifiable by an integration test that changes the configured limit and
observes the guard enforce the new value without a process restart."

**What's actually true**: `libs/config/src/app-config.service.ts:15` calls
`this.config.get(key, { infer: true })`. In the installed `@nestjs/config@4.0.4`,
`ConfigService.get` (`dist/config.service.js:99-119`) resolves via `getFromInternalConfig` →
`getFromValidatedEnv` (`:170-173`, reading `internalConfig[VALIDATED_ENV_PROPNAME]` — the object
zod produced **once at boot**) → only then `process.env`. Because this repo uses `validate` (not
`load`) at `app-config.module.ts:21`, every `AppConfigService` accessor returns the boot-time
snapshot; `process.env` is never consulted for a key the schema declares.

**Resolution**: FR-003/AS-3/SC-002 restated to the real, achievable benefit — the limit is now
schema-validated and DI-testable, not that it becomes live-mutable. The only seam that could make it
mutable (`ConfigService.set(...)`, which writes `internalConfig` ahead of the validated-env
snapshot in read order) is noted as available but out of scope for this pass.

### §2 (must-fix) — The global `ThrottlerGuard` double-enforces the MCP routes' stale decorator constant

**What was claimed**: research.md's original R4 "second-order finding" framed the two-guard
situation on MCP routes as a cost of *two Redis round trips per request* — a performance note, not
a correctness one.

**What's actually true**: `app.module.ts:158` registers `ThrottlerGuard` globally via `APP_GUARD`.
`throttler.guard.js`'s `canActivate` reads route metadata via
`this.reflector.getAllAndOverride(...)`, so the **global** guard also picks up
`mcp-gateway.controller.ts:319, :327, :335`'s `@Throttle({ default: { limit: MCP_RATE_LIMIT, ttl:
MCP_RATE_TTL_MS } })` — the same unvalidated, import-time-frozen constant FR-003 exists to stop
relying on — keyed by `req.ip` rather than by MCP subject. The effective limit on an MCP route
becomes `min(stale-constant-per-IP, live-config-per-subject)`: any *increase* to
`MCP_GATEWAY_RATE_LIMIT` via config is invisible, because the global guard still blocks at the old
number first.

**Resolution**: new FR-003a — the MCP routes get their own named throttler (distinct from
`default`) and are exempted from the global default throttler via a `@SkipThrottle({ default: true
})`-equivalent, so `McpThrottlerGuard` becomes the only guard enforcing a limit on them.
`mcp-gateway.controller.ts` added to plan.md's Project Structure (it was absent from the original
file list despite being the file FR-003's own fix requires touching).

### §3 (must-fix) — The test-isolation discriminator was the wrong granularity

**What was claimed**: FR-015 (pre-review) and contracts/throttler-storage.md §4 scoped the shared
store's test-isolation fix to "a per-test-run key prefix," framed as solving bleed "between separate
CI runs."

**What's actually true**: there are ~48 route-level `@Throttle` decorators across
`apps/core-api/src`, keyed by socket address. `apps/core-api/src/auth/auth.controller.ts:32`
throttles `POST /auth/register` at 5 requests per 15 minutes. `apps/core-api/test/integration/
flows.ts:23`'s `onboardUser` helper posts to exactly that route, and roughly 85 integration spec
files call `onboardUser`. Each file boots its own Nest app today, so each gets an independent
budget from the in-memory `Map`. A **per-run** prefix would merge all 85 files into one shared
`AuthController-register` key — the 6th registration call anywhere in the entire suite 429s, and
`onboardUser` throws for every file after it. This is a suite-wide regression, not a two-file
tuning risk, and gets the blast radius backwards from what "bleed between CI runs" suggests.

**Resolution**: FR-015/SC-008/contracts/throttler-storage.md corrected to a **per-booted-application-
instance** discriminator — generated once inside the storage's own constructor (e.g. `randomUUID()`
at instantiation), not derived from `process.pid` (Jest reuses one worker process across many spec
files) or any run-level value. The SC-005 multi-instance test explicitly overrides this default by
constructing both its instances' storage with the same explicit prefix, rather than relying on (or
being defeated by) the default per-instance isolation.

### §4 (must-fix) — Wrapping the diagnosis IIFE alone does not let a failed run be recorded as failed

**What was claimed**: R8's original recommendation — wrap the inner IIFE body, not `startRun`
itself — was correct about *duration*, and claimed this "lets `withSpan`'s error path record the
failure, since the `try` at `:279` is inside it."

**What's actually true**: `apps/core-api/src/diagnosis/diagnosis.service.ts:278-279` opens
`void (async () => { try {`, and `:546-551`'s `catch (e)` logs, sets `status.phase = 'gave up'`,
appends `agent.run.gaveup` to the timeline, and emits status — it does **not** rethrow.
`libs/observability/src/propagation.ts:123-145`'s `withSpan` only marks a span errored from its
*own* catch, which only fires if the wrapped `fn` rejects. Because the diagnosis IIFE's catch
swallows rather than rethrows, `withSpan`'s catch is never reached — a run that times out or throws
produces a span that is long (correct duration, R8's actual contribution) but **always marked OK**,
which is the exact defect R8 correctly diagnosed in the *alternative* it rejected (wrapping
`startRun` itself), reintroduced by its own replacement.

**Resolution**: FR-008 corrected to require both changes together — wrap the IIFE body for duration,
AND have the existing `:546` catch explicitly call `trace.getActiveSpan()?.recordException(e)` +
`setStatus({ code: SpanStatusCode.ERROR, message: e.message })` before it swallows the error into
the timeline append. Neither change alone satisfies the story's own stated purpose.

### §5 (must-fix) — `McpThrottlerGuard`'s new constructor needs exact parameter-decorator re-application

**What was claimed**: R14's original note said a new constructor "must re-declare and forward the
three base parameters, or storage injection silently breaks" — framed as a storage-specific,
silent-failure risk.

**What's actually true**: `@nestjs/throttler`'s `@InjectThrottlerOptions()`/
`@InjectThrottlerStorage()` are parameter decorators recorded against the **base class
constructor**. A subclass declaring its own constructor gets its own `design:paramtypes` with none
of that inherited metadata — `ThrottlerModuleOptions` is a type-only union and `ThrottlerStorage` is
a `unique symbol` token, neither resolvable as a runtime type on its own. The actual failure mode is
a hard boot-time error (`Nest can't resolve dependencies of McpThrottlerGuard (?, ?, Reflector,
AppConfigService)`), not a silent one, and it blocks boot entirely — not just storage.

Verified separately as safe while investigating this: `handleRequest` receives `getTracker` already
bound inside its `requestProps` argument (`ThrottlerGuard.onModuleInit` binds
`this.getTracker.bind(this)`), so spreading `{ ...requestProps, limit }` into
`super.handleRequest(...)` does not disturb `McpThrottlerGuard`'s existing `getTracker` override —
the two overrides are independent and this part of the original design was sound.

**Resolution**: FR-003 and contracts/throttler-storage.md now state the exact required constructor
shape (`@InjectThrottlerOptions()`, `@InjectThrottlerStorage()`, `Reflector`, then
`AppConfigService`, forwarding the first three to `super()`).

### §6 (should-fix) — R2's ordering claim was backwards, though the chosen mechanism still works

**What was claimed**: R2 said "`register()` runs before `ConfigModule` has done anything, in tests
as much as in production."

**What's actually true**: `@nestjs/config@4.0.4`'s `ConfigModule.static async forRoot(options)`
synchronously (before its first `await`) loads `.env`, calls `options.validate(config)`, and calls
`assignVariablesToProcess(validatedConfig)` — writing every validated key and schema default into
`process.env` for keys not already present. `AppConfigModule.forRoot()` is placed first in
`app.module.ts:53`'s `imports` array, ahead of the three `register()` calls. So `ConfigModule` has,
in fact, already run — including writing defaults back into `process.env` — by the time the three
feature-flag modules are evaluated.

**Why the mechanism still works despite the wrong reasoning**: the achievable benefit of routing
through `validate()` was never "values wouldn't otherwise be validated" (they already are, via
`forRoot`'s own `validate` call, which runs first and would throw before `register()` is ever
reached) — it's TypeScript key-name typo-safety and a strongly-typed return, on top of validation
that was already happening either way.

**Resolution**: this ordering is now recorded as a load-bearing invariant — `AppConfigModule.forRoot()`
must stay the first import in `AppModule`, or `.env`-only flag values (not already in the OS
environment) would stop reaching these three modules' raw `process.env` reads. Not a note that
changes the implementation, but one that would have misled a future contributor "fixing" the import
order without understanding why it matters.

### §7 (should-fix) — Two missing dependency-edge files, and a self-contradiction on `cert.ts`

**What was found**: `libs/observability/package.json` (currently `@nestjs/common`, `@nestjs/terminus`,
the OTel packages, `@landfall/persistence` — no `@landfall/config`) gains a dependency the moment
`telemetry.ts` imports `validate` (FR-005). `libs/self-monitoring/package.json` (currently `zod`
only) gains `@landfall/observability` the moment `cert.ts:88` uses `tracedFetch` (FR-009). Neither
file was in plan.md's Project Structure. Separately, plan.md listed `cert.ts` as edited **and**
annotated it "(via the existing injectable binding)" — R10's *alternative* mechanism, which avoids
editing `cert.ts` at all by wrapping the binding site in `selfmon.module.ts` instead. The plan
contradicted itself on which of the two it meant.

**Resolution**: both `package.json` files added to plan.md's Project Structure. The plan commits to
the direct-edit approach (not the binding-site wrapper) — wrapping at the binding site would mean
reimplementing `cert.ts`'s timeout/redirect-error behavior a second time outside the file that owns
it, for the sole purpose of avoiding one small, acyclic, already-legal dependency edge.

### §8 (should-fix) — A second `ThrottlerGuard` subclass was never mentioned

**What was found**: `apps/core-api/src/edge/session-throttle.guard.ts:30`'s `SessionThrottlerGuard`
(`export class SessionThrottlerGuard extends ThrottlerGuard`, used at
`apps/core-api/src/edge/declared-intent.controller.ts:59`) has the identical "overrides only
`getTracker`" shape `McpThrottlerGuard` had before this feature's FR-003 change. FR-012 and the
original R14 enumerated only `McpThrottlerGuard`.

**Resolution**: `SessionThrottlerGuard` noted in FR-012 and Project Structure. It requires no code
change — it inherits the shared storage and fail-open behavior automatically, same as
`McpThrottlerGuard` would if FR-003 weren't separately adding a `handleRequest` override to it — but
this is now a verified, stated fact rather than an unstated one.

### §9 (should-fix) — Fixed-window vs. sliding-window semantics were overstated as equivalent

**What was claimed**: contracts/throttler-storage.md §1 (pre-review) said the new storage returns
state "exactly as the default in-memory implementation does semantically (just shared across
processes)."

**What's actually true**: `throttler.service.js`'s default is a **per-hit sliding window** — each
hit schedules its own `setTimeout(ttl)` decrement, so budget recovers gradually and a burst crossing
a window boundary is capped near `limit`. A naive `INCR` + `PEXPIRE` implementation is a **fixed
window** — a client can send close to `2× limit` requests spanning a boundary, and the two
integration spec files' burst-tolerance comments were tuned against the old sliding-window
behavior.

**Resolution**: documented as a deliberate, accepted simplification (not silently absorbed) in
contracts/throttler-storage.md's new Semantics section and plan.md's Complexity Tracking — a true
distributed sliding window would need a sorted-set-per-hit scheme or a Lua script, meaningfully more
code than the one-method interface this pass's storage exists to satisfy. FR-015's rewrite of the
two spec files now explicitly includes re-verifying their burst-tolerance thresholds against the
new fixed-window behavior, not just swapping the drain mechanism.

### §10 (should-fix) — CORS narrowing's blast radius was checked against in-repo SPAs only

**What was found**: R0 correctly verified `apps/docs`/`apps/marketing`/`apps/landing` make no
runtime API calls, but nothing checked who else depends on `origin: true` + `credentials: true`
today. `McpGatewayController` exposes a public OAuth surface for third-party MCP client software —
`.well-known/oauth-authorization-server`, `.well-known/oauth-protected-resource/*`, `mcp/register`,
`mcp/token`, `mcp/revoke` — with no CORS handling anywhere else in the tree (a grep for
`Access-Control-` returns nothing). These routes are reachable cross-origin today only because of
`origin: true`, and browser-hosted MCP clients do call them cross-origin during OAuth
discovery/dynamic client registration/token exchange — none of which uses cookies.

**Resolution**: a scoped, explicitly uncredentialed (`credentials: false`) CORS exemption for these
five specific routes, mounted ahead of the general `enableCors` call, so it isn't shadowed by the
narrower allow-list — FR-016 correction, contracts/cors-allow-list.md's new "MCP OAuth surface
carve-out" section, Complexity Tracking, and quickstart.md's added verification step. Framed
explicitly as a narrow, named exemption, not a general "some routes skip CORS" mechanism.

### §11 (should-fix) — `skipIf` needed a non-HTTP execution-context guard

**What was found**: `throttler.guard.js`'s `canActivate` calls `skipIf?.(context)` for every
guarded call the global `APP_GUARD` reaches, including `RealtimeGateway`'s WebSocket
`@SubscribeMessage` handlers (`realtime.gateway.ts:160, :189, :209`), not HTTP requests only. A
naive path-matching `skipIf` (`context.switchToHttp().getRequest().path === ...`) would throw on a
WS-context call, where nothing throws today.

**Resolution**: contracts/throttler-storage.md and FR-015a now specify
`if (context.getType() !== 'http') return false;` as the first line of the `skipIf` implementation.

### Nits (§12–§17), all resolved

- **§12** — `data-model.md`'s and `contracts/cors-allow-list.md`'s `buildCorsOriginCheck` signatures
  had drifted to two incompatible shapes. Resolved: `data-model.md` aligned to the contract's
  (correct, directly-testable) shape.
- **§13** — "Six call sites" undercounted; the real total across both rewritten test files is eight
  (`mcp-connector.integration-spec.ts` lines 814, 1046, 1226; `opsgenie-ingest.integration-spec.ts`
  lines 1172, 1369, 1504, 1617, 1810). Resolved everywhere the count appeared, with the full
  enumeration.
- **§14** — `quickstart.md` curled `/api/whoami`, a route that belonged to the already-removed
  `apps/gateway`. Resolved: replaced with `/health/live`, which exists on `core-api` today.
- **§15** — `tsconfig.base.json`'s `noUnusedLocals: true` will turn the rewritten test files'
  now-unused `ThrottlerStorageService` type imports into typecheck errors, not warnings. Noted for
  the implementing task.
- **§16** — `PORT=''` would silently coerce to `0` under a bare `z.coerce.number()`. Resolved:
  `.positive()` added to the schema (FR-001, data-model.md).
- **§17** — The storage's provider lifecycle (constructing it inside the `forRootAsync` factory
  rather than as a separate provider is load-bearing for both `onModuleDestroy` teardown and the
  test helpers' `app.get(ThrottlerStorage, ...)` resolution) was implicit. Resolved: made explicit
  in contracts/throttler-storage.md's new "Provider lifecycle" section.

### What the review verified as correct (not re-litigated)

`validate()`'s standalone callability and every schema key having a default or being `.optional()`;
`withSpan`'s and `tracedFetch`'s current signatures; `appendEventInTx` as the correct seam,
including its exact two callers; `ThrottlerModuleOptions`'s object form genuinely accepting
`storage`/`skipIf` in the actually-installed 6.5.0 (checked directly, not taken on research.md's
word); `RedisIoAdapter.createIOServer`'s CORS-merge precedence over the decorator (the concern that
the decorator might win instead was investigated directly against `IoAdapter.create`'s behavior and
found unfounded); `sandbox-worker`'s complete absence of `helmet` as both an app.use call and a
dependency; `getTracer()`'s safety pre-`initTelemetry`; R3's full OTEL analysis, hazard, and
AWS-deployment-reality citations; the `observability -> config` dependency edge's acyclicity; and
the Principle I buy-vs-build evaluation for the hand-written `ThrottlerStorage`.
