# Feature Specification: Local Investigation & Validation Harness

**Feature Branch**: `20260820-local-investigation-harness`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "Local Investigation & Validation Harness — a repeatable, on-demand local dev flow that runs diverse incident scenarios through the Diagnosis Agent ("Beacon") on a local model instead of the cloud provider, so engineers can debug real agent behavior offline. It must: (1) run multiple distinct incident scenarios through Beacon end-to-end via the real API, each materialized through the existing local simulation engine; (2) validate that the war-room canvas actually renders the expected widgets for each scenario and that widgets actually update live when the agent is asked to reshape the canvas; (3) validate that posting a chat message in the war room produces a real chat-reactive agent reply within a bounded wait; (4) onboard one or more additional "investigator" participants into the same war room via the real edge-agent join mechanism and confirm two-way context sharing; (5) validate that org memory captured from one investigation is actually cited by a later, related investigation, and that citation is visible in the org-memory UI. Runs on demand, reports pass/fail per check, never touches real third-party credentials or the live production org — all signal sources are local. Internal engineering/validation tooling, not a customer-facing feature."

## Clarifications

### Session 2026-08-19

- Q: What time budget should each "bounded wait" in this spec actually use? → A: Full
  investigation (User Story 1 / FR-005): up to 10 minutes — matches the real, already-
  observed local-model behavior this session (a standalone run concluded in ~5 minutes;
  the same investigation driven through the real API needed the full 10-minute ceiling
  once to fully land its hypothesis, proposal, and widgets). Single-turn checks — dashboard
  live-update after a reshape request (User Story 2 / FR-007) and chat reply (User Story 3
  / FR-008) — up to 2 minutes each, generous headroom for local-model cold-start variance
  on a single tool-light turn without inheriting the full investigation's budget.
- Q: For User Story 5 (org-memory carry-forward), what makes the second investigation
  "related" to the first? → A: The second run uses the *same scenario* as the first
  (same underlying cause, re-materialized as a fresh incident). This is the simplest,
  fully deterministic way to guarantee the org-memory entry's subject actually matches
  what the second investigation is looking at, and mirrors how org memory's own
  subject-addressing already works (a fixed subject type + subject key) — no need to
  invent a separate "similar but different" scenario pairing for v1.

### Session 2026-08-19 (revision, feature 120)

- Q: FR-008's 2-minute chat-reply budget was hit twice in live runs — once with
  cross-invocation contention present, once in a genuinely clean, guard-verified single
  invocation with none possible (feature 120's research.md addendum) — is 2 minutes
  actually enough? → A: No — widened to **5 minutes**. The clean-run failure rules out
  contention as the sole cause; whether the real cause is scenario difficulty or
  within-invocation LLM-call sequencing wasn't fully determined, but either way the
  original 2-minute figure was an untested guess at "generous headroom," not measured
  headroom. FR-008 below is updated to 5 minutes; FR-007 (dashboard live-update, also
  originally 2 minutes) is left as-is — it was independently confirmed passing in every
  live run so far, no evidence it's too tight.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Run a scenario end-to-end against the local model (Priority: P1)

An engineer working on the Diagnosis Agent ("Beacon") wants to see it investigate a
realistic incident using the model that runs entirely on their own machine, without
needing cloud credentials or incurring cloud cost, so they can iterate on agent behavior
quickly and repeatedly.

**Why this priority**: Without this, there is no way to exercise Beacon's real
investigation behavior locally at all — everything else in this feature validates
*surfaces around* an investigation, so an investigation has to actually run first.

**Independent Test**: Trigger one harness run against one scenario with no other party
involved; delivers value on its own by showing whether the local model successfully
investigates, finds root cause, and stops (or explicitly gives up) within a bounded time.

**Acceptance Scenarios**:

1. **Given** the local environment is up and a scenario is selected, **When** the engineer
   triggers a run, **Then** a new incident is created, the investigation starts, and the
   engineer receives a report showing whether it reached a root-cause hypothesis, gave up,
   or failed, along with how long it took.
2. **Given** a run is in progress, **When** the investigation completes (successfully or
   not), **Then** the report records what was found (or why nothing was found) without the
   engineer needing to manually inspect logs to find out.
3. **Given** more than one scenario exists, **When** the engineer requests a specific
   scenario by name, **Then** that scenario (and not a different one) is what gets run.

---

### User Story 2 - Confirm the investigation's dashboard actually stays live (Priority: P2)

An engineer wants confirmation that the visual dashboard an investigation produces is not
just rendered once at the start, but genuinely reflects new information as the
investigation (or a follow-up request) produces it — because a dashboard that looks right
on first load but silently stops updating is a regression a quick glance would miss.

**Why this priority**: This is the feature's core "did the product actually work, not just
technically run" check for the visual surface — high value, but depends on User Story 1
having produced a running investigation to observe.

**Independent Test**: Given a completed investigation from Story 1, request a second
investigation pass on the same incident and confirm something new actually appears on the
dashboard as a result — testable independently of any other story.

**Acceptance Scenarios**:

1. **Given** an investigation has produced findings, **When** the engineer checks the
   dashboard, **Then** it shows the kinds of visual elements appropriate to what was found
   (not an empty or generic dashboard).
2. **Given** a dashboard is already showing something from a completed investigation,
   **When** the engineer triggers a further investigation pass on the same incident,
   **Then** at least one new or changed dashboard element appears within a bounded wait,
   proving the update path works and not just the first render.
3. **Given** a dashboard element's data can't be produced, **When** the engineer inspects
   the report, **Then** that failure is called out explicitly rather than silently ignored.

---

### User Story 3 - Confirm chat replies actually happen (Priority: P2)

An engineer wants to confirm that asking a question in the incident's chat produces a real
answer from the agent, not just that the message was accepted and stored.

**Why this priority**: Chat is a primary way humans interact with an investigation; a
silent failure to reply is a bad-enough regression to be worth its own explicit check, but
it's independent of the dashboard/collaboration/memory checks.

**Independent Test**: Post one question, addressed to the agent, into a still-open room
with an investigation already underway or completed, and confirm a reply appears — no
dependency on the other stories.

**Acceptance Scenarios**:

1. **Given** an incident room exists and is still open (not resolved/closed), **When** the
   engineer (via the harness) posts a plain-language question directed at the agent (e.g.
   addressing it by name or an equivalent mention), **Then** a reply attributed to the
   agent appears in the room within a bounded wait.
2. **Given** no reply appears within that bounded wait, **When** the report is generated,
   **Then** this is recorded as a failed check, not silently skipped.
3. **Given** a message posted to chat does not address the agent, **When** the engineer
   checks the room, **Then** no reply is expected — this is correct product behavior
   (undirected chat is intentionally not a trigger), not a check the harness performs.

---

### User Story 4 - Confirm a second investigator can join and share context both ways (Priority: P3)

An engineer wants to confirm that when a second investigator — a human's own coding agent
joining the same incident — comes online, it can see what the first investigator (Beacon)
already found, and that anything the second investigator contributes is visible back to
everyone else in the room, matching how the product is supposed to work when a team
collaborates on a real incident.

**Why this priority**: Validates the collaborative, multi-participant promise of the
product, which is a real differentiator but depends on an investigation already having
produced something worth seeing (Story 1) and is more involved to stand up than the other
checks.

**Independent Test**: With an incident already in progress or resolved, bring in one
additional real investigator participant, have it read and contribute, and confirm both
directions of visibility — independently testable given a pre-existing incident.

**Acceptance Scenarios**:

1. **Given** an investigation has already produced findings, **When** a second investigator
   joins the same incident, **Then** it can retrieve what has already been found without
   being told about it directly.
2. **Given** the second investigator posts a contribution (a note or finding), **When** the
   engineer inspects the incident's shared record afterward, **Then** that contribution is
   visible there, exactly as it would be for a human participant.

---

### User Story 5 - Confirm what one investigation learned actually helps the next one (Priority: P3)

An engineer wants to confirm that org memory — what the org has learned across past
incidents — genuinely carries forward: something captured from one investigation should be
picked up by a later, related investigation, and the engineer should be able to see that
connection recorded, not just trust that it happened.

**Why this priority**: This validates the org's long-term learning loop, which compounds in
value over many incidents but is the most involved check to set up (requires two
sequential investigations) and depends on Story 1 working first.

**Independent Test**: Run one investigation, capture something from it into org memory,
then run a second, related investigation and confirm the connection is both used and
visibly recorded — independently testable as its own two-step sequence.

**Acceptance Scenarios**:

1. **Given** a first investigation has completed and something from it has been captured
   into org memory, **When** a second, related investigation runs, **Then** it draws on
   that captured knowledge as part of its work.
2. **Given** the second investigation drew on that knowledge, **When** the engineer looks at
   the org-memory record afterward, **Then** it shows that the earlier entry was actually
   used by the later investigation, not just that both entries exist independently.

---

### Edge Cases

- What happens when the local model never reaches a conclusion within the bounded time
  budget? The run must still produce a report (a recorded "gave up," not a hang or crash),
  since a harness whose own failure mode is silence is not trustworthy for finding
  regressions.
- What happens when the local environment isn't fully up (a dependency the harness needs
  isn't running)? The harness must fail fast with a clear, specific reason rather than a
  generic or confusing error.
- What happens if a scenario is requested that doesn't exist? The harness must say so
  clearly and list what scenarios are actually available, rather than running the wrong
  one or failing silently.
- What happens if the second investigator (Story 4) can't join at all? That's a failed
  check in the report, not a reason to abort the whole run — the other checks should still
  complete and be reported.
- What happens if two runs happen close together / overlap? Each run must be
  distinguishable from the others in its own report (its own incident, its own results) —
  runs must not silently share or overwrite each other's state.
- What happens if a chat message is posted without addressing the agent? No reply is
  expected — this is intended product behavior, not a failure — so the harness's own chat
  check (FR-008) must always address the agent explicitly rather than exercising this path
  and misreporting correct behavior as a failure.
- What happens if a required local setting is present but pointed at the wrong mode (e.g.
  the environment is still configured to answer from canned fixture data rather than
  genuinely investigating the scenario)? This must be caught the same way a missing
  dependency is (FR-016) — a check that would otherwise "pass" without the agent having
  genuinely processed the scenario's data is treated as a harness defect, not a valid
  result (FR-018).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The harness MUST allow an engineer to trigger a single validation run on
  demand, with no scheduled/unattended execution required.
- **FR-002**: The harness MUST support selecting which incident scenario to run, and MUST
  support at least four distinct scenario types representing different underlying causes
  (not just different severity of the same cause), so that the local model's reasoning is
  genuinely exercised rather than just its plumbing.
- **FR-003**: Every signal source a scenario needs (metrics, logs, events) MUST be provided
  locally; the harness MUST NOT require, request, or use real third-party credentials or
  the live production organization at any point.
- **FR-004**: The harness MUST run the investigation against the locally-hosted model
  configured for local development, not the cloud-hosted model used in deployed
  environments.
- **FR-005**: The harness MUST wait for the investigation to reach a terminal state
  (concluded, gave up, or failed) within 10 minutes, and MUST report which of those three
  occurred.
- **FR-006**: The harness MUST verify that the incident's dashboard contains the kinds of
  visual elements expected for the scenario that ran, not merely that some non-zero number
  of elements exist. This MUST be checked wherever the product actually surfaces
  agent-produced widgets, not assumed to be a single fixed location.
- **FR-007**: The harness MUST verify that triggering a further investigation pass on an
  incident that already completed one actually produces at least one new or changed
  dashboard element within 2 minutes, proving the update path works and not just the
  first pass's render.
- **FR-008**: The harness MUST post at least one chat message, addressed to the agent, into
  a still-open incident, and verify a reply attributed to the agent appears within
  5 minutes (revised from an original, untested 2-minute figure — feature 120's
  Clarifications). A message that does not address the agent is not expected to receive a
  reply and is not how this check is performed (see Edge Cases).
- **FR-009**: The harness MUST bring at least one additional real investigator participant
  into the same incident using the same mechanism a human teammate's own tooling would use
  (not a stand-in or simulation of that mechanism), driven in a fully scripted,
  unattended way so it can run as part of a single harness invocation (see SC-001).
- **FR-010**: The harness MUST verify that the additional investigator can retrieve
  findings the primary investigation already produced.
- **FR-011**: The harness MUST verify that a contribution made by the additional
  investigator becomes visible in the incident's shared record.
- **FR-012**: The harness MUST verify, across two runs of the same scenario in sequence,
  that the second investigation's org-memory lookup matches an entry captured from or
  contributed after the first.
- **FR-013**: The harness MUST verify that the org-memory record shows this match as a
  recorded citation linking the second investigation back to the first's entry, not
  merely that both the entry and the second investigation exist independently.
- **FR-014**: The harness MUST produce a single report per run showing a pass/fail result
  for each check it performed, plus enough detail (what was expected vs. observed, and the
  specific evidence — e.g. which event or record — behind that verdict) that a failure is
  diagnosable without re-running.
- **FR-015**: A failure in one check (e.g., the additional investigator failing to join)
  MUST NOT prevent the harness from attempting and reporting the remaining checks.
- **FR-016**: The harness MUST fail fast with a specific, actionable message when a
  required local dependency or configuration state is not available or not set correctly
  (including, but not limited to, the local model being unreachable, or the environment
  still being configured to use canned fixture data instead of genuinely investigating the
  scenario), rather than hanging, silently passing, or producing a confusing downstream
  error.
- **FR-017**: Each run MUST operate on its own fresh incident, so that overlapping or
  repeated runs do not corrupt or conflate each other's results; this does not require a
  fresh organization per run — org-memory's cross-investigation carry-forward (User Story
  5) inherently requires two runs sharing one organization.
- **FR-018**: Every check MUST require observing genuine, scenario-specific evidence that
  the agent actually processed the scenario's own data (not merely the absence of an
  error) as part of what makes it pass — a check that would report success without the
  investigation having genuinely run against the scenario's real data is a defect in the
  harness itself, not a valid pass.

### Key Entities

- **Scenario**: A named, reusable definition of one incident's shape — its symptoms,
  timeline, and true underlying cause — used to materialize a fresh, realistic incident
  for a run without needing a real outage.
- **Run**: One execution of the harness against one scenario; produces one incident, one
  investigation, and one report.
- **Check**: One specific, independently pass/fail-able validation performed during a run
  (e.g., "dashboard shows expected elements," "chat reply appears," "second investigator
  can read prior findings").
- **Report**: The per-run output summarizing every check's pass/fail result and enough
  supporting detail to diagnose a failure.
- **Additional investigator**: A second participant joining the same incident through the
  real mechanism a teammate's own tooling uses, distinct from the primary investigating
  agent.
- **Org-memory entry / citation**: Something an org has learned from a past investigation,
  and the recorded fact that a later investigation's org-memory lookup matched it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An engineer can go from "nothing running" to a complete pass/fail report
  covering all five validation areas (investigation, dashboard, chat, collaboration, org
  memory) in a single command/action, without manual steps in between.
- **SC-002**: At least 4 distinct incident scenarios are available, each with a different
  underlying root cause.
- **SC-003**: A regression in any one of the five validation areas is caught by the
  harness's report (shows as a failed check) rather than requiring a human to notice it
  by manually exploring the product.
- **SC-004**: Re-running the harness against the same scenario twice in a row produces two
  independent, non-conflicting incidents and results (no cross-run interference), even
  when both runs share the same organization (as User Story 5 requires).
- **SC-005**: When a required local dependency, or a configuration state that would make a
  check pass without genuinely exercising the scenario (see FR-016/018), is missing or
  wrong, the engineer understands what's wrong from the harness's own output alone,
  without needing to inspect internals first.

## Assumptions

- The local development environment (all locally-hosted supporting services, including the
  locally-hosted model) is expected to already be running before a harness run is
  triggered; the harness detects and reports readiness rather than starting the
  environment itself.
- "Additional investigator" starts at one participant for the first version of this
  harness; supporting more than one at once is valuable future work but not required here.
- A local, structurally-realistic mock is an acceptable substitute for a real third-party
  telemetry provider's data during a run — the check is whether Beacon's reasoning over
  that data is correct, not whether the provider integration itself is being tested.
- The org-memory capture step in User Story 5 is contributed directly by the harness
  (as the engineer's own admin action) after the first investigation, rather than relied
  upon to happen automatically — automatic capture depends on conditions (the incident
  reaching a resolved-like status, and content having been admitted by the room's own
  vetting) that a single-participant automated run cannot reliably guarantee, so the
  harness does not treat automatic capture as its primary path, though it may still occur.
- Because organization-level memory is what carries knowledge from one investigation to
  the next, User Story 5's two runs deliberately share one organization (unlike every
  other story, which creates its own fresh organization per run); each still gets its own
  fresh incident (FR-017).
- Reports are consumed by an engineer (human or their coding agent) reading harness output
  directly; no separate dashboard or notification system for harness results is in scope.
- This is internal engineering/validation tooling. It is not customer-facing, is not
  deployed to any hosted environment, and is exempt from the customer-facing integration
  documentation/architecture-page requirements that apply to product-facing integrations.
