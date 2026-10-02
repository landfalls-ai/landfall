# Feature Specification: Practice rooms, a pool of simulated incidents a team resolves together

**Feature Branch**: `20261002-124029-practice-rooms`
**Created**: 2026-10-02
**Status**: Draft
**Input**: Operator request (2026-10-02): "add the demo into some kind of interactive interface that when
new users are registered or joining a team, they will be able to enter and explore from a pool of
scenarios. A demo in which they can interact with colleagues and together resolve the first issue."

## The problem

A person who has just registered, or just accepted an invitation to a team, lands in an empty product.
Landfall only shows what it is for when something is broken and more than one person is looking at it.
Until a real incident happens, a new member has nothing to do, and the first real incident is the worst
moment to learn the room.

On 2026-10-01 a realistic, two-person cascading failure was built and rehearsed end to end on the hosted
sandbox (`demos/live-session/`, PR #2311). It works, and it showed the product well: Beacon's first
conclusion was plausible and wrong, the facts that closed the case came from a person's own tools, and the
wall told the truth after each fix. But it is driven by a script on the operator's laptop, one team at a
time, and only the operator can start it.

This feature puts that experience inside the product: any member can open a pool of simulated incidents,
start one, bring colleagues in, and resolve it together.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Start a practice incident from the pool (Priority: P1)

A member who has never been in an incident room opens the product. Home tells them there is a way to try
it now. They open Practice, see a small pool of scenarios, each with a premise that gives nothing away,
how hard it is, how long it takes and how many people it suits. They pick one and start it. Within a
minute they are in a real incident room, clearly marked as practice, where a simulated system is failing
live: charts move, logs arrive, Beacon investigates, and their own coding agent can join with a link
exactly as it would in a real incident.

**Why this priority**: without this there is no feature. A single person must be able to get from "I just
joined" to "I am inside a live incident" with no help from anyone.

**Independent Test**: as a member of an organization with no incidents, open Practice, start the starter
scenario, and confirm a practice room opens with live simulated data, a Beacon investigation and a
working agent share link, without any setup outside the product.

**Acceptance Scenarios**:

1. **Given** a member who has never taken part in a practice incident, **When** they open Home,
   **Then** they see an invitation to try a practice incident that leads to the scenario pool.
2. **Given** the scenario pool, **When** the member reads a scenario card, **Then** they see its title,
   a premise that does not reveal the cause, difficulty, expected duration, the team size it suits and
   what it exercises.
3. **Given** a scenario, **When** the member starts it, **Then** within 60 seconds a practice room exists,
   is marked as practice everywhere it is shown, and its simulated system is already failing.
4. **Given** a practice room, **When** the member asks Beacon or their own agent about the system,
   **Then** the answers come from the simulated system's live data and from nothing else.
5. **Given** a practice room, **When** a real incident opens in the same organization, **Then** the real
   incident is unaffected: practice data, practice findings and practice sources do not appear in it.

---

### User Story 2 - Bring colleagues in and work it together (Priority: P1)

The member who started the practice wants a colleague. Every other member of the organization sees that
a practice is in progress and can join it in one click, from Home or from Practice. The starter can also
copy an invitation link. Inside the room they split the work, share findings, review each other's
findings and watch the same wall, exactly as in a real incident. The scenario tells them how many people
it suits and suggests how to split.

**Why this priority**: the request is a demo "in which they can interact with colleagues and together
resolve the first issue". A solo-only practice misses the point of the product.

**Independent Test**: with two members signed in on two machines, one starts a scenario; the other sees
it on Home, joins in one click, and both see each other's messages, findings and votes in the room.

**Acceptance Scenarios**:

1. **Given** a practice in progress, **When** another member opens Home or Practice, **Then** they see
   who started it, which scenario, how long ago, and a way to join.
2. **Given** a practice in progress, **When** a second member tries to start another scenario,
   **Then** they are told one is already running and offered to join it instead.
3. **Given** two members in a practice room, **When** one shares a finding, **Then** the other can review
   it and their vote counts, as in a real incident.
4. **Given** a practice room, **When** a member leaves and comes back, **Then** they return to the same
   room with everything that happened in between.

---

### User Story 3 - Fix it for real, on a sandbox that belongs to this practice (Priority: P1)

The simulated system is broken in a way that people can actually repair. Each practice has its own
sandbox: its own simulated cloud account that no other practice can see or change. The room shows how to
reach it from a terminal, with details that can be copied. For people without a terminal, the practice
offers a sandbox console in the browser where the same changes can be made by hand. When someone makes a
change, right or wrong, the simulated system responds truthfully and the wall shows it. A partial fix
helps partly. The wrong fix does not help.

**Why this priority**: resolving is the promise. An incident nobody can fix is a slideshow, and a member
without a terminal must not be stuck at the last step.

**Independent Test**: start a scenario, apply its fix once through a terminal and, in a second run, once
through the sandbox console; in both the system recovers on the wall within the time the scenario states.
Start two practices in two organizations and confirm a change in one has no effect on the other.

**Acceptance Scenarios**:

1. **Given** a practice room, **When** a member opens the sandbox access panel, **Then** they see
   everything needed to reach this practice's sandbox from their own terminal, each item copyable.
2. **Given** a practice room, **When** a member applies the correct change from a terminal or from the
   sandbox console, **Then** the simulated system starts recovering within one minute and the wall
   shows it.
3. **Given** a scenario with more than one cause, **When** only one is fixed, **Then** the system
   improves by the amount that fix is worth and no more.
4. **Given** two practices running in two organizations, **When** one team changes its sandbox,
   **Then** the other team's system and data do not change.
5. **Given** the sandbox console, **When** an agent (Beacon or a person's own agent) is asked to apply a
   fix, **Then** it cannot: only a signed-in person can change the sandbox, and the room's own
   remediation flow stays suggest-only.

---

### User Story 4 - A guide, hints when stuck, and a debrief at the end (Priority: P2)

A person new to the product does not know what a good next step looks like. The practice carries a guide:
a short briefing, a list of milestones that tick themselves off as the team reaches them, and hints the
team can ask for one at a time. Hints ask a question rather than give the answer. When the system has
recovered, the practice shows a debrief: what was actually wrong, what the team did and when, which hints
were used, and how long it took. The scenario is then marked as completed for everyone who took part.

**Why this priority**: the first three stories make the practice possible. This one makes it teach, and
gives a team that is stuck a way forward without a host on a call.

**Independent Test**: start a scenario, ask for two hints, fix it, and confirm the milestones advanced on
their own, the debrief names the real cause, lists both hints, and the scenario shows as completed for
each participant on the pool page.

**Acceptance Scenarios**:

1. **Given** a practice room, **When** the team reaches a milestone (the room is joined by a second
   person, a finding is shared, a fix takes effect, the system recovers), **Then** the guide marks it
   without anyone clicking.
2. **Given** a team that is stuck, **When** a member asks for a hint, **Then** the next hint is shown to
   everyone in the practice and recorded.
3. **Given** a recovered system, **When** a member opens the debrief, **Then** it states the real cause
   or causes, the time to recovery, the hints used and the team's key actions in order.
4. **Given** a practice that is not yet solved, **When** a member looks for the cause, **Then** no page
   of the product reveals it before the debrief.

---

### User Story 5 - The practice ends cleanly (Priority: P2)

A practice must not linger. A member can end it at any time. One that is abandoned ends by itself. When
it ends, its sandbox is cleaned up, its room is closed and kept as a record marked practice, and the
organization can start another. Nothing from a practice reaches the organization's real record: it does
not page anyone, does not send a stakeholder update outside the product, and does not write the
organization's memory.

**Why this priority**: practice that leaks into the real record, or leaves a sandbox running, costs trust
and capacity. It is not needed to demonstrate the first run, so it follows the first three.

**Independent Test**: start a practice and abandon it; confirm it ends after the idle limit, the sandbox
is gone, the room is closed and marked practice, no page was sent, no memory was written, and a new
practice can be started.

**Acceptance Scenarios**:

1. **Given** a practice in progress, **When** any participant ends it, **Then** the simulation stops,
   the room is closed, and the pool page allows a new start.
2. **Given** a practice nobody has touched for the idle limit, **When** the limit passes, **Then** it
   ends by itself in the same way.
3. **Given** a practice room, **When** a stakeholder update is approved in it, **Then** nothing leaves
   the product.
4. **Given** a finished practice, **When** a real incident later opens, **Then** the organization's
   memory and similar-incident suggestions contain nothing from the practice.

---

### Edge Cases

- The practice sandbox is at capacity: starting is refused with a plain message and nothing is half
  created.
- The simulation cannot reach the sandbox mid-practice: the room says the practice data is paused, and
  resumes without losing its place when the sandbox returns.
- A member's role does not allow declaring incidents: they can still join a practice; who may start one
  is stated in the requirements.
- The person who started the practice leaves the organization or closes the browser: the practice goes on
  for the others.
- A fix is applied before the team has found the cause, or in an unexpected order: the system responds
  truthfully in every order.
- Someone breaks the sandbox further (deletes a route, uploads a broken file): the system gets worse in
  the way that change implies, and can still be repaired.
- A practice is started while a real incident is open: allowed, and the two never mix.
- The product is redeployed or restarted during a practice: the practice continues from where it was.

## Requirements *(mandatory)*

### Functional Requirements

**The pool**

- **FR-001**: The product MUST offer a scenario pool page listing every available scenario with its
  title, a premise that does not reveal the cause, difficulty, expected duration, suited team size and
  what it exercises.
- **FR-002**: The pool MUST ship with at least two scenarios: a starter one person can finish in about
  15 minutes with a single fix, and an advanced one meant for two or more people with two independent
  fixes.
- **FR-003**: Adding a scenario MUST NOT require changes to the pool page, the room or the lifecycle:
  a scenario is one self-contained definition.
- **FR-004**: The pool MUST show, per member, which scenarios they have completed.
- **FR-005**: Home MUST invite a member who has not completed any practice to the pool, and MUST show
  every member a practice in progress in their organization with a way to join.

**Starting and joining**

- **FR-006**: Any member whose role allows taking part in incidents MUST be able to start a practice and
  to join one. Read-only roles MUST be able to watch.
- **FR-007**: An organization MUST have at most one practice in progress. A second start MUST be refused
  with an offer to join the running one.
- **FR-008**: Starting MUST produce, within 60 seconds, a practice room whose simulated system is
  already failing, with Beacon's investigation started.
- **FR-009**: A practice room MUST be a real incident room with every room capability a member has in a
  real incident, and MUST be marked as practice wherever it appears (room header, incident lists,
  Home, the postmortem).
- **FR-010**: Members MUST be able to bring others in through the product's existing ways of sharing a
  room, including a person's own coding agent.

**The sandbox**

- **FR-011**: Each practice MUST have its own sandbox that no other practice, in any organization, can
  read or change through the product.
- **FR-012**: Everything the practice room reads (Beacon, members' agents, the wall) MUST come from that
  practice's sandbox only, and the practice's data source MUST NOT be offered in any other room.
- **FR-013**: The room MUST show how to reach the practice's sandbox from a member's own terminal, with
  copyable details, and MUST NOT require any secret that belongs to a real system.
- **FR-014**: The practice MUST offer a sandbox console in the browser through which a signed-in person
  can make the changes the scenario allows. No agent may use it.
- **FR-015**: The simulated system MUST respond truthfully to every change, in any order: a correct fix
  recovers what it is worth, a partial fix helps partly, a harmful change makes it worse.
- **FR-016**: The number of practices in progress across all organizations MUST be capped; at the cap a
  start MUST be refused with a plain message.

**Guide, hints, debrief**

- **FR-017**: A practice MUST carry a briefing and a list of milestones that advance from what actually
  happened in the room and in the sandbox, without manual ticking.
- **FR-018**: A member MUST be able to ask for the next hint. Hints MUST be questions that point at
  evidence, MUST be visible to all participants, and MUST be recorded.
- **FR-019**: Once the simulated system has recovered, the practice MUST offer a debrief with the real
  cause or causes, the time to recovery, the hints used and the team's key actions in order.
- **FR-020**: No page MUST reveal a scenario's cause before its debrief is available. The debrief MUST
  also be available after a practice is ended unsolved.
- **FR-021**: Completing a practice MUST be recorded for each member who took part.

**Ending and containment**

- **FR-022**: Any participant MUST be able to end a practice. A practice MUST end by itself after an
  idle limit and after a maximum duration.
- **FR-023**: Ending MUST stop the simulation, release the sandbox, close the room and keep it as a
  record marked practice.
- **FR-024**: A practice MUST NOT page anyone, MUST NOT send anything outside the product, MUST NOT write
  the organization's memory, and MUST NOT appear in similar-incident suggestions or in the
  organization's incident statistics.
- **FR-025**: A practice MUST survive a restart or redeploy of the product without losing its state.
- **FR-026**: Starting, joining, hints, sandbox console changes and ending MUST be recorded in the
  organization's audit trail with who did them.

**Operation**

- **FR-027**: The feature MUST be switchable off for a deployment, and when off MUST leave no visible
  trace in the product.
- **FR-028**: An operator MUST be able to see how many practices are in progress and to end any of them.

### Key Entities

- **Scenario**: a self-contained definition of one simulated incident: how it is presented in the pool,
  the simulated system and its failure, what can be changed and what each change does, its milestones,
  hints and debrief.
- **Practice run**: one team's play of one scenario: which organization, who started it, when, its
  sandbox, its room, its state (preparing, in progress, recovered, ended), what was changed and when,
  hints used, and when it ended and why.
- **Practice participation**: that a member took part in a run, and whether the run was solved.
- **Practice sandbox**: the isolated simulated cloud account a run owns, with the access details shown
  to its participants.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new member reaches a live practice room in under 2 minutes from opening the product,
  with no setup outside it.
- **SC-002**: A second member joins a practice in progress in one click from Home.
- **SC-003**: The starter scenario is solvable by one person using only the browser in under 15 minutes.
- **SC-004**: In the advanced scenario, each fix changes the wall within 1 minute of being applied, and
  every combination of fixes produces the outcome the scenario documents.
- **SC-005**: Two practices in two organizations run at the same time with no change in one visible in
  the other.
- **SC-006**: After a practice ends, the organization's memory, statistics, pages sent and outbound
  messages are exactly what they were before it started.
- **SC-007**: An abandoned practice is fully cleaned up within 10 minutes of its limit.
- **SC-008**: With the feature switched off, no page, link or request related to it is reachable.

## Assumptions

- **One practice per organization at a time.** The request is about a team's shared first incident. It
  also keeps "join the practice in progress" unambiguous. Several at once is a later change.
- **The pool starts with two scenarios** built from simulations that already exist and have been
  rehearsed on the hosted sandbox: the single-cause checkout config incident and the two-cause egress
  cascade. More are added as definitions.
- **Practice starts already broken.** A new member should not wait for a fault to fire. The scenario's
  history is seeded so the alert has just fired when the room opens.
- **The sandbox console is the simulated cloud's own console, not a Landfall remediation.** Landfall's
  rule that it never executes a change on a customer's systems stands: in the room, agents suggest and a
  person records what they applied. The console is where a person without a terminal applies it.
- **A practice room uses the organization's normal Beacon.** It costs real model usage per practice. The
  cap on practices in progress bounds it.
- **Capacity is small at first.** The hosted sandbox is one small shared instance. The global cap starts
  low and is a setting.
- **The existing first-run guided demo is not removed by this feature.** How the two relate (replace,
  link, or leave) is settled in planning once its current state in production is confirmed.
- **Idle limit 30 minutes, maximum duration 2 hours**, both settings.
- **Docs**: the docs site gets a page describing Practice. This is not a new external integration, so
  the four integration requirements of the constitution do not apply.
