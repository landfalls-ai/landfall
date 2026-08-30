# Research: Real-Account Investigation Fidelity

Source investigation: GitHub issue #1208, filed after spec 079/081's live verification
against the `landfall` org's real AWS account (incident `019fe93e-e3cc-7583-b42c-065522102c8c`,
not itself in the repo — referenced only in the issue).

## R1: Sandbox-detection signal — `endpoint`, not `provenance`

**Decision**: Detect "is this AWS connection the seeded LocalStack starter sandbox" by
reading the connection's own non-secret `endpoint` field (empty/absent ⇒ real AWS; set ⇒
sandbox override), the same field `libs/integrations/src/connection-inference.ts:107`
(`nonSecretString(c, 'endpoint')`) already reads for an unrelated purpose (matching an
incident identifier to a connection). Expose it as one new small, read-only capability
rather than threading a new parameter through `buildLiveDataPorts`.

**Rationale**:
- `AwsConnectionConfig.endpoint` (`libs/integrations/src/aws-adapter.ts:51-69`) is already
  the validated, narrowed shape's own field, with a docblock that says exactly this:
  *"Endpoint override — the LocalStack sandbox in dev, and the seeded demo connection
  (FR-013). Empty/absent means real AWS."* (`aws-adapter.ts:54-56`).
- It is classified `nonSecrets` in the durable config store (feature 041) — `endpoint` does
  NOT appear among the `type: 'secret'` fields in `aws-adapter.ts`'s `configSchema`
  (`secretAccessKey`, `sessionToken`, `externalId` do). Reading it needs no secret-manager
  round-trip, satisfying spec FR-010.
- The alternative the issue also names — the seeded `provenance: 'starter-sandbox'` marker
  (`apps/core-api/src/demo/demo-seed.service.ts:101-138`) — is explicitly NOT part of
  `AwsConnectionConfig`'s validated/narrowed shape (confirmed: `readAwsConnection` never
  reads it) and its own docblock states it is deliberately inert
  ("MUST NOT be consulted when resolving credentials... Nothing reads it"). Wiring it in
  would mean adding a field to the validated config shape for the first time, a bigger and
  less-precedented change than reading a field already read elsewhere for the same kind of
  purpose.
- `endpoint` is read at connection-config level, not per-credential-resolution — the same
  cheap, already-cached path `offers()` (`live-data.ts`'s `buildLiveDataPorts`, using
  `signals.listPlugins`) and `tenant-credential-resolver.ts` already use (60s cache, FR-010
  precedent from feature 046).

**Alternatives considered**:
- New `provenance`-based check: rejected above (not in the validated shape; would need new
  plumbing at every consumer with no existing precedent for reading it).
- A dedicated new boolean column/flag on the connection: rejected — `endpoint` already
  carries this exact signal; a second flag would be redundant state that could drift from it.
- Checking `region`/account id heuristics: rejected — not a fact about sandbox-vs-real (a
  real customer could use any region), unlike `endpoint`, which is literally what makes the
  SDK client point at LocalStack vs AWS.

**Mechanism**: add one small method, e.g. `SignalsService.isSandboxConnection(tenantId,
source): Promise<boolean>` (or equivalently on `TenantPluginRegistry`/a thin new helper in
`libs/integrations`), backed by `ConfigStore.list(tenantId)` (feature 041, already exposes
`StoredIntegration.nonSecrets`) filtered to the `cloudwatch` integration id, returning
`Boolean(nonSecrets.endpoint)`. This mirrors `connection-inference.ts`'s existing
`nonSecretString` helper exactly, just consumed by a second reader. Fails closed per the
spec's Edge Cases: any error, missing connection, or absent field resolves to `false`
(treated as a real account — canonical keys stay hidden), never `true` by default.

## R2: Diagnosis-agent tool-call path is already fixed — three paths remain

**Finding**: `opening-context.ts`'s `deriveLiveResources` used to unconditionally splice the
six `LIVE_RESOURCES` keys into `ctx.scope.resources` whenever CloudWatch was connected.
`specs/20260822-beacon-core-loop-hardening/research.md` R1 (2026-08-20, RESOLVED) already
removed this splice after finding it leaked `cloudfront/errorlogs` into unrelated
investigations. `guards.mjs`'s `inScope` (`libs/diagnosis-agent/src/guards.mjs:32-34`) now
denies any `(source, operation, resource)` triple outside `ctx.scope.resources` for every
tool call the diagnosis agent itself makes (`query_metric`, `discover_log_groups`, etc.) —
so canonical keys were already unreachable through the agent's own tool calls, on both real
and sandbox accounts, **except** that a real account's agent is correctly told nothing about
them at all (as intended), while this feature's remaining fixes are about paths that bypass
`guards.mjs` by construction.

**Three consumers still reach `LIVE_RESOURCES`/its sibling map directly, with no scope
check, because they resolve a resource key the MODEL supplied outside the normal tool-call
loop** (`live-data.ts:260-267`'s own comment: *"the two non-agent callers... only ever name
canonical keys"*):

1. `apps/core-api/src/vetting/verification.service.ts:60` —
   `buildLiveDataPorts(...).query(null, { resource: descriptorRef })`, re-reading a resource
   to verify a claim the model already made.
2. `apps/core-api/src/diagnosis/chat-reaction.service.ts:324` (and a second construction
   later in the same file, `:367`, same pattern) — same `buildLiveDataPorts(...).query`
   call, for chat-reaction re-verification.
3. `apps/core-api/src/dashboards/live-resource-catalog.ts` — a second, independent
   sandbox-shaped canonical map (same `DIST='E123ABC'`, same six-ish keys plus a `payments`
   demo scenario's own keys) backing the `add_widget` tool's dashboard-engine data proxy
   (`SignalsDataProxy`, via `dashboards.engine.ts:111`'s `buildLiveResourceResolver()`).

**Decision**: fix at the shared choke point for (1) and (2) — inside
`buildLiveDataPorts`'s `query` port itself (`live-data.ts:259`, where `LIVE_RESOURCES[i.resource]`
is looked up) — so neither call site needs to change at all, preserving the function's
documented "signature is unchanged" invariant (`live-data.ts:216-222`). Before consulting
`LIVE_RESOURCES`, call the R1 sandbox check for the `cloudwatch` source; if not sandbox,
treat the lookup as a miss (`read` stays `undefined`), which already falls through to the
existing `if (!i.source) return { error: 'no such resource: ...' }` branch
(`live-data.ts:278`) — an honest, pre-existing error shape, not a new one.

For (3), see R3 below — this one needs a real interface change, not an internal-only fix.

## R3: `live-resource-catalog.ts` / `SignalsDataProxy` — the resolver has no tenant context

**Finding** (verified against live source, not assumed): `ResourceResolver`
(`libs/dashboard-engine/src/proxy/signals-data-proxy.ts:28`) is currently
`(invocation: Invocation) => ResolvedResource | null` — a **pure, synchronous** function with
no tenant/connection context at all. `SignalsDataProxy.fetch(ctx: CallerContext, invocation:
Invocation)` (`signals-data-proxy.ts:36-37`) calls it as `this.resolveResource?.(invocation)`
— `ctx` (which carries `ctx.tenantId`) is available in `fetch` but is **not** passed to the
resolver today. `DashboardsEngine`'s constructor (`dashboards.engine.ts:111`) builds ONE
`SignalsDataProxy` per process (`this.proxy = new SignalsDataProxy(pluginRegistry,
buildLiveResourceResolver())`), not per-request — so the resolver itself cannot close over a
single tenant either.

Making sandbox detection tenant-aware here therefore requires two coordinated changes,
confirmed as real (not assumed) call sites:

1. Widen `ResourceResolver`'s type to `(ctx: CallerContext, invocation: Invocation) =>
   ResolvedResource | null | Promise<ResolvedResource | null>`, and update
   `SignalsDataProxy.fetch` (`signals-data-proxy.ts:37`) to `await
   this.resolveResource?.(ctx, invocation)`. `fetch` is already `async`, so awaiting an
   optionally-async resolver is a compatible widening, not a breaking change to `fetch`'s own
   signature.
2. `buildLiveResourceResolver` (`live-resource-catalog.ts:51`) gains access to the same
   sandbox-check capability as R1 (constructor-injected, since `DashboardsEngine` already
   takes `PluginRegistry` in its constructor and can take one more collaborator the same
   way), and uses `ctx.tenantId` (now available) to look up sandbox status before consulting
   `METRICS`/`LOGS`. `dashboards.engine.ts`'s single `buildLiveResourceResolver()` call
   becomes `buildLiveResourceResolver(this.sandboxCheck)` (constructed once; the tenant
   comes from `ctx` at call time, not from construction time) — no per-request proxy
   rebuild needed.

**Decision**: this widening is necessary — there is no way to make `live-resource-catalog.ts`
tenant-aware without it, since the resolver currently has zero tenant signal. Flagged as the
plan's single largest-blast-radius change and the primary target for the mandatory senior
design review (constitution v1.3.0+) before `/speckit-tasks`.

**Alternatives considered**:
- Leave `live-resource-catalog.ts` unfixed, scope this feature to `live-data.ts` only:
  rejected — the spec's Edge Cases explicitly call out that fixing only the diagnosis
  agent's own path while leaving the dashboard widget proxy exposed would defeat the point;
  the source issue's own investigation reached this path as one of three, not incidental.
- Make `DashboardsEngine` construct a fresh `SignalsDataProxy` per request instead of
  widening `ResourceResolver`: rejected — larger blast radius (touches the proxy's
  lifecycle, likely more callers) for no benefit over threading `ctx` through the existing
  per-call `fetch`, which is the same shape `SignalsDataProxy.fetch` already uses for
  `ctx.tenantId`/`ctx.connectionId` today (`signals-data-proxy.ts:50-54`).

## R4: `abi.ts`'s narrower `RESOURCES` allowlist — no change needed

**Finding**: `libs/dashboard-engine/src/abi/abi.ts:30-35`'s `RESOURCES` constant
(`['cloudfront/5xxErrorRate', 'origin/p99', 'eu-west-1/logs', 'billing/EstimatedCharges']`)
is a **vocabulary allowlist** for the widget-module ABI/credential-wall (integer index →
abstract key string, per the file's own docblock: *"the module only writes indices"*). It
contains only abstract resource-key NAMES, never the sandbox-shaped concrete identifiers
(`DIST='E123ABC'`, the log-group path) — those concrete values live exclusively in
`live-resource-catalog.ts`'s `METRICS`/`LOGS` maps, which is exactly what R3 gates.

**Decision**: no change to `abi.ts`. Gating happens at the point where an abstract key
resolves to concrete provider params (R3); the vocabulary catalog upstream of that is
unaffected either way — after R3 ships, a real account's `add_widget` call naming
`cloudfront/5xxErrorRate` still passes the ABI/credential-wall check (the string is valid
vocabulary) but the resolver now declines to map it to sandbox-shaped params, falling
through to "no resolution" (`live-resource-catalog.ts:78`'s existing `return null` — "pass
through, unchanged behavior" per its own comment), the same honest non-resolution any
unrecognized resource already gets.

**Alternatives considered**: narrowing `abi.ts`'s `RESOURCES` itself per-tenant — rejected;
it is a build-time, tenant-agnostic vocabulary shared by the signed module format, not a
per-read gate, and narrowing it would not by itself stop a sandbox-shaped concrete
resolution (that only happens one layer down, in the resolver R3 already fixes).

## R5: Discovery-after-not-found guidance — `system-prompt.mjs`, step 1

**Decision**: add one sentence to `libs/diagnosis-agent/src/system-prompt.mjs`'s
`SYSTEM_PROMPT`, inside step 1 (query guidance, `system-prompt.mjs:18-22`), directly after
the existing paragraph about naming a source's own operations. Example wording: *"If a read
comes back not-found (e.g. 'no such resource' or a provider 'does not exist' error), do not
repeat the identical read — call discover_log_groups (or the source's own discovery
operation) to find what actually exists first."*

**Rationale**: `discover_log_groups` (`libs/diagnosis-agent/src/tools.mjs:78-88`) already
exists and is already registered in the default tool set (`tools.mjs:372,389`); nothing
currently tells the model to reach for it after a failed named read (confirmed: no
"not-found"/"discover"/retry guidance anywhere in the current `SYSTEM_PROMPT`). This is a
one-sentence, zero-new-mechanism fix consistent with how `SYSTEM_PROMPT`'s existing
byte-exact-derivation constraint (`system-prompt.mjs:1-11`, `HARD_HEADING`/`STYLE_NOTE`
split markers) works: the addition lands inside step 1, well before the `Hard rules
(security):` heading, so the existing split-marker invariant is unaffected.

**Alternatives considered**: editing `discover_log_groups`'s own tool description instead of
(or in addition to) the system prompt — considered secondary; the system-prompt change is
the one place every step-1 read is already framed, whereas the tool description alone would
only surface at the moment the model is already choosing among tools, one step later than
where the guidance is most useful (right when it's deciding how to react to a failed read).

## R6: Coralogix `query` descriptor — one example string

**Decision**: add a known-good, minimal DataPrime example to the `query` operation's
descriptor (`libs/signals/src/plugins/coralogix/coralogix.plugin.ts:71-81`), e.g. as a new
`params.example` key or folded into `description` — either renders verbatim into the opening
prompt via `renderScope` (`libs/diagnosis-agent/src/runner.mjs:98-104`), which joins
`params` as `name: hint` pairs, so a `params.example: "source logs | limit 10"` entry (or an
appended sentence in `description`) both work; `params.example` is preferred for
consistency with how every other param is already documented field-by-field.

**Rationale**: the plugin's own `discover` operation already builds a working DataPrime
query (`discoverQuery`, `coralogix.plugin.ts:102-108`) — proof the syntax pattern is
correct and reachable from this same file — but nothing in `query`'s descriptor shows the
model a complete string, only per-field hints. `source logs | limit 10` (the issue's own
suggested minimal example) is a direct simplification of the same `source logs | ...`
DataPrime shape `discoverQuery` already uses, syntactically valid DataPrime regardless of
what data exists (an empty `logs` source still returns 2xx with zero rows, satisfying
spec's Edge Cases note that the example must return 2xx, not necessarily non-empty data).

**Verification requirement carried into tasks.md**: per spec FR-008, the exact example
string must be confirmed against a real Coralogix account (not merely "looks syntactically
right") before this is considered done — a live check, not a unit test alone, mirroring how
the original defect (400s) was itself only found by a live run.

**Alternatives considered**: documenting the example only in `apps/docs`'s Coralogix page
(`apps/docs/src/pages/integrations/Coralogix.tsx`): rejected as the primary fix — the
investigation agent never reads that page; it only reads what `renderScope` renders from the
descriptor. Updating the docs page too is included as a small, non-blocking addition (parity
with the primary fix, useful to a human setting up the connection) but does not by itself
satisfy FR-007/SC-003.

## Prior art

- `specs/079-integration-aware-aws` — introduced `ScopeCapability`/`renderScope`, per-source
  capability rendering, and full-triple denial logging; the "integration-aware mechanics"
  this issue's own investigation confirmed hold live. This feature's Coralogix fix uses the
  exact rendering path 079 built.
- `specs/20260822-beacon-core-loop-hardening` (R1) — the directly analogous prior fix for the
  diagnosis agent's own tool-call path; this feature closes the three paths R1 didn't reach
  because they bypass `guards.mjs` by construction, not because R1 missed them (R1's own
  scope was specifically `ctx.scope.resources`/`deriveLiveResources`, which only the agent's
  own tool calls consult).
