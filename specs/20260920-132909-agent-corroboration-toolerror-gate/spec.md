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

### User Story 2 - Agents alone can accept a suggestion when no human is in the room (Priority: P2)

Someone runs an investigation with only agents present — no human is actively watching. They
still want the group's agreed-upon findings to become part of the shared context other agents
(and anyone reviewing later) can rely on, without the investigation stalling because nobody is
there to click "admit."

**Why this priority**: This is the other half of the direct request — agents should be able to
be the voters. It's ranked below User Story 1 because a screening gap (letting bad findings in)
is worse than a stalled admission (nothing gets in), and because this story only matters once
there's real content worth admitting, which User Story 1 doesn't block.

**Independent Test**: Run an investigation with multiple agents and zero human participants.
Confirm that once enough agents agree on a finding, it becomes part of shared context on its
own — and confirm that the moment even one human is genuinely present in the room, this stops
applying and the normal (human-required) rule takes back over.

**Acceptance Scenarios**:

1. **Given** a room with only agents in it, **When** enough of them agree on a finding, **Then**
   it enters shared context without waiting for a human.
2. **Given** the same situation, but the finding is a high-stakes claim about root cause or a
   suggested action (not a plain observation), **When** admission is decided, **Then** the
   existing, stricter human-required rule for that kind of claim still applies unchanged — this
   story does not lower the bar for the claims that matter most.
3. **Given** an agent-only room where a finding was just admitted this way, **When** a human
   subsequently joins and is genuinely present, **Then** anything admitted before they joined is
   still open to correction (User Story 3) — the agents' earlier acceptance is not the final
   word.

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
  tool-error-derived? The claim is treated as tool-error-tainted until the untainted evidence
  alone is enough to stand on its own — a mix of good and bad evidence does not average out to
  good.
- What happens if the room's human-presence state changes mid-decision (a human joins right as
  agents are about to accept something)? The check is against real, current room membership at
  the moment of the decision, not a cached or stale snapshot — a human present at decision time
  always means the normal (human-required) rule applies.
- What happens if every participant is an agent but one of them is acting on a human's behalf in
  a way the system can't distinguish from a "real" human? Out of scope for this feature — it
  relies on the system's existing, already-established distinction between a human-attributed
  actor and an agent-attributed one; it does not add new identity verification.
- What happens to a tool-error-tainted finding once the underlying tool call would succeed (the
  environment issue is resolved and the same query is retried successfully)? A fresh, successful
  finding is untainted and can proceed normally; the original tainted finding does not
  retroactively become acceptable.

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
- **FR-005**: When a room genuinely has no human participants, agents alone MUST be able to
  accept an observation- or correlation-level finding (a plain "here's what the data shows" or
  "here's what correlates with what") into shared context once enough of them agree — without
  waiting for a human.
- **FR-006**: The higher-stakes claim kinds this product already treats as needing a human
  (claims about root cause, and any suggested action) MUST continue to require a human
  regardless of how many agents are in the room — User Story 2 does not lower that bar.
- **FR-007**: Whether "no human participants" applies MUST be evaluated against the room's real,
  current membership at the moment of the decision, not a value that can be set independently of
  who is actually present.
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
- **Human-Free Room**: The real-time state of an investigation room having zero currently-present
  human participants — evaluated fresh at each admission decision, not stored as a static
  property of the room or the investigation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A finding known to come from a failed tool call never appears as accepted shared
  context, in any run, regardless of how it is corroborated.
- **SC-002**: An all-agent investigation with no human present can still build up a shared,
  agreed-upon picture of what the data shows, without stalling for lack of a human decision.
- **SC-003**: A claim about root cause or a suggested action is never admitted without a human
  somewhere in its chain, with or without this feature — that guarantee measurably does not
  change.
- **SC-004**: A human can remove any already-shared item, including one agents admitted alone,
  and that removal is durable and attributed.

## Assumptions

- "Main context" / "shared context" refers to this product's existing admission-gate concept
  (a claim reaches other participants' shared view only once admitted) — this feature extends
  that existing mechanism; it does not introduce a second, parallel one.
- The existing distinction between claim kinds — a plain observation/correlation vs. a claim
  about root cause or a suggested action — already carries different, escalating requirements in
  this product prior to this feature. FR-005's new agents-alone path applies only to the lower
  tier; the higher tier's existing human requirement is treated as a line this feature does not
  cross, consistent with the operator's own framing ("agents... should be the voters" for
  ordinary findings, not for the decisions that matter most).
- This product already has more than one independent mechanism preventing agents from admitting
  something alone (recorded in existing code as a deliberate, redundant design). Rather than
  weakening those, this feature adds a new, narrowly-scoped, separately-evaluated path
  specifically for the confirmed-human-free-room case — the existing protections stay fully
  intact for every room that has, or might have, a human in it.
- A prior investigation into this area found that removing an already-admitted item is a real,
  existing capability with a gap only in how discoverable/usable it is — this feature confirms
  and exercises that path rather than assuming it must be built from nothing.
