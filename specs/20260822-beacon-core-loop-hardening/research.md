# Research: Beacon Core Investigation Loop Hardening

Every decision below is grounded in a direct read of the live source this session, not
re-guessed from feature 119/120's own summaries — those summaries flagged the symptoms;
this pass traced each one to its exact mechanism before deciding how to fix it.

## R1 — Story 1: the real mechanism behind the resource-catalog defect

**Traced precisely, corrects the earlier "stale LIVE_RESOURCES catalog" framing.**
`apps/core-api/src/diagnosis/live-data.ts`'s `LIVE_RESOURCES` map (6 keys) is NOT a general
catalog bug — its own docstring (L96-115) is explicit that it exists only for the
CloudFront-5xx canonical demo/eval scenario, and every other connected source already
routes dynamically per-organization through `buildLiveScope`/`SignalsService.listPlugins`
(confirmed real, no catalog drift there).

The actual defect is one function upstream: `apps/core-api/src/diagnosis/opening-context.ts`'s
`deriveLiveResources` (L149-158) splices ALL SIX canonical keys into `ctx.scope.resources`
— the list rendered to the model as "Scope resources for provenance" (`runner.mjs`'s
`renderScope`, L79-81) — **unconditionally, whenever CloudWatch is among the organization's
connected sources at all**, not when the current incident is actually CloudFront-related.
The function's own comment explains why: a prior feature (112-diagnosis-run-scope-fix)
deliberately kept the six keys unconditional so `dashboard-live-demo.integration-spec.ts`
and `eval.mjs`'s recorded CloudFront-5xx cassette kept passing. That fix solved its own
problem correctly but left every OTHER scenario's scope carrying CloudFront-only resources
too — confirmed live: a `db-pool-exhaustion` investigation's own `ctx.scope.resources`
included `cloudfront/errorlogs`, which the agent then dutifully queried and got a real
not-found/empty result from, 8 of 20 real tool calls in one observed run.

**Decision**: `deriveLiveResources` gains a real per-incident relevance check — the six
canonical keys are included only when the current incident's own entity hint or narrative
indicates a CloudFront/web-edge-related service, not merely "CloudWatch is connected."
The canonical demo/eval scenario's own incident already carries that entity hint (it names
the CloudFront distribution/web-edge service), so `dashboard-live-demo.integration-spec.ts`
and `eval.mjs` keep passing unchanged — the same "no existing caller's behavior changes"
discipline `deriveLiveResources`'s own docstring already commits to.
**Alternatives considered**: Removing the six canonical keys' unconditional inclusion
entirely and requiring the demo/eval scenario to configure them explicitly — rejected as
larger-blast-radius (touches the recorded eval cassette's own expected call sequence,
outside this feature's stated scope) for the same benefit an entity-hint check achieves
more surgically.

## R2 — Story 2: `add_widget` has no feedback channel at all today

**Traced precisely.** `libs/diagnosis-agent/src/tools.mjs`'s `add_widget` callback (L187-192)
calls `ports.widget(spec)` and returns a hardcoded success string (`` `widget ${id} created…` ``)
**without awaiting it**. `apps/core-api/src/diagnosis/diagnosis.service.ts`'s `widget:` port
(L508) wraps the real work — `buildAndRenderWidget`'s multi-stage codegen → build → sign →
sandbox-execute pipeline (L586-638) — in `enqueueTask(...)`, explicitly fire-and-forget.
**The model is told "created" the instant it calls the tool, regardless of whether the
build ever actually succeeds** — confirmed live: the real investigation that concluded a
75%-confidence DB-connection-pool-exhaustion hypothesis never built a chart of that metric,
and had no way to have known or reacted to a build failure even if one had occurred, because
the tool call that "created" the widget never told it otherwise.

**Decision**: two changes, kept independent because they fix different halves of Story 2:
1. **Retry (FR-004/005)**: `buildAndRenderWidget`'s real outcome (built vs. failed, and at
   which stage) is threaded back through the port into a small per-run closure-scoped map
   (`widgetId → status`) that `add_widget`'s own callback can consult on a SUBSEQUENT call
   for the same resource — the existing async/non-blocking shape is kept (no latency
   regression on the common case), but the agent gains a NEW read affordance,
   `check_widget_status(widgetId)`, to learn a prior build's real outcome and decide whether
   to retry with a different `transform`/approach. A bounded retry count (3 attempts,
   matching this codebase's existing small-integer-cap convention, e.g.
   `chatReaction.maxPerMin`-style config) is enforced in the SAME closure, not left to the
   model's own judgment, so FR-005's "stop after a reasonable limit" is a real guarantee,
   not a hope.
2. **Hypothesis-matching chart (FR-003)**: `libs/diagnosis-agent/src/system-prompt.mjs`
   gains an explicit instruction: before or immediately after `raise_hypothesis`, if the
   hypothesis names a specific metric as evidence and no widget already visualizes that
   resource, call `add_widget` for it. This is a prompt-level behavioral requirement, not a
   structural guard (unlike Story 3's org-memory enforcement) — a widget that fails to
   build despite retries (item 1) is a real, honestly-recorded `agent.widget.failed`, not a
   silently-dropped requirement, consistent with `buildAndRenderWidget`'s own existing
   "never a fabricated series" discipline (L583-584).
**Alternatives considered**: Making `add_widget` synchronously await the real build —
rejected: it would change every widget call's latency to the full codegen/sign/sandbox
pipeline's duration, a real regression on the common (first-attempt-succeeds) case, for a
benefit only the retry path needs.

## R3 — Story 3: enforcing org-memory consultation without a provider-specific API

**Traced precisely.** The investigation runs as a single `agent.invoke()` call
(`runner.mjs` L37) — the Strands SDK owns the entire multi-turn tool-use loop internally;
the application has no per-turn hook between tool calls. Forcing a specific tool call via
a provider's own `tool_choice`/forced-function-calling API would need to reach into that
SDK-owned loop, AND would only work for providers that support it — this codebase already
runs two model providers (`OpenAIModel` for the local Ollama-backed path, `BedrockModel` in
production, `model.mjs` L3-4) with no confirmed shared forced-tool-choice contract between
them, which plan.md's Constraints section already rules out relying on for this reason.

The codebase already has an established alternative for exactly this shape of problem — a
tool's own callback rejecting an out-of-order/invalid call with a `REJECTED:`-prefixed
string the model reads and can act on (`tools.mjs`'s `add_widget` L188 —
`isScopedResource` check — and `post_finding` L135-141 both already do this). `buildTools`
is called fresh once per investigation (`runner.mjs` L24), so a plain closure variable
scoped to that one call already has exactly the right lifetime — no new plumbing, no
cross-run state, no database column.

**Decision**: a closure-scoped `let orgMemoryConsulted = false` inside `buildTools`,
flipped to `true` by `query_org_memory`'s own callback (tools.mjs L245-249) the moment it
runs — regardless of whether it finds anything (an empty result still counts as
"consulted," matching this feature's own Acceptance Scenario 3 and the pre-existing
"absence must look identical to nothing on record" discipline, tools.mjs L232-236,
unchanged). `raise_hypothesis`'s callback (L160-163) checks the flag first and returns
`'REJECTED: call query_org_memory before raising your hypothesis.'` if it hasn't been set
— the same rejection contract shape every other guarded tool in this file already uses, so
the model's own existing training/in-context experience handling a `REJECTED:` response
(it already has to handle this for scope violations) carries over directly, no new
protocol to teach it.
**Alternatives considered**: A provider-level `tool_choice: 'required'`/forced first call —
rejected per the constraint above (inconsistent provider support). A separate orchestration
layer wrapping `agent.invoke()` in two calls (one forced to call `query_org_memory`, a
second free-form) — rejected as a bigger structural change than the in-process guard for
the same outcome, and it would double the LLM round-trip cost for every run, not just the
runs that need the nudge.

## R4 — Story 4: a client-side-only signal, reusing the existing pure function

**Traced precisely.** `apps/core-api/src/diagnosis/reaction-policy.ts`'s `isDirectedAddress`
(L47-52) is a pure, dependency-free, already-exported function — no side effects, no I/O.
The frontend's chat rendering already has the exact insertion point: `messageRenderers.tsx`'s
`renderMessage` (`case 'chat.message'`, L303-315) builds a `HumanBubble` per message, and
`HumanBubble` (L121-162) already has precedent for a small supplementary line below a
human's own bubble (the existing `answers`/`answered by` mechanism, L143-158, feature
20260817-095429). `RenderContext` (L243-258) already carries several optional,
additively-introduced fields the same way (`answers`, `appliedExternally`) — a new
`incidentOpen?: boolean` field follows that exact precedent.

**Decision**: move `isDirectedAddress`'s ~4-line regex logic into `libs/contracts` —
confirmed a real, already-shared package: both `apps/web` (`orgSignin.ts`, `slo.ts`) and
`apps/core-api` (`organizations.controller.ts` and others) already import from
`@landfall/contracts` via `tsconfig.base.json`'s path mapping. `reaction-policy.ts` re-
exports it from there (or imports and re-exports) so its own call sites are unchanged, and
`messageRenderers.tsx` imports the same single implementation directly — zero drift risk
between a frontend copy and a backend copy, because there is only ever one copy.
`renderMessage`'s `chat.message` case
computes `isDirectedAddress(text) === false && ctx.incidentOpen` and, when true, renders a
small inline hint under the `HumanBubble` (mirroring the existing `wr-answered-by` visual
pattern) reading roughly "not addressed to Beacon — start with 'Beacon,' to ask directly."
No new event, no new API call, no backend change at all beyond threading `incidentOpen`
into `RenderContext` from data the page already has (the incident's own status, already
loaded for the page header's status badge).
**Alternatives considered**: A backend-emitted ephemeral (non-persisted) realtime signal —
rejected as unnecessary complexity; the frontend already receives the message's full text
and the incident's status, which is 100% of what `isDirectedAddress`/`isIncidentOpen` need,
so no round-trip is required to compute the same answer the backend gate already computes.

## R5 — Story 5: measurement only, no mechanism decision needed

No source change required to conduct the measurement itself — it reuses the existing
`OLLAMA_MODEL`-style local harness runs (feature 119/120) with one tool's params (e.g.
`query_metric`'s `limit`/window size) doubled or widened for one comparison run, holding
the scenario and model fixed. Recorded as a task (tasks.md), not a design decision here.

## R6 — Buy/Adopt over build

No new external dependency anywhere in this feature — every mechanism (R1's entity-hint
check, R2's closure-scoped retry map + new read-only tool, R3's closure-scoped guard flag,
R4's pure-function reuse) is additive to a pattern already established somewhere in this
exact codebase. Constitution Principle I is satisfied by construction, not by evaluation
of external options (none were relevant).
