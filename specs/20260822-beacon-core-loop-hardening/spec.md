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

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The agent only pursues resources that actually exist for this incident (Priority: P1)

An investigator (human or agent) watching Beacon work wants every tool call it makes to be
aimed at something that could plausibly answer the question — not repeatedly hitting a log
group or metric that was never wired up for this incident's services, burning through its
own budget on calls that were always going to fail.

**Why this priority**: Directly measured at up to 40% of a real run's tool calls wasted this
way, and the leading suspected contributor to the non-convergence loops that made some
scenarios fail outright in feature 120's own testing. Fixing this raises the ceiling on
every other story below.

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

**Acceptance Scenarios**:

1. **Given** Beacon concludes a hypothesis that names a specific metric as evidence,
   **When** the investigation concludes, **Then** the dashboard includes a widget rendering
   that metric, not only a text-based summary of the conclusion.
2. **Given** a widget build attempt fails, **When** the agent has budget remaining and the
   underlying resource is real, **Then** it retries the build (with a different approach if
   the same one keeps failing) rather than leaving the failure as the widget's final state.
3. **Given** a widget build has failed repeatedly against a resource that genuinely cannot
   supply what's needed, **When** the agent has exhausted a reasonable number of attempts,
   **Then** it stops retrying and the failure is visibly recorded, rather than looping
   forever.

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
with an org-memory entry from the first) multiple times; measure how often the second
investigation actually consults org memory before concluding, and confirm the rate
materially improves versus the 0/3 baseline.

**Acceptance Scenarios**:

1. **Given** any investigation reaches the point of concluding a hypothesis, **When** it
   does so, **Then** an org-memory consultation has already happened earlier in that same
   run — enforced as a required step, not merely a likely one.
2. **Given** an investigation did consult org memory, **When** it finds a relevant prior
   entry, **Then** that entry is cited and visible to anyone reviewing the new incident.
3. **Given** org memory has nothing relevant for the current investigation's subject,
   **When** the required consultation step runs, **Then** it still completes (returning
   "nothing relevant found") and the investigation proceeds — the enforcement guarantees
   the step happens, not that it finds something.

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

**Independent Test**: Post a plain, undirected message into an active incident's chat (no
"Beacon," prefix, no "@agent"). Confirm the human sees some acknowledgment of why no full
reply followed, or that the message did get a reply where appropriate.

**Acceptance Scenarios**:

1. **Given** an active investigation and a plain chat message not directed at Beacon by
   name, **When** the message is posted, **Then** the sender sees a visible, immediate
   indicator on their own message explaining it wasn't treated as addressed to Beacon
   (rather than no feedback at all) — a UI-level cue to the sender, not a new entry in the
   incident's own durable timeline.
2. **Given** a plain message is nonetheless clearly a question or comment about the
   investigation itself, **When** it's posted during an active investigation, **Then** the
   system's behavior toward it (reply vs. no reply, and why) is consistent and
   documented, not arbitrary.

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
- What happens when loosening the chat gate (Story 4) causes the agent to interrupt an
  in-progress investigation for unrelated chatter? The fix must distinguish "acknowledge
  that a message wasn't directed at Beacon" from "treat every message as directed at
  Beacon" — Acceptance Scenario 2 requires the distinction stay consistent, not be erased.
- What happens if Story 5's measurement finds richer per-call data makes no difference, or
  makes convergence worse? That is a valid, real result to record — not a reason to force
  through the change anyway.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The set of resources (metrics, log groups) the agent is offered as
  discoverable for an incident MUST reflect what actually exists for that incident's
  implicated services, not a catalog shared indiscriminately across every incident type.
- **FR-002**: The agent MUST be able to determine, before attempting a query, whether a
  candidate resource is real for the current incident's services.
- **FR-003**: When Beacon's concluded hypothesis names a specific metric as evidence, the
  dashboard MUST include a widget rendering that metric by the time the investigation
  concludes.
- **FR-004**: A widget build that fails MUST be retried by the agent (varying its approach
  if the identical attempt keeps failing) while the underlying resource is confirmed real
  and retry budget remains.
- **FR-005**: Widget-build retries MUST be bounded — the agent MUST stop and visibly record
  the failure once a reasonable attempt limit is reached, rather than retrying indefinitely
  against a resource that cannot supply what's needed.
- **FR-006**: The org-memory consultation step MUST be enforced as a required step of every
  investigation before it can reach a concluded hypothesis — not merely made more likely —
  against the current baseline of 0 out of 3 real clean runs performing it at all.
- **FR-007**: When an investigation does consult org memory and finds a relevant prior
  entry, that entry MUST be cited and visible on the new incident, per the existing
  citation mechanism. When it finds nothing relevant, the required step MUST still
  complete and the investigation MUST proceed rather than stall.
- **FR-008**: A plain chat message posted during an active investigation that is not
  addressed to Beacon by name MUST result in a visible UI-level indicator on that message,
  shown to its sender, explaining why no full reply followed — not a new entry in the
  incident's own durable timeline, and not no feedback at all.
- **FR-009**: The distinction between "directed at Beacon" and "not directed at Beacon"
  MUST remain consistent and documented after this change — loosening or clarifying the
  gate must not cause the agent to react to unrelated chatter during an active
  investigation.
- **FR-010**: A real, recorded measurement MUST exist comparing round-trip counts and
  convergence outcomes between the current tool-result data density and a richer one, for
  at least one scenario — whichever way the result goes.

### Key Entities

- **Resource catalog**: The set of metrics/log groups offered to the agent as discoverable
  for a given incident; currently shared indiscriminately, needs to be scoped to what's
  real for that incident's services.
- **Widget build attempt**: A single try at rendering a widget from a resource; needs a
  retry/backoff relationship to prior attempts and a bounded limit.
- **Org-memory consultation**: The act of an investigation querying org memory before
  concluding; currently real but unreliably exercised.
- **Chat directedness signal**: Whatever visible cue tells a human whether their message
  was treated as addressed to Beacon.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a real investigation run against an incident with a known, narrow set of
  real resources, zero tool calls target a resource that was never associated with that
  incident's services.
- **SC-002**: In a real investigation run that concludes a hypothesis naming a specific
  metric, the dashboard includes a widget rendering that metric by the time the
  investigation concludes, in every such run.
- **SC-003**: A widget build failure is retried at least once before being recorded as a
  final failure, in every observed case where the underlying resource is real.
- **SC-004**: Across at least 5 real clean investigation runs, org memory is actually
  consulted before concluding in 100% of them — an enforced guarantee, not a probabilistic
  improvement over the 0-of-3 baseline.
- **SC-005**: A plain, undirected chat message posted during an active investigation
  results in a visible UI indicator on the sender's own message in 100% of observed cases,
  verified via a real posted message, not only a code read.
- **SC-006**: A real, recorded before/after comparison of round-trip counts under two
  different tool-result data densities exists for at least one scenario, with its
  conclusion (whichever way it goes) documented.

## Assumptions

- This feature reuses the existing local investigation harness (feature 119/120) as its
  primary verification tool — real local runs, not simulated ones, remain the standard of
  evidence, consistent with this whole line of work.
- "Real for this incident's services" (FR-001/002) is determined against whatever the
  current environment (LocalStack locally, real cloud in deployed environments) actually
  has wired up — this feature does not change how resources get wired up, only how
  accurately the agent is told what's available.
- Story 3's fix (FR-006/SC-004) is a deterministic enforcement, not a prompt-tuning nudge
  (Clarifications, 2026-08-19) — the mechanism must guarantee the consultation step
  happens (e.g. by structurally requiring it before a conclusion can be reached), not just
  make it more likely. This raises engineering cost versus a prompt-only fix but removes
  the probabilistic uncertainty the 0-of-3 baseline exposed.
- Story 4's fix (FR-008/009) is a UI-only, sender-visible indicator, not a new durable
  timeline event (Clarifications, 2026-08-19) — it is scoped to the acknowledgment/
  visibility gap, not a redesign of when Beacon fully replies versus stays silent, and it
  does not add a new event type to the incident's own event-sourced record.
- Story 5 (FR-010) is explicitly allowed to conclude "no material difference" — this
  feature does not commit in advance to changing tool-result density, only to measuring
  whether it should.
- This remains an internal engineering feature touching Beacon's own investigation/widget/
  chat mechanism, not a new externally-facing integration — the Integration requirements
  gate (constitution) does not apply.
