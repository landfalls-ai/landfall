# Research: Stop Zombie Investigations & Make Live CloudWatch Scope Real

Source: live incident `019fffb7-4c34-7600-9cb0-8ced449976bb` (Landfall 36), root-caused by
reading the incident's real timeline, the running `core-api` process (via targeted SSM restart,
verified to stop the zombie), and the code paths below.

## R1 — Why the zombie run never stops

**Decision**: Replace the current "race a timeout, ignore the loser" shape in
`apps/core-api/src/diagnosis/run-deadline.ts` with the Strands Agent SDK's own first-class
cooperative cancellation: `Agent.invoke(prompt, { cancelSignal })` (confirmed present in
`@strands-agents/sdk@1.10.0`, `dist/src/agent/agent.js`) and/or `agent.cancel()`.

**Rationale**: `withDeadline()` today does `Promise.race([p, deadline])` where `p` is
`runInvestigation(ctx, ports, { model })`. Racing a promise never cancels it — `p` (the Strands
`Agent.invoke()` call inside `runner.mjs`) keeps running in the Node event loop with no listener
attached, and its `narrate()`/`query()` port callbacks keep firing, which is exactly why the
observed incident kept appending `agent.query` events for 20+ minutes after `agent.run.gaveup`
was already logged. The SDK is not a black box here — reading
`node_modules/@strands-agents/sdk/dist/src/agent/agent.js` directly shows `Agent` already
implements real cooperative cancellation:

- `agent.cancel()` — "Cancels the current agent invocation cooperatively. The agent will stop at
  the next cancellation-safe point: during model response streaming, before tool execution,
  between sequential tool executions, at the top of each agent loop cycle... The stream/invoke
  call will return an `AgentResult` with `stopReason: 'cancelled'`." (verbatim from the SDK's own
  JSDoc, `agent.js`)
- `agent.invoke(args, options)` already accepts `options.cancelSignal: AbortSignal`, composed
  internally via `AbortSignal.any([this._abortController.signal, resolvedOptions.cancelSignal])`
  — so the caller does not need to hold a reference to the `Agent` instance at all; it only needs
  to hand `runInvestigation()` an `AbortSignal` and abort it when the deadline fires.

This means the fix does not require inventing a cancellation protocol, threading a "cancelled"
flag through every port (`data.query`, `discover`, `room.updates`, `finding`, `widget`,
`hypothesis`, `proposal`), or accepting the SDK's cancellation as best-effort/unverified — it is
a documented, supported capability of the exact library already in use, one property access and
one constructor argument away.

**Bound on "stops within N seconds"**: cancellation is cooperative, not preemptive — a tool
call already in flight when `cancel()` is invoked runs to completion unless that specific tool
also honors `cancelSignal` (the SDK ports here do not need to; the next loop iteration is where
this stops). Given each observed tool call round-tripped in single-digit seconds, 15 seconds is a
safe, realistic bound for SC-001/SC-002 rather than an aspirational one.

**Alternatives considered**:
- *Keep racing, add a manually-checked `cancelled` flag inside each port callback
  (`narrate`/`finding`/`widget`/etc.) so a call already in flight at least writes nothing further.*
  Rejected as the primary mechanism (it only stops the SYMPTOM — timeline writes — not the
  underlying loop, which would keep burning real provider API calls forever) but worth keeping as
  a cheap, additive belt-and-braces guard alongside real cancellation: even a cooperative
  cancellation has a race window between the abort firing and the SDK's next safe point, and a
  port-level check turns "wrote one more event after cancellation" into "wrote zero."
- *Kill and restart the whole run via a process-level timeout (`worker_threads` + `terminate()`).*
  Rejected — would require moving the whole diagnosis engine out of core-api's main process, a far
  larger change than the bug warrants, when the SDK already exposes cooperative cancellation.

## R2 — Handling a second run started on an already-running incident

**Decision (revised during implementation — see below)**: `startRun()` MUST check for an existing,
still-active run on the same incident before starting a new one, and refuse rather than silently
starting a second concurrent run. The existing timeline already carries everything needed to
answer "is a run currently active for this incident" (an `agent.run.started` with no later
`agent.run.concluded`/`agent.run.gaveup`) — no new persisted state is required. The check and the
`agent.run.started` write it gates MUST be atomic — a plain read-then-decide-then-write is a
check-then-act race regardless of which layer it lives in.

**Rationale**: `diagnosis.controller.ts` already imports `ConflictException` and the service
already throws it elsewhere (`append()`'s retry exhaustion) — refusing a conflicting start with
409 is an established pattern in this exact file, not a new one. Atomicity is provided by a
transaction-scoped Postgres advisory lock (`pg_advisory_xact_lock(hashtext('diagnosis-run:' ||
incidentId))`), the exact mechanism `join-before-create.resolver.ts`'s `withDeclarationLocks` and
`selfmon.service.ts`'s alarm-key lock already use in this codebase to serialize a check-then-act
across replicas — not invented here, reused. `DiagnosisService.startRun()` holds the lock for the
timeline read AND the `agent.run.started` append (awaited, not enqueued, so it is visible before
the lock releases); a second concurrent caller blocks on the same lock, then re-reads the
NOW-current timeline and correctly refuses.

**Correction — the first cut of this decision was wrong, caught by review, not by the author**:
the original implementation put this check in `DiagnosisController` as a plain
`await this.guardAlreadyRunning(...)` BEFORE calling `startRun()` — a textbook check-then-act race
(two concurrent requests can both read "no active run" before either has written anything). An
automated PR review (PR #1928) caught this with a fully-traced failure scenario, through the exact
`append()`/`appendInternal` retry mechanics that do NOT provide the needed guarantee (they dedupe
two writers racing for the *same* seq, not two *different* `agent.run.started` events at two
different seqs). The fix moved the check inside `DiagnosisService.startRun()` itself and made it
atomic with the write via the advisory lock above; a `diagnosis.controller.spec.ts` unit test
suite that only exercised the decision against a static, already-settled timeline (5 green cases)
could not and did not catch this — the gap needed a genuinely concurrent test
(`diagnosis-run-concurrency.integration-spec.ts`, real `Promise.all()` HTTP requests against real
Postgres), which was independently verified to fail without the lock (both requests succeeded)
and pass with it.

**Alternatives considered**: A new "current run" table/row. Rejected as unnecessary state
duplication — R1's fix means a run that should be inactive reliably reaches a terminal timeline
event within the SC-001/SC-002 bound, so the timeline alone is a sufficient source of truth for
"is one currently active," consistent with Constitution Principle IV (event-sourced truth); the
advisory lock provides atomicity without needing to persist anything new either.

## R3 — Why CloudWatch's live scope is the sole hardcoded-to-demo case, and how to fix it without touching the demo path

**Decision**: Give CloudWatch the same generic, per-organization catch-all resource slot every
other configured source already gets (`${source}/query`, from
`widenResourcesForConfiguredSources` in `opening-context.ts`) — **additively**, alongside the
existing six canonical CloudFront-5xx demo keys, which stay completely untouched. Concretely:
`deriveLiveResources` currently returns `sources.includes(canonicalSource) ? canonicalResources :
[]` for CloudWatch plus `widenResourcesForConfiguredSources(sources, canonicalSource)` for
everyone else — and that function explicitly *excludes* `canonicalSource` (`sources.filter(s => s
!== canonicalSource)`). Removing that one exclusion (or equivalently adding `cloudwatch/query`
alongside `canonicalResources` when CloudWatch is connected) is the entire code change.

**Rationale, read directly from the code**:
- `live-data.ts`'s own `query` port is **already** fully dynamic and provider-agnostic for any
  resource string not found in the hardcoded `LIVE_RESOURCES` map — it falls through to "the
  generic route (FR-004/FR-006): any configured source is reachable through the operation + params
  the caller already supplies" (verbatim comment, `live-data.ts:275-282`). The port is not the
  bottleneck.
- The actual bottleneck is upstream, in the scope **guard**: `guards.mjs`'s `inScope()` requires
  `ctx.scope.resources.includes(resource)` before the model's call ever reaches the port at all.
  `ctx.scope.resources` for CloudWatch is populated by `deriveLiveResources`, which — unlike every
  other source — supplies only the six literal demo keys (`cloudfront/5xxErrorRate`,
  `cloudfront/CacheHitRate`, `origin/p99`, `alb/HealthyHostCount`, `cloudfront/errorlogs`,
  `deploy/changes`), all pinned to a fake distribution id (`E123ABC`) and fake log group paths in
  `live-data.ts`'s `LIVE_RESOURCES`/`CF_DIMS`/`ALB_DIMS`. The code's own comment on that map
  concedes it: "This is the ONLY per-source literal in the scope builder — every other source
  arrives from the registry, never from a hand-maintained list (SC-004)."
- The model already has everything it needs to construct a real CloudWatch call without any
  canonical key: `cloudwatch.plugin.ts`'s `operations()` descriptors for `filterLogEvents` and
  `getMetricStatistics` already document their real parameter names verbatim (`logGroupName`,
  `Namespace`, `MetricName`, `Dimensions`, ...), and `runner.mjs`'s `renderScope()` already prints
  every operation's full param hints into the prompt. This is confirmed by the incident itself:
  the model's first, denied attempt correctly named the real log group
  (`/landfall/dev/core-api`) as a resource — it had the right idea, and was refused purely on the
  static whitelist check, not on any missing knowledge of CloudWatch's API shape.
- `LIVE_RESOURCES` cannot simply be deleted: two callers outside the diagnosis agent —
  `chat-reaction.service.ts` and `verification.service.ts` — call `buildLiveDataPorts(...).query()`
  directly with a bare canonical key and no `source`/`operation` (`live-data.ts:246-260`'s "canonical
  scenario resource resolves off its OWN recorded provider — `i.source` is not consulted at all...
  that is what keeps the two non-agent callers working"). Those callers are unrelated to the
  diagnosis agent's prompt-injection-guarded scope and are out of scope for this fix.

**Why this doesn't reintroduce a removed "is this the demo org" flag**: feature 046 deliberately
removed `isSynthetic`/`DEMO_PLUGIN_REGISTRY` in favor of "the guided demo is just an organization
whose AWS connection points at LocalStack." This fix does not need to know which organization is
the demo org, because it changes nothing about the demo org's behavior — the six canonical keys
stay unconditionally present for any org with CloudWatch connected (so the demo/eval scenario's
existing exact-canonical-key prompting is byte-for-byte unchanged); a real org simply *also* gets
one more, generic option it can use for anything the six canonical keys don't cover. No
per-organization branching is introduced anywhere.

**Verified low blast radius**: the security-critical structural test
(`diagnosis-scope.structural.spec.ts`, SC-004) is scoped to `live-data.ts`'s `buildLiveScope` and
`buildLiveDataPorts` — this change touches neither function, only `opening-context.ts`'s
`deriveLiveResources`/`widenResourcesForConfiguredSources`, which that structural test does not
read at all. One existing behavioral test does directly assert the old behavior and will need a
conscious update (not a silent regression): `opening-context.spec.ts` — `'an org with cloudwatch
only gets exactly the canonical keys, nothing widened'` currently asserts
`deriveLiveResources(['cloudwatch'], CANONICAL)).toEqual(CANONICAL)`; after this fix it must equal
`[...CANONICAL, 'cloudwatch/query']`, mirroring the already-existing assertion two lines below it
for the cloudwatch+coralogix case.

**Alternatives considered**:
- *Make `LIVE_RESOURCES` dynamic via real discovery (list this organization's actual log
  groups/metrics through the already-existing, already-gated `ports.discover`, and populate scope
  from that).* More "correct" in the abstract, but materially bigger (needs a live discovery round
  trip before scope can even be computed, a caching/staleness story, and a decision about what to
  do when discovery itself fails or times out) for no additional capability the generic
  `cloudwatch/query` slot doesn't already provide (the model can already discover live via the
  `discover` port mid-run today). Rejected for this fix; left as a genuine future enhancement,
  named honestly in spec.md's Assumptions rather than silently absorbed.
- *Remove the six canonical keys entirely and make every org, including the demo org, use the
  generic slot.* Rejected — unnecessary risk to the demo/eval harness (SC-004's regression
  requirement) for a change that isn't needed: the six keys are harmless to a real org that
  simply never has matching data for them.
- *Gate the six canonical keys behind an explicit demo-organization check (slug/id allowlist).*
  Rejected — resurrects exactly the kind of per-org special-casing feature 046 deliberately
  removed, and is unnecessary since leaving the keys unconditionally present is already harmless
  (see above).

## R4 — Preserving the anti-prompt-injection invariant

**Decision**: No change to how `ctx.scope` is computed touches alert or chat text at any point.
`deriveLiveResources`/`widenResourcesForConfiguredSources` both currently take only
`(sources: string[], canonicalSource?)` — server-computed connection names, never free text — and
this fix keeps that signature exactly as is (confirmed by the existing test `'never reads any
text — its signature is (sources: string[]) and nothing else'`). `guards.mjs`'s `inScope()` is
unmodified by this fix; it continues to deny anything not present in `ctx.scope.resources`, which
continues to be built exclusively from `SignalsService.listPlugins(tenantId)` (what the
organization has actually connected), never from `ctx.narrative`.

## R5 — Constitution & buy-vs-build

No new dependency, no new infrastructure primitive: `agent.cancel()`/`cancelSignal` is a
capability of the already-adopted `@strands-agents/sdk` (Principle I — nothing to evaluate, it's
already in the dependency tree and already the chosen agent framework). No new event type, no new
table, no new migration (Principle IV — the timeline remains sufficient source of truth for R2's
"is a run active" check). No change to the human-approval gate (Principle V — this only bounds an
agent's own read-only investigation loop, never a remediation write). No change to tenant
isolation (Principle II — `ctx.scope` continues to be derived per-tenant exactly as before).
