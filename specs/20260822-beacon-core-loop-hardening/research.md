# Research: Beacon Core Investigation Loop Hardening

Every decision below is grounded in a direct read of the live source, not re-guessed from
feature 119/120's own summaries. **This file was substantially revised on 2026-08-20**
after the mandatory senior design review (constitution v1.4.1) — run on a stronger model
than this plan's author, independently re-deriving every claim below against live source
rather than trusting the original citations — found 7 MUST-FIX errors in the first draft.
Every correction below is marked inline; nothing from the original draft was left silently
wrong. Full review transcript available on request; corrections are folded in below rather
than kept as a separate errata file, so this stays the single source of truth.

## R1 — Story 1: real mechanism, RESOLVED (implemented and verified, 2026-08-20 continued)

**Traced precisely.** `apps/core-api/src/diagnosis/live-data.ts`'s `LIVE_RESOURCES` map has
**5** keys actually reachable through `deriveLiveResources` (corrected from the original
draft's "six" — `cloudfront/CacheHitRate` is present in `LIVE_RESOURCES` but never spliced
into `SCENARIO.ctx.scope.resources`, confirmed at `libs/diagnosis-agent/src/scenario.mjs`
L45 and `opening-context.spec.ts` L120). Its own docstring is explicit that it exists only
for the CloudFront-5xx canonical demo/eval scenario; every other connected source already
routes dynamically per-organization through `buildLiveScope`/`SignalsService.listPlugins`.

The actual defect is one function upstream: `apps/core-api/src/diagnosis/opening-context.ts`'s
`deriveLiveResources` splices those 5 canonical keys into `ctx.scope.resources` —
unconditionally, whenever CloudWatch is among the organization's connected sources at all,
regardless of whether the current incident is CloudFront-related. Confirmed live: a
`db-pool-exhaustion` investigation's own scope included `cloudfront/errorlogs`, queried and
correctly returned empty — 8 of 20 real tool calls in one observed run.

**Originally proposed fix (WRONG, corrected 2026-08-20)**: gate the 5 keys' inclusion on the
current incident's entity hint/narrative. **The senior review found this breaches a
documented, unit-tested invariant**: `opening-context.ts`'s own header states "`ctx.scope`
is built ONLY from `sources` (already 100% server-computed) … so no alert body or chat
message can ever influence what ends up in scope"; the call site in `diagnosis.service.ts`
repeats it verbatim ("Never derived from alert/chat text … no injected text can widen
this"); it is asserted at `opening-context.spec.ts` L71-90 and structurally at L114-116.
`entityHint`/`narrative` both derive from alert/webhook/chat text (`opening-context.ts`
L71-99) — exactly the untrusted-text class the invariant forbids influencing scope.
Additionally the review found `deriveLiveResources`'s own signature (`sources`,
`canonicalResources`, `canonicalSource` — no incident context at all) would need
restructuring, the call site would need reordering (`narrative` isn't computed yet at the
point `deriveLiveResources` is called), and a second, undocumented production caller
(`chat-reaction.service.ts` L324) plus two direct test callers
(`signals-multi-connection.integration-spec.ts` L258, L323) were all missed by the
original plan. The "existing tests keep passing" justification also protected the wrong
tests: `dashboard-live-demo.integration-spec.ts`/`eval.mjs` never call the function at all
(their scope comes from a literal or `SCENARIO.ctx`), while four real assertions in
`opening-context.spec.ts` L136-160 (which DO call it, with no entity hint, asserting the
canonical keys ARE present) would have inverted.

**Reopened and resolved (2026-08-20 continued)**: the deferral above was based on genuine
uncertainty, not a confirmed dead end — the operator asked to continue rather than leave it
open. Two candidate text-free signals were considered and checked directly:

1. **Connection `label`/identity** (e.g. gating on whether the CloudWatch connection is
   specifically the known demo/eval bootstrap): real and available (`ScopeCapability.label`,
   confirmed via the local harness's own `bootstrap.ts` L198, `label: 'local-harness
   (LocalStack)'`), but too narrow and brittle to be a real product mechanism — it would only
   ever work for this one harness's own hardcoded label string, not a general "is this a demo
   account" concept.
2. **`incident.triggered`'s `entity.kind`/`entity.id`** (structured fields, distinct from
   free-text `title`/`narrative`): DEFINITIVELY RULED OUT by direct reads of every trigger
   normalizer in `apps/core-api/src/triggers/normalize.ts` — `entityHints` is built directly
   from each provider's own incoming webhook payload content, for EVERY source: CloudWatch's
   `Namespace`/`Dimensions` come from `body['Trigger']` (the alarm-owner's own configured
   values); Datadog's `entityHints: tags` is the raw, unfiltered webhook `tags` array;
   PagerDuty/GitHub/Coralogix/Sentry all pull from their own payload's service/project/
   application fields; Opsgenie's `firstTag(alert)` reads the alert's own free-form tags, and
   that normalizer's own docstring states explicitly: "this sits behind a PUBLIC endpoint, so
   its input is fully attacker-controlled" — true even for the AUTHENTICATED path (the
   comment continues: "the Opsgenie controller calls it directly, having already
   authenticated the delivery" — authentication of WHO sent it says nothing about whether
   WHAT they sent is trustworthy). There is no field anywhere in this codebase, derived from
   incident/alert content, that is genuinely text-free in the sense the invariant requires.

**Decision, implemented**: neither candidate signal was used. Instead, the unconditional
splice is REMOVED entirely — `deriveLiveResources` no longer adds the six CloudFront-only
demo keys for anyone. CloudWatch becomes exactly the same as every other connected source
(a generic `${source}/query` slot only), which is 112-diagnosis-run-scope-fix's own
already-established pattern for every OTHER integration — not a new mechanism to get wrong
a second time, just removing CloudWatch's special case. Verified safe: neither
`dashboard-live-demo.integration-spec.ts` nor `libs/diagnosis-agent/src/scenario.mjs`'s
fixture/eval path calls `deriveLiveResources` at all (both build scope independently); the
only tests asserting canonical-key presence were `opening-context.spec.ts`'s own, corrected
alongside this fix to assert the new, safer behavior. 1311/1311 core-api tests pass.
`_canonicalResources` stays as an ignored, underscore-prefixed parameter (not removed
outright) purely so no call site's signature needs to change — a real, deliberate,
documented no-op, not a silent regression. FR-001/002/SC-001 are un-deferred in spec.md.

**Real bug found and fixed in the same investigation, unrelated to the above**: while
verifying why org-memory citations kept failing to match (0 of 4 real live attempts across
this whole feature line), direct tracing found `libs/org-memory/src/relevance.ts`'s
`computeTags` never splits a hyphenated slug into component words. A real live run's
`query_org_memory` call used topic `'core-api-db-pool-exhausted'` — reproduced directly:
`computeTags('core-api-db-pool-exhausted')` returned exactly one token, the whole string,
which could never overlap with the target entry's own naturally-tokenized tags (`'pool'`,
etc., computed from ordinary hypothesis-sentence text). Fixed by dual-emitting both the
whole compound token (preserving exact-identifier matching for real service/subject names
like `checkout-api`, unaffected) and its hyphen-split parts. 42/42 org-memory tests pass.

**Corrected, 2026-08-20 (operator caught this)**: a follow-up live harness run showed
`org-memory-cited`/`org-memory-citation-visible` PASSING for the first time — initially
reported as a decisive result. It is real but materially weaker than first framed. Direct
DB inspection showed BOTH `query_org_memory` calls used the identical topic
`'core-api-db-pool-exhausted'` — literally the incident's own `title`, not a topic derived
from the model's actual findings. All incidents this harness sequence creates share that
exact title (same scenario, run twice), so the one-word (`'pool'`) match succeeding is
largely an artifact of near-identical incidents by construction. Tested directly:
`computeTags('checkout-api-slow-queries')` (a different, plausible real title) against the
same entry produces ZERO overlap. **The hyphen-splitting fix remains real and correctly
scoped to the bug it targets** — it does not, and was never going to, make pure keyword
matching relate two incidents that don't already share surface vocabulary. That is a
separate, larger, pre-existing limitation (this module's own header: "deliberately NOT
semantic/embedding-based... a later enhancement", feature 054) — not resolved this pass,
recorded honestly rather than implied fixed. Two real follow-up candidates, neither
attempted: (a) instruct the model to choose a topic reflecting symptoms/findings rather
than echoing the incident title/entity; (b) semantic/embedding-based matching (the
`vector` Postgres extension has sat enabled, unused, since migration `0007`).

## R2 — Story 2, part A: `add_widget` has no feedback channel at all today

**Traced precisely, unchanged by the review.** `libs/diagnosis-agent/src/tools.mjs`'s
`add_widget` callback calls `ports.widget(spec)` and returns a hardcoded success string
**without awaiting it**. `apps/core-api/src/diagnosis/diagnosis.service.ts`'s `widget:`
port wraps the real work — `buildAndRenderWidget`'s multi-stage codegen → build → sign →
sandbox-execute pipeline — in `enqueueTask(...)`, explicitly fire-and-forget. The model is
told "created" the instant it calls the tool, regardless of whether the build ever
succeeds.

**Correction (2026-08-20, S4)**: `enqueueTask` (`diagnosis.service.ts` L236-238) is an
arrow function with a braced body that reassigns the module's own `queue` promise chain —
it returns `undefined`, not the chained promise. Threading a real outcome back to
`add_widget`'s closure requires changing `enqueueTask`/the `widget:` port to actually
return (or otherwise expose) the chained promise's eventual result, not just changing
`add_widget`'s own callback — a real, separate edit the original draft glossed over.

## R2a — Story 2, part B: a SECOND, previously undocumented hardcoded catalog governs whether a widget can exist at all

**New finding (2026-08-20, from the senior review, M2) — this is the load-bearing
correction to Story 2.** The widget data path resolves a resource through a catalog no
prior document in this feature named: `apps/core-api/src/dashboards/live-resource-catalog.ts`.
`buildLiveResourceResolver` maps exactly 8 metric keys and 4 log keys (the CloudFront-5xx
and payments-degraded demo scenarios only) and **returns `null` for anything else** —
`mapWidgetRequest` (`apps/core-api/src/dashboards/widget-request.ts` L69-98) carries no
`params`, so nothing downstream can supply a namespace/metric/dimensions for a resource
this catalog doesn't recognize.

For `db-pool-exhaustion`, the real seeded telemetry is `Landfall/CoreApi` /
`DbPoolConnectionsInUse` with `Service=core-api`
(`libs/simulation/src/scenarios/db-pool-exhaustion.ts` L25-37). The agent CAN query it
(the generic `cloudwatch/query` scope slot, with explicit `params`, already reaches it —
confirmed live, this is exactly how the concluding hypothesis got its evidence) but CANNOT
build a widget of it: `buildWidgetSpec` (`libs/diagnosis-agent/src/codegen.mjs` L44-58)
emits `{source, operation, resource}` with no params, and the resolver has no handle for a
generic `cloudwatch/query` resource.

**This means the live observation that originally motivated Story 2** (a 75%-confidence
DB-pool-exhaustion conclusion with no chart of that metric) **was likely never caused by
the fire-and-forget gap (R2) at all** — the chart was structurally unbuildable regardless
of retry logic, because no code path could ever resolve that resource into a renderable
widget. R2's fire-and-forget fix is still real and worth doing (a widget that silently
"succeeds" from the model's point of view when it hasn't is a genuine defect independent of
this), but it does not by itself deliver FR-003.

**Attempted fix #1, reverted (2026-08-20, implementation-time, not caught by the senior
review since it required tracing one level deeper)**: widening `add_widget`'s tool schema
with optional `operation`/`params` (mirroring `query_metric`'s shape), threaded through
`buildWidgetSpec` → `mapWidgetRequest` → the widget module's `Invocation`, on the theory
that `SignalsDataProxy.fetch`'s existing null-resolver fallback (L37-39, using
`invocation.operation`/`invocation.params` when the resolver returns `null`) would pick
them up. **Traced one level further and found this doesn't work**: the widget module never
constructs a rich `Invocation` at all — `libs/dashboard-engine/src/host/host.ts` L176 is
the SINGLE, exact call site that builds every widget's data request, and it hardcodes
`params: { resource }` unconditionally. There is no channel, at any layer, for a widget's
own fetch to carry anything beyond the bare resource key — unlike the agent's `query_metric`
tool calls, which DO carry real params directly in the tool call itself. This edit was
implemented, found to be dead code (the params could never reach `host.ts`'s hardcoded
construction), and reverted in full.

**Attempted fix #2, also found insufficient**: since the only real channel is a
resolver-table entry (the existing 12-key pattern), extend `live-resource-catalog.ts` with
named entries for `db-pool-exhaustion`'s real metrics (`Landfall/CoreApi`/
`DbPoolConnectionsInUse` etc., `libs/simulation/src/scenarios/db-pool-exhaustion.ts`
L25-37). This fails for a different reason: the scope-resource KEY the agent actually uses
for these metrics is the single, shared, generic `cloudwatch/query` slot
(`widenResourcesForConfiguredSources`) — the SAME key every non-demo scenario's metrics
use. A resolver-table entry keyed on that literal string cannot distinguish "the DB-pool
metric" from any other metric sharing the same generic slot; it would resolve to one fixed
metric regardless of which one a given widget request was actually about.

**Attempted fix #3, confirmed entangled with R1's deferral**: give `db-pool-exhaustion` its
own NAMED resource key (mirroring the 6 CloudFront keys), splicing it into
`ctx.scope.resources`. This requires editing `opening-context.ts`'s `deriveLiveResources` —
the exact function R1's fix was deferred from touching. Worse than merely re-touching a
deferred file: `deriveLiveResources`'s `canonicalResources` argument
(`diagnosis.service.ts` L351, `chat-reaction.service.ts` L324) is not scenario-specific —
it is `engine.SCENARIO.ctx.scope.resources`, a single fixed list (the eval fixture's own,
currently the CloudFront-5xx demo) spliced UNCONDITIONALLY into every incident's scope
regardless of what's actually running. Adding DB-pool's keys there would not just touch
the deferred file, it would make the exact problem R1 documents WORSE — DB-pool keys would
now leak into CloudFront incidents too, not only the reverse.

**A genuinely structured (non-free-text) signal does exist** — `opening-context.ts`'s own
`deriveOpeningNarrative` (L48-56, L71-84) distinguishes `entity.kind`/`entity.id` (from
`incident.triggered`'s platform-normalized payload, set only when `origin === 'trigger'`)
from the free-text `title`/`rawSummary`/`narrative` fields the senior review correctly
flagged — a materially different trust class in principle. But whether `entity.kind`/
`entity.id` are genuinely attacker-proof depends on a real, separate subsystem this pass
has not examined at all: whether the trigger-ingest webhook pipeline authenticates that an
incoming alert's `entity` fields actually came from the organization's own connected,
authenticated integration, or simply copies whatever the incoming webhook body claims. If
the latter, `entity.kind`/`entity.id` are no more trustworthy than `title` — just via a
structured-field injection vector instead of a prose one. Verifying this needs reading
`apps/core-api/src/triggers/*`'s webhook signature/auth validation, not yet done.

**Final decision (operator-confirmed, 2026-08-20)**: defer FR-003 alongside R1/FR-001/002
rather than continue investigating the trigger-auth question under time pressure — three
independently-reasoned dead ends on the same requirement, discovered by tracing
progressively deeper each time, is a strong signal this needs its own dedicated design
pass (verifying trigger-webhook authentication first) rather than a mechanism decided
inside an already-long implementation session. `live-resource-catalog.ts`,
`opening-context.ts`, `widget-request.ts`'s `AgentWidgetSpec`/`mapWidgetRequest`, and
`codegen.mjs` are all UNCHANGED by this feature — every attempted edit to them was
reverted. What ships this pass instead: R2's fire-and-forget fix (below) stands
independently — `add_widget` no longer reports success unconditionally regardless of real
outcome, a genuine, separable defect worth fixing on its own regardless of which resources
can ever become charts.

**Retry mechanism, corrected (S9/S10)**: `buildWidgetSpec`'s `widgetId` is a **deterministic
function of the resource** (`'w-' + resource.replace(/[^a-z0-9]+/gi,'-')`,
`codegen.mjs` L45) — a retry against the same resource produces the SAME `widgetId`, not a
new one (data-model.md's original claim that a retry gets a new id was wrong, corrected
there). What the model can actually vary on retry is `widgetType`/`transform`/`title`/
`rationale` — `check_widget_status`'s consumer must be told which of those varied, and
FR-004's "genuinely different approach" means one of those parameters actually changes
between attempts, not just a repeated identical call. A failure whose stage is `'scope'`
(the resource was never resolvable at all — expected for the many resources
`live-resource-catalog.ts`'s unwidened 12-key map doesn't cover, per R2a's final decision)
cannot be fixed by varying `widgetType`/`transform` — the bounded-retry logic must
recognize that stage as terminal-on-first-failure, not retry it 3 times pointlessly.

**`check_widget_status`'s contract, corrected (S4)**: because `buildAndRenderWidget`'s
pipeline is genuinely slow (7 sequential timeline appends + codegen/self-debug + sandbox
execute, all serialized on the same `queue` promise chain every timeline append already
uses), a `pending` status is the COMMON case immediately after `add_widget`, not an edge
case. The tool's description and the system-prompt instruction around it must tell the
model explicitly: a `pending` result means "do something else now, do not immediately
re-check" — otherwise this tool reintroduces exactly the wasted-round-trip pathology R1/R2a
exist to remove. A cap on `check_widget_status` calls per resource (not just on
`add_widget` retries) is needed for the same reason.

## R3 — Story 3: enforcing org-memory consultation, corrected design

**Traced precisely, core mechanism unchanged, failure-mode handling corrected.** The
investigation runs as a single `agent.invoke()` call (`runner.mjs` L37) — the Strands SDK
owns the entire multi-turn tool-use loop internally; the application has no per-turn hook
between tool calls. `buildTools` is confirmed called fresh once per investigation
(`runner.mjs` L24, verified: no caching/reuse across runs), so a closure-scoped guard
variable has exactly the right lifetime.

**Corrected design (2026-08-20, S1/S2)**: the original draft proposed `raise_hypothesis`
rejecting with a `REJECTED:`-string and relying on the model to retry with
`query_org_memory` first. Two problems the review found: (S2) there is no in-repo evidence
a model actually retries-with-a-different-approach after a `REJECTED:` string — every
existing test only asserts the string is returned, never that a retry follows, and feature
120's own recorded evidence points the other way (repeat-loop behavior on rejection-shaped
situations). (S1) The deployed production model is Amazon Nova Lite
(`libs/diagnosis-agent/src/model.mjs` L15 — corrected from this spec's original "Bedrock/
Claude" framing, N6), smaller than the local `qwen3-coder:30b` — a real risk that a
rejection loop ends in `agent.run.gaveup` (zero hypothesis) rather than a cited one,
which is a worse outcome than today's "uncited but present" hypothesis.

**Revised mechanism**: `raise_hypothesis`'s callback, on its FIRST call in a run where
`orgMemoryConsulted` is still `false`, does not merely reject — it performs the
consultation itself (`ports.orgMemory.query(ctx, i.statement)`, using the hypothesis's own
statement as the topic, the same call `query_org_memory`'s callback already makes), marks
`orgMemoryConsulted = true`, folds any match into the citation path exactly as an
explicit `query_org_memory` call would, and THEN proceeds to `ports.hypothesis(i)` — no
rejection, no dependency on the model retrying anything. If the model DID call
`query_org_memory` itself earlier in the run (the common, preferred case — it lets the
model choose a more deliberate topic before it has settled on final wording), that flag is
already `true` and `raise_hypothesis` proceeds exactly as it does today, unchanged. This
makes FR-006 a hard guarantee with zero new stall/give-up risk (closing S1), and removes
the untested "REJECTED causes a retry" premise entirely (closing S2) — there is no
rejection-and-hope step in the revised design at all.

**Observability, corrected (M7)**: `query_org_memory`'s callback never calls
`ports.narrate` today — no timeline event records that it ran, at all, whether called by
the model or (per the revision above) by the guard itself. This is a real gap: without a
narrated event, nothing in the incident's own record — or the local harness's timeline-based
checks — can distinguish "consulted, found nothing" from "never consulted." The revised
design adds a narration call (mirroring `query_metric`'s existing `ports.narrate({kind:
'query', ...})` pattern) whichever path satisfies the guard, so `agent.query`-shaped events
(or a small dedicated `kind`) make the consultation genuinely observable — this is also
what makes quickstart.md's verification plan implementable at all (corrected there).

**SC-004, corrected (M7)**: "org memory is actually consulted before concluding in 100%"
now reads precisely as "no run reaches a concluded hypothesis without a consultation having
happened" — it does NOT mean every run reaches a hypothesis (a run can still legitimately
give up via the existing `DIAGNOSIS_RUN_TIMEOUT_MS`/`withDeadline` mechanism, unrelated to
this guard). spec.md corrected accordingly.

**Noted, not adopted this pass (S3)**: `@strands-agents/sdk`'s `Agent` supports
per-invocation budget caps (`options.limits = { turns, outputTokens, totalTokens }`,
returning a `stopReason` like `'limitTurns'`) that `runner.mjs` does not currently use
(only `cancelSignal` is passed). This is a real, already-installed affordance relevant to
Story 5's round-trip measurement and to bounding non-convergence generally by turn count
rather than only wall-clock deadline — worth a future task, not required for Story 3's own
fix (the closure guard doesn't need it), recorded here so it isn't lost.

## R4 — Story 4: client-side-only signal, corrected sharing mechanism

**Traced precisely, one premise inverted (M1).** `apps/core-api/src/diagnosis/reaction-policy.ts`'s
`isDirectedAddress` is a pure, dependency-free, already-exported function.
`messageRenderers.tsx`'s `renderMessage` (`case 'chat.message'`) builds a `HumanBubble` per
message, which already has precedent for a small supplementary line below a human's own
bubble (the existing `answers`/`answered by` mechanism, feature 20260817-095429).
`RenderContext` already carries several optional, additively-introduced fields the same
way (`answers`, `appliedExternally`).

**Original draft's premise (WRONG, corrected 2026-08-20)**: "both `apps/web` and
`apps/core-api` already import from `@landfall/contracts`". The review found the exact
opposite in both cited files: `apps/web/src/api/slo.ts` L7-9 and `apps/web/src/api/orgSignin.ts`
L10-13 both explicitly document that **`apps/web` never imports server-side `@landfall/*`
packages** — "the web app has no path alias for it and every other module here does the
same." A repo-wide search confirms zero real imports. Mechanically: `apps/web/vite.config.ts`
has no `resolve.alias` and no tsconfig-paths plugin, so even though `tsconfig.base.json`
declares the path (letting typecheck pass), the Vite dev server and production bundle would
fail to resolve the import at runtime — a defect that would only surface at build/run time,
not typecheck, making it a genuinely dangerous premise to have shipped on. Also,
`libs/contracts/src/index.ts` re-exports the generated API client and every zod DTO —
importing it into the browser bundle would pull all of that in regardless.

(The narrower, correct half of the original premise: `libs/contracts` DOES already hold
plain runtime predicate functions, not only types — `isHumanOnlyEventType`
(`libs/contracts/src/dto/incidents.ts` L40), `subjectForEvent` (`src/events.ts` L46) — so a
predicate function is not a category error for that package in principle. Only the
"apps/web already imports it" claim was wrong.)

**Decision (2026-08-20)**: do NOT move `isDirectedAddress` into `libs/contracts`. Instead,
duplicate its ~4-line regex logic directly in `apps/web/src/features/warroom/` as a small,
local pure function, with a comment pointing at `reaction-policy.ts` as the canonical
source of truth and instructing future edits to keep both in sync (mirrored by a matching
unit-test case set in each location, so a future edit to one that isn't mirrored in the
other fails a test rather than silently drifting). Given how small and stable this
predicate already is (unit-tested, feature-complete, not expected to change independent of
a deliberate directedness-convention change), duplication with a sync discipline is lower
risk than adding a Vite alias that pulls the whole `@landfall/contracts` surface
(generated API client included) into the browser bundle for one 4-line function.

**Frontend integration points, named precisely (N7)**: `messageRenderers.tsx`'s
`renderMessage` `chat.message` case is where the indicator renders; `RenderContext` gains
an additive `incidentOpen?: boolean` field; `ChatStream.tsx` (where `RenderContext` is
actually constructed) and `RoomPanel.tsx`/`WarRoomPage.tsx` (which already have the
incident's status in scope for the page's own status badge, confirmed —
`WarRoomPage.tsx` L269's `archived` check) are the real call sites needing the new field
threaded through, not the placeholder path the original plan.md left unresolved. An
existing test file, `messageRenderers.test.tsx`, is the right place for new coverage.

**Corrected scoping (M4-parallel findings S5/S6/S7, folded into spec.md's own 2026-08-20
Clarification)**:
- **Sender-only is not achievable**: `apps/web/src/app/useCurrentUser.ts` deliberately never
  exposes a raw actor id (an existing, unrelated identity guardrail, feature 024); `MeProfile`
  carries only `displayName`/`email`/`kind`/`analyticsId`/`sessionOrganization`. Scoping the
  indicator to "only the sender sees it" would require adding an id-exposure path this
  feature has no reason to open. Relaxed to "visible to anyone viewing the room" — spec.md
  corrected.
- **`isIncidentOpen` vs. the frontend's own status check**: `reaction-policy.ts`'s
  `isIncidentOpen` only excludes `closed`/`resolved`; a third, independent list,
  `TERMINAL_INCIDENT_STATUSES = ['resolved','closed']`
  (`apps/core-api/src/incidents/incident-events.ts` L331), already exists and agrees.
  `WarRoomPage.tsx`'s own `archived` check is a further, third status this feature's
  `incidentOpen` field must also exclude, matching FR-008's "open incident" framing —
  implementation should treat `incidentOpen` as "not any of resolved/closed/archived,"
  consolidating rather than adding a fourth definition.
- **Human-only**: `chat.message` events are not always human-authored — agent/edge
  contributions can share the same event type (`opening-context.ts` L87 filters
  `actorType === 'human'` for exactly this reason). `renderMessage`'s `chat.message` case
  has no such filter today; the new indicator logic must add one, matching
  `shouldReact`'s own `actorType === 'human'` gate (`reaction-policy.ts` L78).

## R5 — Story 5: measurement only, no mechanism decision needed

Unchanged by the review. No source change required to conduct the measurement — reuses the
existing local-harness runs with one tool's params (e.g. `query_metric`'s `limit`/window
size) widened for one comparison run, holding scenario and model fixed. R3's noted (not
adopted) SDK turn-limit affordance (`options.limits`) may be a useful instrument for this
measurement specifically (bounding by turn count makes a "round-trips saved" comparison
cleaner than wall-clock alone) — worth considering at the task-writing stage.

## R6 — Buy/Adopt over build

No new external dependency. Every mechanism (R2a's generalized widget resolver mirroring
`live-data.ts`'s existing generic-route pattern, R3's closure-scoped self-satisfying guard,
R4's duplicated pure function with a sync-test discipline) is additive to, or a direct
mirror of, a pattern already established somewhere in this exact codebase. **Correction
(S3)**: the original draft's "no external option was relevant" was incomplete — the
already-installed `@strands-agents/sdk`'s own turn/token budget affordance (R3's noted item)
IS relevant and unused; noted as a real candidate for Story 5 rather than treated as
nonexistent. Principle I remains PASS: using more of an already-adopted dependency is the
buy/adopt-over-build outcome, not a violation of it.
