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
DB-connection-pool metric (or most other non-demo metrics) and no dynamic fallback — the
real reason the observed live run never got its chart, independent of the fire-and-forget
gap this spec originally attributed it to. Story 2 is widened below to include making that
catalog dynamic, mirroring the pattern `live-data.ts`'s query port already uses for every
other connected source — without this, FR-003 cannot be satisfied for any metric outside
the original 8-entry demo list, which would make the story's own central acceptance
scenario untestable for the exact scenario (`db-pool-exhaustion`) that motivated it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The agent only pursues resources that actually exist for this incident (Priority: P1, fix DEFERRED — see Clarifications, 2026-08-20)

An investigator (human or agent) watching Beacon work wants every tool call it makes to be
aimed at something that could plausibly answer the question — not repeatedly hitting a log
group or metric that was never wired up for this incident's services, burning through its
own budget on calls that were always going to fail.

**Status**: this story's problem is real and evidenced (below), and it remains the
highest-priority finding in this whole feature — but its concrete fix was found, during
the mandatory senior design review, to require care beyond this pass's scope (it must not
make investigation scope depend on incident/alert text, a documented invariant). This
pass's FR-001/002 and SC-001 are recorded as deferred, not implemented — see Assumptions.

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

### User Story 2 - Widgets keep trying until they work, and cover what the agent actually concluded (Priority: P1)

A person reading the incident's dashboard wants to see the specific evidence behind
Beacon's stated conclusion — if Beacon says "database connection pool exhaustion caused
this," the dashboard should show a chart of that metric, not just a text summary card, and
a widget that failed to render the first time shouldn't just silently stay broken.

**Why this priority**: This is the direct, human-visible payoff of an investigation — a
real live run reached a specific, correctly-reasoned conclusion (75% confidence) and still
left the dashboard without the one chart that would have let a human verify that
conclusion at a glance. An investigation that concludes correctly but shows the wrong
picture undermines trust in the correct conclusion.

**Independent Test**: Run an investigation to a concluded hypothesis referencing a specific
metric; confirm a widget rendering that metric exists on the dashboard by the time the
investigation concludes. Separately, force one widget-build attempt to fail and confirm the
agent retries rather than leaving it as a permanent failure.

**Widened scope (Clarifications, 2026-08-20)**: the senior design review found that today,
a widget can only ever render one of a small, hardcoded set of pre-registered metrics —
anything else (including the DB-connection-pool metric from the live run that motivated
this story) has no path to becoming a widget at all, retries or not. This story now
includes making that resolution path general — able to render any metric/log resource the
investigation is actually allowed to query, not only a pre-registered handful — since
FR-003 is not achievable otherwise for most real incidents.

**Acceptance Scenarios**:

1. **Given** Beacon concludes a hypothesis that names a specific metric as evidence, and
   that metric is one the investigation is allowed to query, **When** the investigation
   concludes, **Then** the dashboard includes a widget rendering that metric, not only a
   text-based summary of the conclusion — regardless of whether that metric was one of a
   small pre-registered set or any other resource the investigation could query.
2. **Given** a widget build attempt fails for a reason that could plausibly succeed on
   retry (e.g. a transient error, or a build approach that could be varied — a different
   widget type or transform), **When** the agent has budget remaining, **Then** it retries
   with a genuinely different approach rather than repeating the identical attempt or
   leaving the failure as the widget's final state.
3. **Given** a widget build has failed repeatedly against a resource that genuinely cannot
   supply what's needed (including a resource with no possible rendering path at all),
   **When** the agent has exhausted a reasonable number of attempts, **Then** it stops
   retrying and the failure is visibly recorded, rather than looping forever.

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

- **FR-001** *(DEFERRED — Clarifications, 2026-08-20, not implemented this pass)*: The set
  of resources (metrics, log groups) the agent is offered as discoverable for an incident
  SHOULD eventually reflect what actually exists for that incident's implicated services,
  not a catalog shared indiscriminately across every incident type — the concrete
  mechanism needs dedicated design work (it must not depend on incident/alert text) before
  this can move from SHOULD to MUST.
- **FR-002** *(DEFERRED — same as FR-001)*: The agent SHOULD eventually be able to
  determine, before attempting a query, whether a candidate resource is real for the
  current incident's services.
- **FR-003**: When Beacon's concluded hypothesis names a specific metric as evidence, and
  that metric is a resource the investigation is allowed to query, the dashboard MUST
  include a widget rendering that metric by the time the investigation concludes — via a
  widget-resolution path general enough to render any resource the investigation can
  query, not only a small pre-registered set.
- **FR-004**: A widget build that fails for a plausibly-retryable reason MUST be retried by
  the agent with a genuinely different approach (not a repeat of the identical attempt)
  while retry budget remains.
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

- **Resource catalog** *(deferred, see FR-001/002)*: The set of metrics/log groups offered
  to the agent as discoverable for a given incident; currently shared indiscriminately.
- **Widget resolution path**: What decides whether a scope resource can become a rendered
  widget at all; currently a small, hardcoded, non-extensible set — needs to become general
  enough to cover any resource the investigation can query (FR-003).
- **Widget build attempt**: A single try at rendering a widget from a resource; needs a
  retry/backoff relationship to prior attempts and a bounded limit.
- **Org-memory consultation**: The act of an investigation querying org memory before
  concluding; currently real but unreliably exercised, and not itself visible on the
  incident's timeline today.
- **Chat directedness signal**: Whatever visible cue tells anyone viewing the room whether
  a given message was treated as addressed to Beacon.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** *(DEFERRED — see FR-001/002)*: Not pursued this pass. Once FR-001/002's
  mechanism is designed in a follow-up, the target remains: zero tool calls in a real run
  target a resource that was never associated with the incident's services.
- **SC-002**: In a real investigation run that concludes a hypothesis naming a queryable
  metric, the dashboard includes a widget rendering that metric by the time the
  investigation concludes, in every such run.
- **SC-003**: A widget build failure that could plausibly succeed with a different approach
  is retried at least once before being recorded as a final failure.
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
- Story 1's fix (FR-001/002/SC-001) is DEFERRED beyond this pass (Clarifications,
  2026-08-20) — a senior design review found the originally-planned mechanism (inferring
  relevance from incident/alert text) would have breached a documented, unit-tested
  invariant that investigation scope must never depend on untrusted text. The problem
  remains real and recorded; a text-free fix (e.g. gating on which account/connection is
  being read, a structured server-known fact) needs its own dedicated design pass before
  implementation, tracked as a follow-up to this feature rather than solved under this
  pass's time budget.
- Story 2's widget-resolution widening (FR-003) is a real, in-scope addition to this
  feature, not a deferred item — found necessary because the existing resolver
  (`apps/core-api/src/dashboards/live-resource-catalog.ts`) only covers a small,
  hardcoded, non-extensible set of metrics/logs, which would make FR-003 unsatisfiable for
  most real incidents (including the exact one that motivated this story) without it.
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
