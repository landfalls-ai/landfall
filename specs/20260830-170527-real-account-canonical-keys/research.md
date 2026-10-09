# Research: Real-Account Investigation Fidelity

Source investigation: GitHub issue #1208, filed after spec 079/081's live verification
against the `landfall` org's real AWS account (incident `019fe93e-e3cc-7583-b42c-065522102c8c`,
not itself in the repo — referenced only in the issue).

**Revision history**: 2026-08-30, mandatory senior design review (constitution v1.3.0+, run
on a more capable model against live source) found 7 MUST-FIX errors in the original draft:
a wrong integration-id lookup key that would have silently disabled the sandbox demo too; a
misclassified/fabricated chat-reaction consumer; a missed parameter collision in the
proposed `buildLiveResourceResolver` signature; a proposed capability with no real DI path
to the data it needs; an unfounded "already cached" performance claim; undefined
multi-connection semantics; and two additional live-account-facing consumers
(`live-metrics.service.ts`, `watcher.types.ts`) the original draft never found. All seven
are corrected below, verified against live source a second time as part of the correction
(exact file:line citations updated throughout).

## R1: Sandbox-detection signal — `endpoint`, read via the `aws` integration id

**Decision**: Detect "is this AWS connection the seeded LocalStack starter sandbox" by
reading the connection's own non-secret `endpoint` field (empty/absent ⇒ real AWS; set ⇒
sandbox override) — the same field `libs/integrations/src/connection-inference.ts:107`
(`nonSecretString(c, 'endpoint')`) already reads for an unrelated purpose (matching an
incident identifier to a connection).

**Correction (senior review MUST-FIX 1)**: the original draft said to filter
`StoredIntegration.integrationId === 'cloudwatch'`. There is no `cloudwatch` integration id
— `SOURCE_TO_INTEGRATION` (`apps/core-api/src/signals/tenant-credential-resolver.ts:47-50`)
maps the signals SOURCE name `cloudwatch` to the INTEGRATION id `'aws'`, and the seeded
sandbox connection is written under `'aws'`
(`apps/core-api/src/demo/demo-seed.service.ts:116-129`,
`this.integrations.configure(slug, 'aws', { ..., endpoint: sandbox.endpoint })`). Filtering
on `'cloudwatch'` would match zero rows for every organization including the seeded sandbox
itself, and the fail-closed default would then read the sandbox connection as "not sandbox"
too — silently breaking the 022 demo scenario (a direct FR-003/FR-009/SC-004 regression).
**The lookup MUST filter on `integrationId === 'aws'`** (or, generically,
`SOURCE_TO_INTEGRATION[source]` for whatever source is being checked, so a future
`datadog`/`coralogix` sandbox — if one is ever seeded — is not a second hand-maintained
mapping).

**Mechanism (corrected)**: add one method to `TenantCredentialResolver`
(`apps/core-api/src/signals/tenant-credential-resolver.ts`), the class that already owns
`ConfigStore` access and the existing 60s-TTL cache pattern (`sourceCache`/
`connectionsCache`, `CREDENTIAL_CACHE_TTL_MS = 60_000` at `:42`):

```
async isSandboxConnection(tenantId: string, source: string, connectionId?: string): Promise<boolean>
```

- Resolves `integrationId = SOURCE_TO_INTEGRATION[source]`; returns `false` if the source has
  no mapping (fail closed).
- Reuses `connectionsFor(tenantId, integrationId)` (`:250-254`, already exists — filters
  `StoredIntegration[]` by `integrationId` and `configured`) as the source of rows, but see
  R7 below for why this call must gain its own cache entry rather than staying uncached.
- **Multi-connection semantics (senior review MUST-FIX 7)**: `ConfigStore.list`'s own
  docblock (`libs/integrations/src/config-store.ts:45-46`) allows several rows per provider,
  and 079 makes multi-connection AWS first-class; `demo-seed.service.ts` only skips seeding
  the sandbox when a connection already exists, so an org can hold BOTH the seeded sandbox
  and a real connection simultaneously. The method therefore takes an optional
  `connectionId` (threaded from the caller's own `i.connection`/`ctx.connectionId` where one
  is named): if given, resolve exactly that connection's `nonSecrets.endpoint`; if omitted
  and exactly one connection exists, resolve that one; if omitted and MORE than one exists,
  fail closed (`false` — never sandbox) rather than guess, mirroring the existing
  fail-closed-on-ambiguity posture `inferConnection`'s FR-042c already establishes elsewhere
  in this codebase for the identical class of problem.
- Fails closed on every other ambiguity too (no connection, lookup error, field absent):
  `false` — treated as a real account, canonical keys stay hidden. Never defaults to `true`.

`SignalsService` gets a thin pass-through method (`isSandboxConnection`, delegating to a
newly-injected `TenantCredentialResolver`) so `live-data.ts`, `live-metrics.service.ts`
(R7), and `watcher.service.ts` (R8) — every one of which already injects `SignalsService` —
can call it with no further module wiring (confirmed: `SignalsModule` already imports
`TenantSignalsModule`, which exports `TenantCredentialResolver`,
`apps/core-api/src/signals/signals.module.ts:29`,
`apps/core-api/src/signals/tenant-signals.module.ts:39`). `DashboardsEngine` (R3) injects
`TenantCredentialResolver` directly rather than pulling in the whole `SignalsService`, for
the same zero-new-import reason: `DashboardsModule` already imports `TenantSignalsModule`
too (`apps/core-api/src/dashboards/dashboards.module.ts:21`).

**Alternatives considered**:
- The seeded `provenance: 'starter-sandbox'` marker (`demo-seed.service.ts:101-138`):
  rejected — not part of `AwsConnectionConfig`'s validated shape; its own docblock says it
  is deliberately inert and unread.
- A dedicated new boolean column: rejected — `endpoint` already carries this signal.
- Region/account-id heuristics: rejected — not a fact about sandbox-vs-real.

## R2: Diagnosis-agent tool-call path is already fixed — the real unguarded set

**Finding, corrected (senior review MUST-FIX 2)**: `opening-context.ts`'s
`deriveLiveResources` already stopped splicing canonical keys into `ctx.scope.resources`
(`specs/20260822-beacon-core-loop-hardening/research.md` R1, 2026-08-20, confirmed to exist
and say what's claimed). `guards.mjs`'s `inScope`
(`libs/diagnosis-agent/src/guards.mjs:32-34`), enforced at `libs/diagnosis-agent/src/tools.mjs:107`
before `chat-reaction`'s own `query` port reaches `live-data.ts`, denies any
`(source, operation, resource)` triple outside scope for every tool call the diagnosis
agent itself makes.

**The original draft's "three unguarded consumers" list was wrong about
`chat-reaction.service.ts`.** There is exactly ONE `buildLiveDataPorts` construction in that
file, at `apps/core-api/src/diagnosis/chat-reaction.service.ts:324` (the earlier draft's
second citation at `:367` does not exist — that line is inside the unrelated `narrate`
port). That construction is handed to the diagnosis agent as `data: { query: live.query }`
(`:344`) and reached through `libs/diagnosis-agent/src/tools.mjs:115` — AFTER the
`inScope` guard at `tools.mjs:107` — with its scope built by the same already-fixed
`deriveLiveResources` (`chat-reaction.service.ts:334`). **`chat-reaction.service.ts` is
therefore GUARDED, not a bypass** — the `live-data.ts:260-267` comment naming it as a
bare-`{resource}` caller is itself stale source, inherited uncritically into the original
draft rather than checked against the actual call site.

There is also a THIRD `buildLiveDataPorts` caller the original draft never mentioned:
`apps/core-api/src/diagnosis/diagnosis.service.ts:406` — the diagnosis agent's own primary
port construction, also guarded via the same `inScope` mechanism.

**The corrected unguarded set** — resources reached with no scope check because the caller
supplies a bare model-authored `{resource}` string outside the tool-call loop:

1. `apps/core-api/src/vetting/verification.service.ts:60` —
   `buildLiveDataPorts(...).query(null, { resource: descriptorRef })` (confirmed verbatim,
   this one claim from the original draft holds). Genuinely unguarded: re-reads a resource
   to verify a claim the model already made, with no `inScope` check in the path.
2. `apps/core-api/src/dashboards/live-resource-catalog.ts` (via `SignalsDataProxy`,
   `add_widget`'s data proxy) — see R3.
3. `apps/core-api/src/live-metrics/live-metrics.service.ts` — see R7 (found this pass, not
   in the original draft).
4. `apps/core-api/src/incidents/watcher/watcher.types.ts` (via `watcher.service.ts`) — see
   R8 (found this pass, not in the original draft).

**Decision**: fix (1) at the shared choke point inside `buildLiveDataPorts`'s `query` port
itself (`live-data.ts:259`, where `LIVE_RESOURCES[i.resource]` is looked up), so
`verification.service.ts` needs no edit, preserving the function's documented
"signature is unchanged" invariant (`live-data.ts:216-223`). Before consulting
`LIVE_RESOURCES`, call `signals.isSandboxConnection(tenant.tenantId, read.source, i.connection)`
(R1) for whatever source the matched entry names; if not sandbox, treat the lookup as a
miss (`read` stays effectively unmatched), which already falls through to the existing
`if (!i.source) return { error: 'no such resource: ...' }` branch (`live-data.ts:278`) — an
honest, pre-existing error shape, not a new one. `diagnosis.service.ts:406` and
`chat-reaction.service.ts:324` are unaffected in outcome (they were already guarded before
`LIVE_RESOURCES` is ever consulted for a real account, per `opening-context.ts`), but DO
pass through the same `query` port, so this is a shared-code change that must not alter
their (already-correct) behavior — covered by regression tests naming both call sites.

## R3: `live-resource-catalog.ts` / `SignalsDataProxy` — the resolver has no tenant context

**Finding** (re-verified against live source): `ResourceResolver`
(`libs/dashboard-engine/src/proxy/signals-data-proxy.ts:28`) is `(invocation: Invocation) =>
ResolvedResource | null` — synchronous, no tenant/connection context. `SignalsDataProxy.fetch`
(`:36-37`) calls it as `this.resolveResource?.(invocation)`; `ctx` (carrying `ctx.tenantId`)
is available in `fetch` but not passed to the resolver. `DashboardsEngine`'s constructor
(`apps/core-api/src/dashboards/dashboards.engine.ts:111`) builds ONE `SignalsDataProxy` for
the process's lifetime, confirmed to be load-bearing nowhere else (a repo-wide search finds
exactly one `ResourceResolver` implementation and one `SignalsDataProxy` construction) — the
per-request tenant identity already flows through `ctx` at call time regardless
(`signals-data-proxy.ts:50-54` already does this for `ctx.tenantId`/`ctx.connectionId`), so
widening the resolver signature is a compatible, minimal change.

**Correction (senior review MUST-FIX 4)**: `buildLiveResourceResolver`'s existing signature
is `(now: () => number = Date.now): ResourceResolver` (`live-resource-catalog.ts:51`) — the
original draft's proposed call, `buildLiveResourceResolver(this.sandboxCheck)`, would have
passed the sandbox-check collaborator into the `now` slot, breaking the `LOOKBACK_MS` window
math at `:63-64`/`:75`. **Corrected signature**:

```
buildLiveResourceResolver(
  sandboxCheck: (ctx: CallerContext, source: string) => Promise<boolean>,
  now: () => number = Date.now,
): ResourceResolver
```

(named parameters or an options object are equally acceptable at task-writing time; the
requirement is that the new collaborator is NOT positionally where `now` already is).

**Correction (senior review MUST-FIX 5)**: the original draft named `SignalsService` as
`isSandboxConnection`'s home for this consumer too, but `DashboardsEngine`'s constructor
(`dashboards.engine.ts:104-112`) injects only `PluginRegistry` — `SignalsService` is not in
its dependency graph, and `SignalsService`'s own constructor has no `ConfigStore` access
either (confirmed: `signals.service.ts:48-53` injects `PluginRegistry`, `IncidentsService`,
`PrismaService`, `AuditService` — no `ConfigStore`, no `TenantCredentialResolver`).
**Corrected**: `DashboardsEngine` gains a `TenantCredentialResolver` constructor
dependency directly (zero new module import needed — `DashboardsModule` already imports
`TenantSignalsModule`, which exports `TenantCredentialResolver`,
`dashboards.module.ts:21`/`tenant-signals.module.ts:39`), and passes a closure over it as
`buildLiveResourceResolver`'s new `sandboxCheck` argument. `SignalsService` separately gains
the SAME capability (R1) via its own newly-injected `TenantCredentialResolver` — both read
through the one method living on `TenantCredentialResolver` itself, so the sandbox-detection
logic exists in exactly one place, not duplicated per consumer.

**Decision**: proceed with the `ResourceResolver` widening as the necessary mechanism —
confirmed real, confirmed minimal (one implementation, one call site), corrected for the
parameter collision and the DI path. This remains the plan's largest-blast-radius change.

**Alternatives considered**: unchanged from the original draft (leave
`live-resource-catalog.ts` unfixed: rejected, defeats the point; construct a fresh
`SignalsDataProxy` per request instead of widening `ResourceResolver`: rejected, larger
blast radius for no benefit over threading `ctx` through the already-per-call `fetch`).

## R4: `abi.ts`'s narrower `RESOURCES` allowlist — no change needed, corrected reasoning

**Finding, corrected (senior review SHOULD-FIX)**: `libs/dashboard-engine/src/abi/abi.ts:30-35`'s
`RESOURCES` constant is confirmed vocabulary-only (integer index → abstract key string, per
its own docblock), with no sandbox-shaped concrete identifiers. The original draft called
this "the widget-module ABI/credential-wall" — **that framing is stale**: the credential
wall is `libs/dashboard-engine/src/host/host.ts:158-171`, which resolves a module's
descriptor indices against the SIGNED MANIFEST's `scope.*` (per-build, tenant-scoped), not
against `abi.ts`'s fixed enum — that file's own comment states this explicitly ("drops the
fixed RESOURCES enum while keeping the default-deny credential wall intact"). `abi.ts`
remains a build-time vocabulary the signed module format uses to encode a descriptor
compactly; it is not itself an authorization boundary.

**Decision**: unchanged — no change to `abi.ts`. Gating happens where an abstract key
resolves to concrete provider params (R3, `live-resource-catalog.ts`) and where the
manifest scope is checked (`host.ts`, unrelated to sandbox detection); the vocabulary
catalog upstream of both is unaffected either way.

## R5: Discovery-after-not-found guidance — `system-prompt.mjs`, step 1

**Decision (re-confirmed, unchanged)**: add one sentence to
`libs/diagnosis-agent/src/system-prompt.mjs`'s `SYSTEM_PROMPT`, inside step 1
(`:18-22`), directly after the existing paragraph about naming a source's own operations.
Example wording: *"If a read comes back not-found (e.g. 'no such resource' or a provider
'does not exist' error), do not repeat the identical read — call discover_log_groups (or
the source's own discovery operation) to find what actually exists first."*

Re-verified: `SYSTEM_PROMPT` has no existing not-found/discovery guidance anywhere;
`discover_log_groups` (`libs/diagnosis-agent/src/tools.mjs:78-88`) is already registered
(`:372`, `:389`); the insertion point does not disturb the `HARD_HEADING`/`STYLE_NOTE`
split-marker mechanism (`system-prompt.mjs:60-68`) since it lands well before the `Hard
rules (security):` heading; `libs/diagnosis-agent/test/system-prompt.test.mjs` asserts
structure (the split still works), not byte-exact prompt text, so the addition needs new
assertions rather than fighting existing ones.

## R6: Coralogix `query` descriptor — one example string

**Decision (re-confirmed, refined)**: add a known-good, minimal DataPrime example to the
`query` operation's descriptor (`libs/signals/src/plugins/coralogix/coralogix.plugin.ts:71-81`).
Re-verified: `query`'s descriptor has no example today; `discoverQuery`
(`:102-108`) builds a real, working DataPrime query — proof the syntax pattern is reachable
and correct from this same file; `renderScope`
(`libs/diagnosis-agent/src/runner.mjs:98-103`) renders every `params` entry verbatim as
`${name}: ${hint}`, joined with `; `, into the opening prompt.

**Correction (senior review SHOULD-FIX)**: adding the example under a generic key like
`params.example` would render it inside the model's list of *parameters*, which
`OperationDescriptor.params` is typed/documented as "per-param hints"
(`libs/signals/src/model/raw.ts:57-58`) — misleading even though harmless at runtime
(`dispatch` only ever reads `params['query']`, `coralogix.plugin.ts:93-97`). **Prefer**
appending the example directly to `description` (e.g. `description: '...run a query against
Coralogix log data. Example: source logs | limit 10'`) so it reads as guidance, not as a
named parameter the model might mistake for a required field called "example". A distinct
key like `params.queryExample` is an acceptable alternative if the descriptor's rendering
convention is judged to read better with per-field separation; either choice must be
recorded, not left implicit, when tasks.md is written.

`source logs | limit 10` (the issue's own suggested minimal example) is a direct
simplification of the same `source logs | ...` DataPrime shape `discoverQuery` already
uses, syntactically valid regardless of what data exists.

**Verification requirement carried into tasks.md**: per spec FR-008, the exact example
string must be confirmed against a real Coralogix account (2xx response) before this is
considered done — a live check, not a unit test alone.

**Alternatives considered**: unchanged — `apps/docs`'s Coralogix page update remains a
non-blocking addition, not a substitute for the descriptor fix (the agent never reads that
page).

## R7: `live-metrics.service.ts` — a fourth unguarded, live-account-facing consumer (new)

**Finding** (senior review MUST-FIX 3, not present in the original draft): a THIRD,
independent copy of the sandbox-shaped canonical identifiers
(`DIST = 'E123ABC'`, the same CloudFront/ALB/payments/DynamoDB dimensions) lives at
`apps/core-api/src/live-metrics/live-metrics.service.ts:15-27`. `getWidgets(slug,
incidentId, profile)` → `buildWidget` (`:73-100`) calls `this.signals.invoke('cloudwatch',
'getMetricStatistics', { Dimensions: d.dimensions, ... }, { tenantId, actorId: 'live-metrics' })`
directly, under the requesting org's own real `tenantId` — no scope/sandbox check anywhere
in the path. It is reachable from a live, guarded HTTP route
(`apps/core-api/src/live-metrics/live-metrics.controller.ts:9`,
`GET o/:slug/incidents/:incidentId/live-metrics`), which the web canvas polls on an
interval per this file's own header comment ("the CTF traffic simulator... this reads back
what it feeds"). Against a real account this issues real, audited CloudWatch calls for a
nonexistent distribution/ALB/table on every poll interval, for as long as an incident's
canvas stays open — wasted calls with no chance of ever returning data, the exact class of
defect issue #1208 reports, just in a different consumer than the diagnosis agent.

**Decision**: gate `LiveMetricsService.getWidgets` the same way — before building any
widget, check `signals.isSandboxConnection(tenantId, 'cloudwatch')` (R1); when false, return
an empty widget list (or a distinct `status: 'not-available'` shape, decided in tasks.md)
rather than issuing dead CloudWatch calls that would only ever render `no-data`. This is in
scope for this feature (spec.md's Assumptions already commit to including any consumer
found during planning) rather than deferred, because it is a real, live-account-facing
instance of the exact defect the source issue reports, reachable by every organization with
a real AWS connection viewing any incident's canvas — not a hypothetical edge case.

**Alternatives considered**: leaving `live-metrics.service.ts` unfixed as a deliberately
deferred item: rejected — unlike a hypothetical future consumer, this one is already live
and already reachable by every real-account organization today, making deferral
inconsistent with the spec's own stated scope (Edge Cases: "the three places identified...
must all be covered").

## R8: `watcher.types.ts` — a fifth consumer, narrower blast radius (new)

**Finding** (senior review MUST-FIX 3, not present in the original draft):
`cloudfrontChangeSources()` (`apps/core-api/src/incidents/watcher/watcher.types.ts:93-100`)
unconditionally hardcodes the sandbox log group `/landfall/deployments/web-edge` — unlike
its sibling `cloudfrontMonitoredThresholds(distributionId)` in the same file (`:52-84`),
which correctly parameterizes CloudFront/ALB dimensions from the incident's OWN real entity
id. `monitoredForEntity` (`:110-121`) returns both together for any `cloudfront_distribution`
entity-kind incident; `watcher.service.ts:86` calls it after resolving the real tenant `ctx`
(`:80-84`), and the watcher then scans the hardcoded (always-sandbox) log group for a
"deploy" correlation regardless of which organization or real distribution the incident is
actually about. Narrower blast radius than R7 (metrics are already correct; only the
deploy-change-source log group is wrong), and does not leak cross-tenant data (the read is
correctly tenant-scoped) — it simply watches a log group that cannot exist on a real
account, so change-correlation for that one signal silently never fires.

**Decision**: gate at the `watcher.service.ts` call site (`:86`, right after
`monitoredForEntity` returns), not inside the pure `watcher.types.ts` function — keeps
`watcher.types.ts` free of I/O, consistent with its own header comment ("pure data (no
provider clients here)"). When `signals.isSandboxConnection(ctx.tenantId, 'cloudwatch')`
(R1) is false, clear `changeSources` before use (leave `thresholds` untouched — already
correct for real accounts). In scope for the same reason as R7: a real, live-account-facing
instance of the reported defect class, not a hypothetical.

**Alternatives considered**: parameterizing the log-group name itself from real
per-org/per-distribution configuration instead of gating it off: rejected as out of scope —
no such configuration exists today (there is nowhere for an organization to declare its own
deploy log group), and inventing one is a materially larger feature than this one's stated
scope; gating off cleanly (an honest "this signal isn't available for a real account yet")
is consistent with how R1-R7 all treat the same underlying situation.

## Prior art

- `specs/079-integration-aware-aws` — introduced `ScopeCapability`/`renderScope`, per-source
  capability rendering, and full-triple denial logging; the "integration-aware mechanics"
  this issue's own investigation confirmed hold live. This feature's Coralogix fix uses the
  exact rendering path 079 built.
- `specs/20260822-beacon-core-loop-hardening` (R1) — the directly analogous prior fix for the
  diagnosis agent's own tool-call path; this feature closes the paths that bypass
  `guards.mjs` by construction (verification, dashboard widgets, live-metrics polling, the
  watcher), which R1 did not reach because its scope was specifically
  `ctx.scope.resources`/`deriveLiveResources`, consulted only by the agent's own tool calls.
