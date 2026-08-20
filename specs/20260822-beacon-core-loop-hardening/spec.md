# Feature Specification: Beacon Core Investigation Loop Hardening

**Feature Branch**: `20260822-beacon-core-loop-hardening`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "A dedicated follow-up bundling six real, evidenced findings surfaced during feature 119/120's live local-harness runs and live browser verification — all sharing the same core investigation/widget/chat code path, affecting every deployment (Bedrock/Claude in production too, not just the local harness): (1) a stale resource catalog offers scenario-irrelevant resources as discoverable regardless of what actually exists for the running incident, wasting tool calls on guaranteed failures and likely contributing to non-convergence. (2) the agent should know in advance what it can actually build from the resources that exist, rather than discovering failure after attempting. (3) widget creation should retry until success rather than leaving a failed widget as an end state, and should proactively build the metric-specific chart widgets relevant to its own stated hypothesis — confirmed live: a real investigation concluded 'database connection pool exhaustion' with 75% confidence but never rendered a chart of that metric. (4) whether richer per-call tool results would reduce the many-small-round-trips pattern observed driving smaller models into non-convergence loops. (5) org-memory citation reliability — 0/3 clean runs ever had the org-memory tool actually called during a related second investigation despite an explicit instruction to do so; the mechanism itself (citation write/read, and automatic extraction on incident resolve) is confirmed real, but whether an investigation actually consults it is unreliable. (6) a plain, undirected human chat message in an active war room got zero response and no visible cue why, which reads as the agent ignoring them."

## Clarifications

### Session 2026-08-19

- Q: Story 3 (org-memory reliability, FR-006/SC-004) — should the fix guarantee org memory
  gets consulted, or just make it more likely? → A: Enforce it deterministically — the
  agent cannot reach a concluded hypothesis without a org-memory consultation having
  happened first in that run, not merely a tuned probability.
- Q: Story 4 (chat acknowledgment, FR-008/SC-005) — how should the "not directed at Beacon"
  signal be shown? → A: A UI-only hint visible to the sender (e.g. an inline indicator on
  their own message) — not a new durable timeline event.

### Session 2026-08-20 (post senior design review)

A mandatory senior design review (constitution v1.4.1) found Story 1's originally-planned
fix mechanism would have made Beacon's investigation scope depend on incident/alert text —
breaching a documented, unit-tested invariant (`opening-context.ts`) that scope membership
must never be influenced by untrusted text, to prevent prompt-injection-style scope
widening. Two ways forward were possible: (a) a text-free fix using only a structured,
server-known signal (which account/connection is being read), or (b) defer Story 1's fix
entirely to a dedicated follow-up with more design time, shipping Stories 2-5 now.
- Q: Which way forward for Story 1? → A: **Defer.** Story 1 remains in this spec as a real,
  evidenced finding (the problem is confirmed and worth fixing), but its concrete fix is
  out of this pass's implementation scope — tracked as a follow-up, not implemented here.
  Stories 2-5 proceed. See FR-001/002 and SC-001 below, now marked deferred.

The same review also found: Story 2's "build the chart backing the hypothesis" (FR-003)
depends on a SECOND, previously undocumented resource catalog
(`apps/core-api/src/dashboards/live-resource-catalog.ts`) that has no entry for the
DB-connection-pool metric (or most other non-demo metrics) — the real reason the observed
live run never got its chart, independent of the fire-and-forget gap this spec originally
attributed it to.

### Session 2026-08-20 (continued — implementation-time findings, deeper than the review reached)

Direct source tracing during implementation (not caught by the senior review, which did
not trace this deep) found FR-003 cannot be cleanly separated from Story 1 after all:

1. A widget's real data request is built at exactly one call site
   (`libs/dashboard-engine/src/host/host.ts`), which hardcodes `params: { resource }` —
   there is no channel for an agent to pass richer provider params (Namespace/MetricName/
   Dimensions) through to a widget's own fetch, unlike its `query_metric` tool calls,
   which do carry such params. This rules out a "thread the agent's own params through"
   fix (briefly attempted, then reverted).
2. The only real fix is therefore a resolver-table entry, the same shape as the existing
   12 — but the scope-resource KEY the agent actually uses for `db-pool-exhaustion`'s
   metric is the generic, shared `cloudwatch/query` slot, the SAME key every non-demo
   scenario's metrics share. A table entry keyed on that shared string cannot distinguish
   "the DB-pool metric" from any other metric using the same generic slot.
3. Giving `db-pool-exhaustion` its own NAMED resource key (mirroring how the 6 CloudFront
   keys work) requires splicing it into `ctx.scope.resources` — which is `opening-
   context.ts`'s `deriveLiveResources`, the exact function Story 1's fix was deferred
   from touching. Worse: its `canonicalResources` argument is not scenario-specific — a
   single fixed list spliced unconditionally into EVERY incident's scope. Adding
   DB-pool's keys there would not just touch the deferred file, it would make the
   deferred problem worse (DB-pool keys would now leak into CloudFront incidents too).
4. A structured (non-free-text) scope-relevance signal DOES exist —
   `incident.triggered`'s normalized `entity.kind`/`entity.id` fields, distinct from the
   free-text `title`/`narrative`/`rawSummary` fields the original review correctly flagged
   — but whether those fields are genuinely attacker-proof depends on a real, separate
   subsystem this pass has not examined at all: whether the trigger-ingest webhook
   pipeline authenticates that an incoming alert's `entity` fields actually came from the
   organization's own connected integration, or merely copies whatever the webhook body
   claims. Verifying that (and, if needed, hardening it) is real, additional, and
   security-sensitive work — reopening it briefly, then deliberately closing it again
   rather than guessing under time pressure a second time.

- Q: Given this, how should Story 2 proceed? → A: **Defer FR-003's "chart for the
  hypothesis's own metric" requirement alongside Story 1** — same root cause, same
  follow-up. Story 2 ships this pass with everything that IS clean and independently
  verified: `add_widget` gets real pass/fail feedback (replacing today's unconditional
  "created" response, regardless of what the build pipeline actually does), a bounded
  retry that varies its approach, and a new `check_widget_status` tool. Story 2's own
  Acceptance Scenario 1 (chart rendering) and FR-003/SC-002 are marked deferred below,
  alongside FR-001/002/SC-001.

### Session 2026-08-20 (continued — Story 1 RESOLVED, not deferred after all)

The operator asked to continue fixing the deferred findings. Reopening the trigger-webhook
authentication question this time (rather than deferring it again) settled it
conclusively: direct reads of every trigger normalizer in `apps/core-api/src/triggers/
normalize.ts` (CloudWatch, Datadog, PagerDuty, GitHub, Opsgenie, Coralogix, Sentry) confirm
`entity.kind`/`entity.id` are built directly from each provider's own incoming webhook
payload content — Opsgenie's own normalizer docstring states plainly that this content "is
fully attacker-controlled" even after webhook signature verification (a valid signature
proves who sent the webhook, not that its content is trustworthy). **There is no text-free
signal derived from incident/alert content anywhere in this codebase that could safely gate
scope membership** — confirming, not just theorizing, that the original text-dependent
design (and the `entity`-field variant considered as an alternative) were both genuinely
unsafe, not merely under-verified.

This resolves the question definitively rather than leaving it open: the ONLY genuinely
trustworthy, non-payload-derived signal available anywhere is which INTEGRATIONS/
CONNECTIONS an organization has configured — already exactly what `deriveLiveResources`
uses for every OTHER connected source via `widenResourcesForConfiguredSources`. CloudWatch
was the one source special-cased to ALSO receive six hardcoded demo-scenario resource keys
unconditionally. Removing that special case — not inventing a new, narrower, comparably
risky signal — closes the finding completely: verified live that neither
`dashboard-live-demo.integration-spec.ts` nor the fixture/eval scenario path actually
depends on this splice (both build their own scope independently), so nothing that
mattered broke.

- Q: How should Story 1 ship? → A: **Implemented and verified, not deferred.**
  `deriveLiveResources` no longer splices the six CloudFront-only demo keys into any
  organization's scope; every source, CloudWatch included, now gets only its own generic
  `${source}/query` slot. 1311/1311 core-api tests pass. FR-001/002/SC-001 below are
  UN-deferred — implemented, real, and evidenced.
- Story 2's FR-003 (chart for the hypothesis's own metric) remains separately deferred —
  this fix removes the leak, it does not add a new resolver entry for
  `db-pool-exhaustion`'s own metric, so that specific gap (a different, still-open
  finding) is unaffected by this resolution.

Also fixed this same session, a distinct real bug found while investigating why the
org-memory citation checks kept failing (0 of 4 real live attempts across this whole
feature line): `libs/org-memory/src/relevance.ts`'s `computeTags` never split a
hyphen-joined slug into its component words. A live run's own `query_org_memory` call used
topic `'core-api-db-pool-exhausted'` — a single unsplittable token that could never overlap
with the naturally-tokenized tags (`'pool'`, etc.) on the entry it should have matched.
Reproduced directly against the real entry text and the real query topic from a live run;
fixed by dual-emitting both the whole compound token (preserving exact-identifier matching
for real service/subject names like `checkout-api`) and its hyphen-split parts. 42/42
org-memory tests pass, including a new one reproducing the exact real failure.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The agent only pursues resources that actually exist for this incident (Priority: P1, RESOLVED — see Clarifications, 2026-08-20 continued)

An investigator (human or agent) watching Beacon work wants every tool call it makes to be
aimed at something that could plausibly answer the question — not repeatedly hitting a log
group or metric that was never wired up for this incident's services, burning through its
own budget on calls that were always going to fail.

**Status**: implemented and verified. The unconditional splice of six CloudFront-only demo
resource keys into every CloudWatch-connected organization's scope is removed —
`deriveLiveResources` now treats CloudWatch the same as every other connected source (a
generic `${source}/query` slot, nothing more). The originally-considered text-dependent fix
mechanisms (incident narrative, then `entity` fields) were both confirmed genuinely unsafe
by direct source verification, not merely deferred on suspicion — removing the special case
rather than inventing a new gate is what actually shipped.

**Why this priority**: Directly measured at up to 40% of a real run's tool calls wasted this
way, and the leading suspected contributor to the non-convergence loops that made some
scenarios fail outright in feature 120's own testing. Fixing this raises the ceiling on
every other story below — deferring it does not lower its priority, only its sequencing.

**Independent Test**: Trigger an investigation against an incident whose services only have
a known, narrow set of real metrics/log groups. Confirm the agent's discovery/query calls
are scoped to that real set and it does not repeatedly query a resource that was never
going to exist for this incident.

**Acceptance Scenarios**:

1. **Given** an incident whose implicated services have a specific, known set of real
   metrics and log groups, **When** Beacon investigates, **Then** it does not query a
   resource that isn't actually associated with those services.
2. **Given** the agent is deciding what to check next, **When** it considers a candidate
   resource, **Then** it can tell in advance whether that resource is real for this
   incident's services, rather than only finding out by attempting the call and getting a
   not-found result.

---

### User Story 2 - A widget failure is never silently reported as a success, and keeps trying until it works (Priority: P1; chart-for-hypothesis-metric DEFERRED — see Clarifications, 2026-08-20)

A person reading the incident's dashboard wants a widget that failed to render to actually
say so and get retried — not silently report "created" while the real build fails in the
background — and, when possible, to see the specific evidence behind Beacon's stated
conclusion.

**Status**: the "render the hypothesis's own metric as a chart" half of this story
(originally its central motivation) is DEFERRED alongside Story 1 — implementation-time
tracing found it requires the same scope-resource mechanism Story 1's fix was deferred
from touching (Clarifications, 2026-08-20 continued session). What remains fully in scope
and independently valuable: `add_widget` currently reports success unconditionally,
regardless of whether the real build ever succeeds (a genuine defect on its own, unrelated
to which resources are chartable) — this story fixes that, with real bounded retry.

**Why this priority**: Even without the deferred chart-rendering half, a tool that always
claims success regardless of outcome is a real, independently-worth-fixing defect — an
agent (or a human reading its trace) cannot trust ANY of its widget-building claims today.

**Independent Test**: Force a widget-build attempt to fail; confirm the agent's next tool
call learns the real outcome (not an unconditional "created"), and that it retries with a
genuinely different approach before giving up.

**Acceptance Scenarios**:

1. **Given** a widget build attempt fails for a reason that could plausibly succeed on
   retry (e.g. a transient error, or a build approach that could be varied — a different
   widget type or transform), **When** the agent has budget remaining, **Then** it retries
   with a genuinely different approach rather than repeating the identical attempt or
   leaving the failure as the widget's final state.
2. **Given** a widget build has failed repeatedly against a resource that genuinely cannot
   supply what's needed, **When** the agent has exhausted a reasonable number of attempts,
   **Then** it stops retrying and the failure is visibly recorded, rather than looping
   forever.
3. **Given** a widget build attempt succeeds, **When** the agent (or a human reading the
   trace) checks its status, **Then** it correctly reports success — this story's fix does
   not merely add pessimism, it makes the reported outcome real either way.

---

### User Story 3 - Org memory actually gets consulted, reliably (Priority: P2)

An engineer relying on Beacon to carry lessons from past incidents forward wants a related
new investigation to actually check org memory before concluding, not just be capable of it
in principle — three independent real attempts never once observed the check happen.

**Why this priority**: This is Landfall's stated differentiator (institutional memory
carried forward automatically) and it currently doesn't reliably happen in practice, only
in theory. Lower priority than Stories 1-2 because it's a reliability/consistency problem
on an already-real, already-working mechanism, not a case where the underlying capability
is broken or missing.

**Additional real fix, beyond this story's original scope, WITH a real remaining
limitation (Clarifications, 2026-08-20 continued, corrected)**: even when the consultation
reliably happens (this story's own fix), the citation could still fail to match for an
unrelated reason — `libs/org-memory/src/relevance.ts`'s tag-matching never split a
hyphenated slug into words, so a model-chosen topic like `'core-api-db-pool-exhausted'`
could never overlap with an entry's own naturally-tokenized tags. Fixed by dual-emitting
both the whole compound and its parts.

**Operator-caught correction**: a live run's resulting PASS was initially reported as
proof this works end-to-end — it does not, fully. Both queries in that run used the
identical topic `'core-api-db-pool-exhausted'`, literally the incident's own title (all
incidents in that harness sequence share it, being the same scenario run twice), so the
match succeeding on one generic shared word (`'pool'`) is largely an artifact of
near-identical incidents by construction. Tested directly: a genuinely different, plausible
title (`'checkout-api-slow-queries'`) produces zero overlap with the same entry. The
hyphen-splitting fix is real and correctly closes the specific bug it targets; it does
NOT make org-memory's pure keyword-overlap matching (a pre-existing, documented design
limitation, feature 054) relate two incidents that don't already share surface vocabulary
— that broader question remains open, not resolved this pass.

**Independent Test**: Run a related pair of investigations (the second sharing a subject
with an org-memory entry from the first) multiple times; confirm every run that reaches a
concluded hypothesis did so only after an org-memory consultation, with no exceptions —
this is a structural guarantee to verify, not a rate to sample.

**Acceptance Scenarios**:

1. **Given** an investigation reaches a concluded hypothesis, **When** it does so, **Then**
   an org-memory consultation happened earlier in that same run — enforced as a required
   precondition to raising a hypothesis, not merely a likely behavior. (This guarantees no
   hypothesis is reached without consultation; it does not by itself guarantee every
   investigation reaches a hypothesis at all — an investigation that would give up is
   still allowed to give up, per its existing timeout/deadline behavior.)
2. **Given** an investigation did consult org memory, **When** it finds a relevant prior
   entry, **Then** that entry is cited and visible to anyone reviewing the new incident.
3. **Given** org memory has nothing relevant for the current investigation's subject,
   **When** the required consultation step runs, **Then** it still completes (returning
   "nothing relevant found") and the investigation proceeds — the enforcement guarantees
   the step happens, not that it finds something.
4. **Given** an investigation attempts to conclude without having consulted org memory,
   **When** the enforcement step intervenes, **Then** it does so in a way that cannot
   itself cause the investigation to stall or give up solely because of the enforcement
   (e.g. by resolving the consultation on the investigation's behalf rather than only
   refusing and hoping the agent retries) — the guarantee must not trade "unreliable
   citation" for "unreliable conclusions."

---

### User Story 4 - A plain message in the room during an active investigation gets acknowledged (Priority: P2)

Someone typing directly into an active war room's chat — without prefacing it with
"Beacon," or "@agent" — wants some acknowledgment that their message was seen, rather than
silence that reads as being ignored.

**Why this priority**: A real, observed instance of a human's message going fully
unanswered with no visible explanation is a trust problem independent of whether the
underlying investigation was going well. Lower priority than Stories 1-2 because the
existing directed-address behavior is a deliberate, reasonable design choice (not every
side comment should interrupt the agent) — this story is about closing the visibility gap
around that choice, not necessarily removing it.

**Independent Test**: Post a plain, undirected human message into an active incident's
chat (no "Beacon," prefix, no "@agent"). Confirm anyone viewing the room sees a visible
indicator that it wasn't treated as addressed to Beacon.

**Correction (Clarifications, 2026-08-20)**: the senior design review found "visible only
to the sender" is not achievable without exposing a raw actor identifier the frontend
deliberately does not carry today (an existing, unrelated privacy guardrail, feature 024,
not being revisited here). The indicator is instead visible to anyone viewing the room —
still a UI-only cue, still not a durable timeline event, just not scoped to the sender
alone. This is a small relaxation, not a privacy regression: every viewer already sees the
message's own text; a small indicator about whether it was addressed to Beacon discloses
nothing further about the sender. Also corrected: the indicator applies only to a
human-authored message (an agent/edge-authored `chat.message` is a real, distinct case —
see `reaction-policy.ts`'s existing `actorType==='human'` gate, unchanged by this story)
in an incident whose lifecycle status is open — a closed/resolved/archived room shows no
indicator, matching the underlying reason a reply was never possible there either.

**Acceptance Scenarios**:

1. **Given** an open incident and a plain, human-authored chat message not directed at
   Beacon by name, **When** the message is posted, **Then** anyone viewing the room sees a
   visible indicator on that message explaining it wasn't treated as addressed to Beacon
   (rather than no feedback at all) — a UI-level cue, not a new entry in the incident's own
   durable timeline, and not scoped only to the sender.
2. **Given** a plain message is nonetheless clearly a question or comment about the
   investigation itself, **When** it's posted during an active investigation, **Then** the
   system's behavior toward it (reply vs. no reply, and why) is consistent and
   documented, not arbitrary.
3. **Given** an incident that is closed, resolved, or archived, **When** any chat message
   is viewed on it, **Then** no directedness indicator is shown — the cue exists only where
   a reply was ever actually possible.

---

### User Story 5 - Whether richer per-call results reduce round-trips is actually measured (Priority: P3)

An engineer tuning Beacon's own tool-calling behavior wants to know, with real evidence,
whether returning more data per tool call would reduce the number of round-trips a smaller
model needs to reach a conclusion — right now this is an untested hypothesis, not a
measured result.

**Why this priority**: Lowest priority — this is an investigation/measurement story, not a
guaranteed fix. It may conclude "no material difference," which is itself a valid, useful
outcome. Sequenced last since Stories 1-2's fixes likely already reduce wasted round-trips
by removing guaranteed-failure calls, which could change what this story finds.

**Independent Test**: Compare round-trip counts and convergence outcomes for the same
scenario under the current per-call data density versus a richer one, holding everything
else constant.

**Acceptance Scenarios**:

1. **Given** two otherwise-identical investigation runs differing only in how much data
   each tool call returns, **When** their round-trip counts and outcomes are compared,
   **Then** a real, recorded conclusion exists about whether richer per-call data reduces
   round-trips — not an unverified guess either way.

---

### Edge Cases

- What happens when an incident's services genuinely have zero discoverable metrics/log
  groups (a truly bare LocalStack/cloud setup)? The agent must be able to tell "this
  service was never wired up" apart from "this specific resource query failed" and report
  accordingly, not just find nothing and repeat the same query.
- What happens when a widget keeps failing because the underlying data genuinely doesn't
  exist, not because of a retryable transient issue? Retrying must have a bounded limit
  (Story 2, Acceptance Scenario 3) — infinite retry against a permanently-missing resource
  is its own new failure mode.
- What happens when org memory (Story 3) surfaces an entry that turns out to be irrelevant
  or stale? Consulting it more reliably must not mean blindly trusting whatever it returns
  — the existing citation/visibility mechanism, not blind adoption, remains the guardrail.
- What happens if a future change to Story 4's indicator logic were tempted to also widen
  when Beacon actually replies? It must not — the existing directed-address gate
  (`isDirectedAddress`/`shouldReact`) is unchanged by this story; only a client-side
  indicator is added alongside it. Acceptance Scenario 2 requires that distinction stay
  consistent, not be erased.
- What happens when Story 3's enforcement step itself cannot get a useful answer (e.g. the
  org-memory service is unavailable)? The enforcement must not turn into a stall or a
  given-up investigation solely because of itself (Story 3, Acceptance Scenario 4) — a
  failed/empty consultation still counts as "consulted."
- What happens if Story 5's measurement finds richer per-call data makes no difference, or
  makes convergence worse? That is a valid, real result to record — not a reason to force
  through the change anyway.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001** *(RESOLVED — Clarifications, 2026-08-20 continued)*: The set of resources
  (metrics, log groups) the agent is offered as discoverable for an incident MUST NOT be a
  catalog shared indiscriminately across every incident type — implemented by removing the
  unconditional six-key CloudFront splice from `deriveLiveResources`; every connected
  source (CloudWatch included) now offers only its own generic query slot.
- **FR-002** *(Superseded by the FR-001 fix)*: Originally "the agent can tell in advance
  whether a candidate resource is real" — the actual shipped fix takes a different, safer
  path: rather than teaching the agent to distinguish real from fake resources within an
  over-broad catalog, the catalog itself no longer offers the fake ones. The user-facing
  outcome FR-002 wanted (no wasted calls on resources that were never real) is achieved by
  FR-001's fix directly.
- **FR-003** *(Still DEFERRED — distinct from FR-001/002, NOT resolved by their fix)*: When
  Beacon's concluded hypothesis names a specific metric as evidence, the dashboard SHOULD
  eventually include a widget rendering that metric — via a widget-resolution path general
  enough to render any resource the investigation can query, not only a small pre-registered
  set. FR-001's resolution removes the scope LEAK; it does not add a resolver entry for any
  new metric (including `db-pool-exhaustion`'s own), so this requirement remains open,
  tracked as its own follow-up.
- **FR-004**: A widget build that fails for a plausibly-retryable reason MUST be retried by
  the agent with a genuinely different approach (not a repeat of the identical attempt)
  while retry budget remains. A widget build that SUCCEEDS MUST be reported accurately —
  this pass's real, in-scope fix is that `add_widget` no longer reports success
  unconditionally regardless of actual outcome (today's defect, independent of which
  resources are chartable).
- **FR-005**: Widget-build retries MUST be bounded — the agent MUST stop and visibly record
  the failure once a reasonable attempt limit is reached, rather than retrying indefinitely
  against a resource that cannot supply what's needed.
- **FR-006**: The org-memory consultation step MUST be enforced as a required precondition
  of reaching a concluded hypothesis in every investigation — not merely made more likely —
  against the current baseline of 0 out of 3 real clean runs performing it at all. The
  enforcement mechanism MUST NOT itself introduce a new way for an investigation to stall
  or give up (Story 3, Acceptance Scenario 4).
- **FR-007**: When an investigation does consult org memory and finds a relevant prior
  entry, that entry MUST be cited and visible on the new incident, per the existing
  citation mechanism. When it finds nothing relevant, the required step MUST still
  complete and the investigation MUST proceed rather than stall.
- **FR-008**: A plain, human-authored chat message posted during an open incident that is
  not addressed to Beacon by name MUST result in a visible UI-level indicator on that
  message, shown to anyone viewing the room, explaining why no full reply followed — not a
  new entry in the incident's own durable timeline, and not no feedback at all.
- **FR-009**: The existing directed-address gate that decides whether Beacon replies
  (`isDirectedAddress`/`shouldReact`) MUST remain entirely unchanged by this feature — the
  indicator in FR-008 is an additional, client-side-only signal alongside that gate, never
  a change to when the agent actually reacts.
- **FR-010**: A real, recorded measurement MUST exist comparing round-trip counts and
  convergence outcomes between the current tool-result data density and a richer one, for
  at least one scenario — whichever way the result goes.

### Key Entities

- **Resource catalog** *(resolved, see FR-001)*: The set of metrics/log groups offered to
  the agent as discoverable for a given incident; no longer shares a fixed demo-scenario
  set across every incident type.
- **Widget resolution path** *(deferred, see FR-003)*: What decides whether a scope
  resource can become a rendered widget at all; currently a small, hardcoded,
  non-extensible set — becoming general enough to cover any resource is out of this pass's
  scope, entangled with FR-001/002's own deferred mechanism.
- **Widget build attempt**: A single try at rendering a widget from a resource; needs a
  retry/backoff relationship to prior attempts and a bounded limit.
- **Org-memory consultation**: The act of an investigation querying org memory before
  concluding; currently real but unreliably exercised, and not itself visible on the
  incident's timeline today.
- **Chat directedness signal**: Whatever visible cue tells anyone viewing the room whether
  a given message was treated as addressed to Beacon.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** *(RESOLVED)*: In a real investigation run against an incident with a known,
  narrow set of real resources, zero tool calls target a resource that was never associated
  with that incident's services — achieved structurally: the resource never appears in
  scope at all once `deriveLiveResources` stops offering it.
- **SC-002** *(DEFERRED — see FR-003)*: Not pursued this pass, same reason as SC-001. Once
  designed, the target remains: a concluded hypothesis naming a queryable metric gets a
  dashboard widget rendering it, in every such run.
- **SC-003**: A widget build failure that could plausibly succeed with a different approach
  is retried at least once before being recorded as a final failure. A widget build that
  succeeds is reported as succeeding, not silently indistinguishable from one that failed
  (today's defect — this is the real, in-scope, independently-valuable half of this story).
- **SC-004**: Across at least 5 real clean investigation runs, no run reaches a concluded
  hypothesis without an org-memory consultation having happened first — a structural
  guarantee verified across every run, not a sampled rate. (This does not require every run
  to reach a hypothesis at all — see FR-006.)
- **SC-005**: A plain, undirected human chat message posted during an open incident results
  in a visible UI indicator on that message, seen by anyone viewing the room, in 100% of
  observed cases, verified via a real posted message, not only a code read.
- **SC-006**: A real, recorded before/after comparison of round-trip counts under two
  different tool-result data densities exists for at least one scenario, with its
  conclusion (whichever way it goes) documented.

## Assumptions

- This feature reuses the existing local investigation harness (feature 119/120) as its
  primary verification tool — real local runs, not simulated ones, remain the standard of
  evidence, consistent with this whole line of work.
- Story 1's fix (FR-001/002/SC-001) is RESOLVED, not deferred (Clarifications, 2026-08-20
  continued) — the senior design review correctly found the originally-planned mechanism
  (inferring relevance from incident/alert text) would have breached a documented,
  unit-tested invariant. Reopening the question rather than leaving it deferred settled it:
  direct reads of every trigger normalizer confirmed NO text-free signal derived from
  incident content exists anywhere in this codebase, definitively ruling out that whole
  approach rather than leaving it merely suspected-unsafe. The actual fix removes
  CloudWatch's special-cased unconditional demo-key splice entirely — every source,
  including CloudWatch, now uses the same safe, already-existing, connection-based generic
  slot mechanism every other integration already relies on. No new signal was invented.
- Story 2's widget-resolution widening (FR-003) remains DEFERRED, and is NOT resolved by
  Story 1's fix above (Clarifications, 2026-08-20 continued session) — implementation-time
  tracing (deeper than the senior review reached) found the real blocker is not the
  resolver table alone (widening it was briefly attempted, then found insufficient: a
  widget's real data request is built at a single call site that hardcodes
  `params: { resource }`, with no channel for richer provider params; and the shared,
  generic `cloudwatch/query` resource key every non-demo scenario uses cannot be
  disambiguated by a resolver-table entry alone) — it needs a genuinely new, named
  resource-key mechanism, which is separate work from Story 1's scope-leak fix. What DOES ship
  this pass: `add_widget` no longer reports success unconditionally regardless of actual
  build outcome (FR-004/005), a real, independently-valuable fix on its own.
- Story 3's fix (FR-006/SC-004) is a deterministic enforcement, not a prompt-tuning nudge
  (Clarifications, 2026-08-19) — the mechanism must guarantee the consultation step
  happens (e.g. by structurally requiring it before a conclusion can be reached), not just
  make it more likely. It must also not introduce a new stall/give-up failure mode of its
  own (Clarifications, 2026-08-20) — e.g. by resolving the consultation on the
  investigation's behalf if the agent doesn't do so itself, rather than only refusing and
  hoping for a retry that may not come.
- Story 4's fix (FR-008/009) is a UI-only indicator visible to anyone viewing the room, not
  a new durable timeline event (Clarifications, 2026-08-19) — corrected from "sender-only"
  (Clarifications, 2026-08-20: no reliable sender identity is available client-side without
  touching an unrelated privacy guardrail). It is scoped to the acknowledgment/visibility
  gap, not a redesign of when Beacon fully replies versus stays silent, and it does not add
  a new event type to the incident's own event-sourced record.
- Story 5 (FR-010) is explicitly allowed to conclude "no material difference" — this
  feature does not commit in advance to changing tool-result density, only to measuring
  whether it should.
- This remains an internal engineering feature touching Beacon's own investigation/widget/
  chat mechanism, not a new externally-facing integration — the Integration requirements
  gate (constitution) does not apply.
- The deployed production model is Amazon Nova Lite (`amazon.nova-lite-v1:0`), a smaller
  model than the local default (`qwen3-coder:30b`) — corrected from this spec's original
  framing ("Bedrock/Claude in production"). Story 3's enforcement mechanism (self-resolving
  rather than only rejecting) matters more in production than locally for exactly this
  reason: a weaker model is more likely to give up after a rejection than a stronger one.
