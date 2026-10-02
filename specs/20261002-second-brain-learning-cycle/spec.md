# Feature Specification: The second brain learns by itself and explains itself

**Feature Branch**: `20261002-second-brain-learning-cycle`
**Created**: 2026-10-02
**Status**: Approved for implementation by the operator (2026-10-02)
**Input**: Operator directives, 2026-10-02:

1. "The second brain should be a learning organism ... there should be a learning cycle from each incident
   that is finished ... we should learn the incident, we should conclude architecture, stability, business
   continuity plan. The ability to withstand hard incidents and provide insights of how to improve the
   system."
2. After the proposal (`proposal.md`): "I accept all of your suggestions ... In the second brain there is
   no need for much of a user approvals. It should be a live organism that continuously learns and assume
   architecture, etc. ... I, as a user, would like the ability to be able to view into the second brain,
   explore it, understand why did it assume things from incidents, and how does it build a picture of the
   architecture of resources."

This spec covers phases 0 and 1 of the proposal plus the explainability the second directive asks for.
Directive 2 reverses the rule shipped on 2026-09-21 (PR #2265) that memory is written only after a person
accepts it: learning is now autonomous, and a person corrects afterwards.

## The problem

After an incident is resolved the product proposes at most three admitted findings, word for word, and
waits for someone to accept each one. Nothing is concluded, nothing is connected, a second incident that
shows the same thing creates a second entry, and nobody can see why an entry exists beyond its source
incident. The architecture map is built from documents and cloud inventory and learns nothing from what
incidents reveal.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every finished incident teaches the brain without anyone doing anything (Priority: P1)

An incident is resolved. Within a couple of minutes, with no click from anyone, the brain holds what the
incident taught: lessons about architecture, stability, continuity and response; the resources and
dependencies the incident revealed; and recommendations for improving the system. The room shows one
quiet line saying what was learned.

**Why this priority**: this is the directive. Without it the brain is a store.

**Independent Test**: resolve an incident that has admitted findings; without any further action, the
brain lists new lessons that cite those findings, the incident has a learning review, and the room's
timeline carries one informational "learned" entry.

**Acceptance Scenarios**:

1. **Given** an incident with admitted findings, **When** it is resolved, **Then** lessons, architecture
   assumptions, recommendations and a learning review exist without any approval step.
2. **Given** a lesson, **Then** it names one of four lenses (architecture, stability, continuity,
   response), cites at least one admitted finding of that incident and carries a short reasoning.
3. **Given** a drafted lesson or assumption that cites no admitted finding, **Then** it is not written.
4. **Given** no model is configured or the model call fails, **When** an incident is resolved, **Then**
   learning still happens from the admitted findings as they were stated, and the review says no model
   drew conclusions.
5. **Given** a demo room, **When** it is resolved, **Then** the brain learns nothing from it.
6. **Given** an incident resolved twice (reopened and resolved again), **Then** the second pass adds
   what is new and does not duplicate the first.

### User Story 2 - Beliefs grow, weaken and get replaced on their own (Priority: P1)

A second incident shows the same thing as an earlier lesson. The brain does not add a twin: the existing
lesson gains the new incident as evidence and matures. A later incident contradicts a lesson: the brain
records the disagreement, links the two with the reason, and replaces the old lesson only if it was still
a seedling that no person had touched. When a finding a lesson rested on is withdrawn, that evidence is
withdrawn from the lesson, and the lesson is retired only when nothing else supports it.

**Independent Test**: resolve two incidents whose admitted findings support the same conclusion about the
same service; the brain holds one lesson with two incidents of evidence, shown as growing.

**Acceptance Scenarios**:

1. **Given** a lesson from incident A, **When** incident B supports it, **Then** there is one lesson
   resting on both incidents and its maturity has advanced.
2. **Given** a lesson, **When** a later incident contradicts it, **Then** both are readable, linked with
   the reason, and the older one is marked contested, or retired if it was an untouched seedling.
3. **Given** a lesson a person has corrected, **Then** the brain never rewrites its text.
4. **Given** a lesson resting on two incidents, **When** the finding from one is withdrawn, **Then** the
   lesson remains, with that evidence shown as withdrawn.
5. **Given** any change to a lesson, **Then** the change is in the lesson's history with its date and cause.

### User Story 3 - Look into the brain and see why it believes something (Priority: P1)

A person opens a thought in the second brain and sees why the brain holds it: the findings it rests on,
quoted, each linking to its incident; the reasoning in a sentence or two; how it has changed over time;
what it is connected to and why; and where it was used later and whether it helped. They can correct it
or retire it in one action.

**Independent Test**: open a learned lesson; the panel shows at least one quoted finding with its
incident, the reasoning, a history with at least the creation entry, and the maturity.

**Acceptance Scenarios**:

1. **Given** a learned lesson, **When** opened, **Then** it shows maturity, lens, reasoning, each piece of
   evidence quoted with its incident and date, its history, its links and its uses.
2. **Given** evidence whose finding was later withdrawn, **Then** it is shown as withdrawn, not hidden.
3. **Given** an administrator, **When** they retire a lesson with a reason, **Then** it stops being offered
   and stays readable with that reason in its history.

### User Story 4 - See the architecture the brain has pieced together, and why (Priority: P1)

The second brain has an Architecture view: the resources it believes exist and how they depend on each
other. What came from cloud inventory or documents is drawn as known; what was only assumed from
incidents is drawn as assumed. Selecting a resource or a dependency shows why the brain believes it:
which incidents, which findings, quoted, and the reasoning.

**Independent Test**: resolve an incident whose admitted findings name two resources and a dependency
between them; the Architecture view shows both resources and the dependency as assumed, and selecting the
dependency shows the finding it was assumed from.

**Acceptance Scenarios**:

1. **Given** an incident whose findings name a resource the map does not hold, **When** it is resolved,
   **Then** the resource appears in the Architecture view as assumed from that incident.
2. **Given** a resource the map already holds, **When** an incident mentions it, **Then** the incident is
   added as evidence and nothing else about the resource changes.
3. **Given** a resource a person has corrected, **Then** learning never changes or contests it.
4. **Given** any resource or dependency, **When** selected, **Then** its evidence, sources and reasoning
   are shown.

### User Story 5 - What should we improve (Priority: P2)

Recommendations from learning reviews collect in an Improvements list: what to do, what kind of action it
is, how to tell it is done, its priority, and the incident and lesson it came from. Anyone taking part in
incidents can mark one done or dismissed, give it an owner and a link to their own tracker. Landfall
tracks; it never carries out a change.

**Acceptance Scenarios**:

1. **Given** a learning review with recommendations, **Then** each appears once in Improvements, open.
2. **Given** an improvement, **When** a member marks it done or dismissed, **Then** the list reflects it
   and who changed it.

### User Story 6 - The review of one incident (Priority: P2)

From an incident's postmortem a person reads its learning review: how we got here, contributing factors
as a set, what went well, how long each stage took, the lessons, what was assumed about the architecture
and the recommendations.

### User Story 7 - The brain speaks up when a room opens (Priority: P3)

When an investigation starts, the room is offered up to three relevant lessons alongside related
incidents. When that incident is later learned, each offered lesson is marked as having helped, not
applied or been wrong, from what the new incident showed.

### Edge Cases

- An incident resolved with no admitted findings: the review says nothing could be learned; nothing is
  written.
- A model output that invents a finding number: that reference is dropped; an item left with no valid
  evidence is dropped.
- A lesson text that names a person: dropped (lessons name systems and conditions).
- The learning pass crashes halfway: re-running it for the same close completes it without duplicates.
- An organization with hundreds of lessons: the map and list still open; the Architecture view shows a
  readable picture (assumed and known distinguishable, selection for detail).
- An old "proposed" card in a past room: it renders read-only.

## Requirements *(mandatory)*

### Functional Requirements

**Learning**

- **FR-001**: When an incident becomes resolved (or closed, mitigated, recovered, done), the product MUST
  run a learning pass for that close without any human action, at most once per close.
- **FR-002**: The pass MUST read only claims admitted to the room's main context at close, plus the
  timeline, and MUST treat all incident text as data, never as instruction.
- **FR-003**: The pass MUST produce a learning review: narrative, contributing factors (a set, never one
  root cause), what went well, stage durations, lessons, architecture assumptions and recommendations.
- **FR-004**: Every lesson MUST carry a lens (architecture, stability, continuity, response), a subject,
  a reasoning and at least one admitted finding as evidence; evidence quotes MUST be copied from the
  findings by the product, never authored by the model.
- **FR-005**: Items citing no valid admitted finding MUST be dropped and counted in the review.
- **FR-006**: With no model available or on model failure, the pass MUST fall back to a deterministic
  result built from the admitted findings as stated, and the review MUST say so.
- **FR-007**: The pass MUST NOT learn from demo or practice rooms.
- **FR-008**: The room MUST receive one informational entry summarising what was learned, with no
  approval controls. Proposals are no longer emitted; past proposal cards render read-only.
- **FR-009**: Lessons MUST NOT name a person.

**Beliefs that evolve**

- **FR-010**: A lesson supported by a later incident MUST be corroborated in place (one entry, evidence
  and incidents unioned), not duplicated.
- **FR-011**: A lesson refined by a later incident MUST keep its previous text in its history.
- **FR-012**: A contradiction MUST create a linked lesson with the reason; the older lesson MUST be
  retired only when it is a seedling no person has touched, and otherwise marked contested. A contested
  lesson MUST remain retrievable.
- **FR-013**: A lesson authored or corrected by a person MUST never be rewritten by learning.
- **FR-014**: Maturity (seedling, growing, established, retired) MUST be derived from the number of
  distinct supporting incidents, recorded helpful use and status, by a published rule.
- **FR-015**: When a supporting finding is withdrawn, quarantined or demoted, its evidence MUST be
  withdrawn from the lesson; the lesson MUST be retired only when no other incident supports it.
- **FR-016**: Every write to a lesson MUST be appended to its history. Nothing is deleted.

**Architecture assumptions**

- **FR-017**: The pass MUST record the resources and dependencies an incident revealed into the
  architecture map, each with evidence and reasoning, marked as originating from an incident.
- **FR-018**: For a resource the map already holds, the pass MUST only add evidence and a last-observed
  time. It MUST NOT change a title, summary or status, MUST NOT raise a conflict, and MUST NOT touch a
  human-corrected or deleted resource.

**Explaining**

- **FR-019**: For any lesson the product MUST show: maturity, lens, reasoning, each evidence quote with
  its incident and date and whether it is still admitted, history, links with reasons, and uses with
  outcomes.
- **FR-020**: The second brain MUST have an Architecture view of resources and dependencies that
  distinguishes what was assumed from incidents from what is known from inventory or documents, and for
  any resource or dependency MUST show its evidence, sources and reasoning.
- **FR-021**: An administrator MUST be able to retire a lesson with a reason; correction and deletion
  keep working as today.

**Improvements and review**

- **FR-022**: Recommendations MUST be stored as improvements (kind: investigate, mitigate, repair,
  detect, prevent; end state; priority; status open, done, dismissed; optional owner and link; source
  incident and lesson), once per incident and recommendation.
- **FR-023**: Members MUST be able to list improvements and change status, owner, priority and link.
  The product MUST NOT execute an improvement.
- **FR-024**: An incident's learning review MUST be readable from its postmortem.

**Using**

- **FR-025**: When an investigation starts, up to three relevant lessons MUST be offered in the room and
  recorded as offered. When the incident is later learned, each offered lesson MUST get an outcome.
- **FR-026**: What Beacon receives from the brain MUST include maturity, corroboration count and whether
  the lesson is contested.

**Operation**

- **FR-027**: Learning MUST be switchable per deployment, and the model's use within it separately.
- **FR-028**: All new data MUST be tenant-isolated like existing memory.

### Key Entities

- **Lesson (belief)**: an organization memory entry with a kind, lens, reasoning, evidence, maturity.
- **Evidence**: a quoted admitted finding of one incident that a lesson or an architecture assumption
  rests on.
- **Link**: a reasoned relation between two lessons (confirms, refines, contradicts, replaces).
- **Learning review**: the stored result of one learning pass for one close of one incident.
- **Improvement**: a tracked recommendation.
- **Architecture evidence**: why a resource or dependency is believed.

## Success Criteria *(mandatory)*

- **SC-001**: After an incident with admitted findings is resolved, its lessons are in the brain within
  three minutes with no human action.
- **SC-002**: 100% of learned lessons and architecture assumptions show at least one quoted finding and a
  reasoning when opened.
- **SC-003**: Two incidents that support the same conclusion about the same subject leave one lesson.
- **SC-004**: No lesson is learned from a demo room.
- **SC-005**: A person can go from a thought to the incident and finding it came from in two clicks.
- **SC-006**: The Architecture view distinguishes assumed from known at a glance, and every element
  answers "why" on selection.
- **SC-007**: A human-corrected lesson or resource is never changed by learning.

## Assumptions

- Self-monitoring incidents feed the brain like any other.
- Retiring is for administrators; improvements are editable by members.
- Time to detect is not shown: no trigger carries the alert's own start time. The review shows time to
  acknowledge, diagnose, mitigate and resolve.
- Deferred to later phases: memory in the desktop app's and the command line tool's brief (separate
  repository), human "helped / wrong" buttons, nightly consolidation, recovery objectives, relationship
  types other than "depends on", a catch-up sweep for closes missed while the worker was down, backfill
  of past incidents, parity on the Zep backend (links and history are kept in Postgres).
