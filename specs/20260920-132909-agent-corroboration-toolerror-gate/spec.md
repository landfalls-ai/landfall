# Feature Specification: Agent corroboration and tool-error admission screening

**Feature Branch**: `20260920-132909-agent-corroboration-toolerror-gate`
**Created**: 2026-09-20
**Status**: Draft <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: Operator direction, following up on a gap surfaced while building
`specs/20260919-204149-complex-multi-agent-scenarios`: "I'm expecting that incident members that
join with harnesses will vote that the finding of the LocalStack issues are unrelated and don't
let them enter the main context. The context should be with only verified findings." Refined
further: "agents will be able also to vote if a suggestion is valid to merge into the main
context... in the scenario that multiple agents are investigating autonomously they should be
the voters and humans should be able to demote or mark a context resource as not valid and take
it out of context that already exists... if the agents are the voters to accept a suggested
resource, LocalStack Pro errors shouldn't affect the investigation because agents shouldn't
accept those resources as approved to merge into main context."

## Clarifications

### Session 2026-09-20

- **Q: When multiple agents are investigating autonomously with no human actively participating,
  should agent-only corroboration be enough to admit a finding into main context, or should it
  still require at least one human to weigh in before admission?** → **A: Agents alone can
  admit**, scoped narrowly to a room with zero human participants. A human joining later can
  still demote or quarantine what was admitted. (Operator-confirmed, 2026-09-20.)
- **Q (follow-up, after design review): "No human participants" was going to be inferred from
  45 seconds of a human not authoring a timeline event — which would also trigger while a human
  is actively, silently watching the room. Given that's unsafe, how should autonomous admission
  actually be turned on?** → **A: An explicit human toggle, not an inference.** A human
  deliberately turns "autonomous mode" on for a room (e.g. before stepping away) — a real,
  visible, timeline-recorded action — and turns it off the same way. Agents may only self-admit
  while it is explicitly on. (Operator-confirmed, 2026-09-20, second pass.)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A tool error never becomes a shared "fact" (Priority: P1)

Someone reviewing an investigation's shared context wants confidence that everything in it
reflects real evidence — not a finding an agent published because a tool call it depended on
actually failed (a service the local environment doesn't emulate, a malformed response, a
transient disconnect). Today, a finding built on a failed tool call is marked internally as
such, but nothing in the path a finding takes toward being shared as accepted context knows or
cares about that marker — it is treated exactly like a finding backed by real data.

**Why this priority**: This is the concrete, recurring problem that prompted the request — it
was observed multiple times while building complex scenarios that a failed tool call can produce
a shallow or wrong finding, and nothing today stops that finding from being corroborated and
accepted the same way a correct one would be. It doesn't depend on User Story 2 or 3 to be
valuable on its own.

**Independent Test**: Stage a claim whose only supporting evidence is a finding known to be
derived from a failed tool call. Confirm it cannot be admitted into shared context by the normal
routes (ordinary corroboration or automatic acceptance) while that's true, and that anyone
looking at it can see why.

**Acceptance Scenarios**:

1. **Given** a finding was produced from a failed tool call, **When** it's offered for shared
   context, **Then** it cannot be automatically accepted the way a successfully-verified finding
   can.
2. **Given** the same finding, **When** someone (human or agent) is deciding whether to
   corroborate it, **Then** they can see that it came from a failed tool call, not just the
   finding's text.
3. **Given** the same finding is otherwise corroborated by the normal rules, **When** admission
   is decided, **Then** it still does not enter shared context while the failure marker stands —
   it is not enough for corroborators to simply outvote the flag.

---

### User Story 2 - Agents alone can accept a suggestion when a human has explicitly enabled it (Priority: P2)

Someone runs an investigation with only agents present — no human is actively watching — and
wants the group's agreed-upon findings to become part of the shared context other agents (and
anyone reviewing later) can rely on, without the investigation stalling because nobody is there
to click "admit." Because a room can never reliably tell "nobody is here" from "someone is here
but quiet," this only happens when a human has deliberately turned it on.

**Why this priority**: This is the other half of the direct request — agents should be able to
be the voters. It's ranked below User Story 1 because a screening gap (letting bad findings in)
is worse than a stalled admission (nothing gets in), and because this story only matters once
there's real content worth admitting, which User Story 1 doesn't block.

**Independent Test**: Turn autonomous mode on for a room. Confirm that once enough agents agree
on a plain observation, it becomes part of shared context on its own — and confirm that with
autonomous mode off (the default), the exact same agreement does nothing, and the normal
(human-required) rule applies unchanged.

**Acceptance Scenarios**:

1. **Given** a human has explicitly turned autonomous mode on for a room, **When** enough agents
   agree on a plain observation, **Then** it enters shared context without waiting for a human.
2. **Given** the same situation, but the finding is a high-stakes claim about root cause or a
   suggested action (not a plain observation), **When** admission is decided, **Then** the
   existing, stricter human-required rule for that kind of claim still applies unchanged,
   regardless of whether autonomous mode is on — this story does not lower the bar for the
   claims that matter most.
3. **Given** autonomous mode is off (the default, and the state for every room that has never
   explicitly turned it on), **When** agents agree on anything, **Then** nothing changes from
   today's behavior — a human is still required, exactly as now.
4. **Given** an autonomous-mode room where a finding was just admitted this way, **When** a human
   later reviews it, **Then** it's clearly marked as having been admitted by agents alone (not
   presented identically to a human-corroborated admission), and remains open to correction
   (User Story 3).

---

### User Story 3 - A human can take something already-shared back out (Priority: P3)

Someone reviewing shared context finds something in it that shouldn't be there — wrong,
outdated, or (per User Story 2) something agents accepted alone that a human now disagrees with.
They want a clear, durable way to remove it, not just a soft "I disagree" that can be outvoted
later.

**Why this priority**: Lowest because a real mechanism for this already exists in the product
(a durable override and a separate quarantine path for already-admitted items) — this story is
about confirming it actually reaches the people and situations this feature introduces (agents
admitting things alone), not inventing new machinery.

**Independent Test**: Take something already in shared context (including something agents
admitted alone per User Story 2) and have a human mark it invalid. Confirm it is durably removed
from what other participants see as accepted, and that the removal is attributed and explained,
not silent.

**Acceptance Scenarios**:

1. **Given** something is currently part of shared context, **When** a human marks it invalid
   with a reason, **Then** it stops being presented as accepted context, and the removal records
   who did it and why.
2. **Given** a claim was removed this way, **When** anyone looks at its history, **Then** the
   removal is visible and durable — it does not quietly get re-admitted later just because
   corroboration conditions are re-evaluated.

---

### Edge Cases

- What happens if a finding cites multiple pieces of evidence, only one of which is
  tool-error-derived? The claim as a whole is tool-error-tainted and stays inadmissible — a mix
  of good and bad evidence does not average out to good.
- **What happens if a human enables autonomous mode, then returns and starts actively
  participating again, but forgets to turn it off?** Autonomous mode stays on until a human
  explicitly turns it off — it does not automatically detect that a human has returned (the
  same reasoning that rules out inferring "nobody's here" rules out inferring "someone's back").
  Its on/off state is always visible to anyone in the room, and turning it off is one action any
  human present can take at any time.
- What happens if every participant is an agent but one of them is acting on a human's behalf in
  a way the system can't distinguish from a "real" human? Out of scope for this feature — it
  relies on the system's existing, already-established distinction between a human-attributed
  actor and an agent-attributed one; it does not add new identity verification.
- **What happens to a tool-error-tainted finding once the underlying tool call would succeed**
  (the environment issue is resolved and the same query is retried successfully)? There is no
  way to "fix" the tainted claim itself — it stays inadmissible permanently. A genuine retry
  naturally produces a fresh finding with new content, which is evaluated on its own and is not
  tainted; nothing repairs the original in place.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A finding produced from a failed tool call MUST be visibly and durably marked as
  such wherever it is used as evidence for a shared-context claim — not only in its own raw
  record, which is not currently the case.
- **FR-002**: A claim whose evidence is tainted by a failed-tool-call finding MUST NOT be
  eligible for automatic acceptance into shared context, regardless of how strong the finding's
  language reads.
- **FR-003**: A claim whose evidence is tainted this way MUST NOT be admitted into shared context
  through ordinary corroboration either, while the taint stands — corroborators agreeing does not
  override it.
- **FR-004**: Anyone (human or agent) deciding whether to corroborate a claim MUST be able to see
  that it is tainted by a failed tool call, not just the claim's stated text.
- **FR-005**: A human MUST be able to explicitly turn "autonomous mode" on for a room, and while
  it is on, agents alone MUST be able to accept a plain observation-level finding (a "here's what
  the data shows," not a conclusion about cause) into shared context once enough of them
  independently agree — without waiting for a human. **Corrected (design review):** this MUST
  NOT be inferred from an absence of recent human activity — a human silently watching a room is
  indistinguishable from an absent one by any signal this product has, so inferring "no human"
  from silence is unsafe and out of scope; only an explicit human action turns this on.
- **FR-006**: The higher-stakes claim kinds this product already treats as needing a human
  (claims about root cause, and any suggested action) MUST continue to require a human
  regardless of whether autonomous mode is on or how many agents are in the room — User Story 2
  does not lower that bar under any condition.
- **FR-007**: Whether autonomous mode applies MUST be based on an explicit, human-authored,
  durably recorded toggle — never a value inferred from timing, silence, or presence heuristics.
  Its current on/off state MUST be a plain fact anyone can see, not something reconstructed from
  indirect signals.
- **FR-010**: An admission made by agents alone under FR-005 MUST be visibly distinguishable,
  to anyone reviewing it later, from an admission a human corroborated — it must not be recorded
  or displayed identically to a human-reviewed admission.
- **FR-011**: Autonomous mode's current on/off state MUST be visible to everyone in the room
  while it applies, not a hidden or easily-missed setting.
- **FR-008**: A human MUST be able to durably mark an already-shared piece of context as invalid,
  with a reason, at any time — including something that was admitted by agents alone under FR-005
  — and that removal MUST be visible in the item's history and MUST NOT be silently reversed by
  later re-evaluation.
- **FR-009**: None of the above may weaken the existing rule that a claim about root cause or a
  suggested action always needs a human somewhere in its chain (FR-006 restates this from the
  admission side; this restates it from the "don't accidentally break it" side while adding
  FR-005's new capability elsewhere).

### Key Entities *(include if feature involves data)*

- **Tool-Error Taint**: A durable marker on a claim's evidence indicating at least one supporting
  finding came from a failed tool call — distinct from the claim's own author-asserted confidence,
  and unresolvable by ordinary corroboration.
- **Autonomous Mode**: An explicit, human-toggled, durably recorded state of a room — on or off
  — determined purely by the most recent toggle action, never inferred from activity, silence,
  or who appears to be present. Off by default for every room that has never been explicitly
  toggled.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A finding known to come from a failed tool call never appears as accepted shared
  context while the admission gate is enforcing, regardless of how it is corroborated. (Scoped
  to the gate's normal enforcing mode — the same scope every other admission guarantee in this
  product already carries; a gate a tenant has turned off, or set to observe-only, is a
  separate, pre-existing configuration this feature does not change.)
- **SC-002**: With autonomous mode explicitly turned on, an all-agent investigation can still
  build up a shared, agreed-upon picture of what the data shows, without stalling for lack of a
  human decision. With autonomous mode off (the default), nothing about today's behavior changes.
- **SC-003**: A claim about root cause or a suggested action is never admitted without a human
  somewhere in its chain, with or without this feature — that guarantee measurably does not
  change.
- **SC-004**: A human can remove any already-shared item, including one agents admitted alone,
  and that removal is durable and attributed.

## Assumptions

- "Main context" / "shared context" refers to this product's existing admission-gate concept
  (a claim reaches other participants' shared view only once admitted) — this feature extends
  that existing mechanism; it does not introduce a second, parallel one.
- The existing distinction between claim kinds — a plain observation vs. a claim about root
  cause or a suggested action — already carries different, escalating requirements in this
  product prior to this feature. FR-005's new agents-alone path applies only to the plain
  observation tier; the higher tiers' existing human requirement is treated as a line this
  feature does not cross, consistent with the operator's own framing ("agents... should be the
  voters" for ordinary findings, not for the decisions that matter most).
- This product already has more than one independent mechanism preventing agents from admitting
  something alone (recorded in existing code as a deliberate, redundant design). Rather than
  weakening those, this feature adds a new, narrowly-scoped, separately-evaluated path that only
  applies while a human has explicitly turned autonomous mode on — the existing protections stay
  fully intact by default, and in every room, for every claim kind other than a plain
  observation, regardless of this setting.
- Reliably inferring "no human is present" from activity, silence, or timing is not something
  this product's existing signals can do safely (a human reading a room produces no signal
  distinguishing them from an absent one) — this is why the feature uses an explicit toggle
  rather than an inference, discovered and corrected during this feature's own design review.
- A prior investigation into this area found that removing an already-admitted item is a real,
  existing capability with a gap only in how discoverable/usable it is — this feature confirms
  and exercises that path rather than assuming it must be built from nothing.
- The failed-tool-call marker in FR-001 applies wherever a finding is produced, whether by this
  product's own built-in investigator or by an external harness/coding agent joined to the room
  — for an external agent, the marker is that agent's own self-report of its tool call failing
  (the same trust level already given to that agent's other self-reported signals, like its
  stated confidence), not a marker this product independently verifies. This was corrected
  during a second design-review pass after the first draft's screening, though safe, turned out
  to only ever apply to a class of claim the "agents alone can accept" path (FR-005) never
  reaches — leaving the operator's own motivating scenario (external harness agents hitting
  LocalStack errors during an unattended, multi-agent investigation) uncovered by construction.
