# Feature Specification: Demo sandbox, a catalog of simulated incidents a team investigates together

**Feature Branch**: `20261002-124029-practice-rooms`
**Created**: 2026-10-02
**Status**: Draft
**Input**: Operator requests (2026-10-02):

1. "add the demo into some kind of interactive interface that when new users are registered or joining a
   team, they will be able to enter and explore from a pool of scenarios. A demo in which they can
   interact with colleagues and together resolve the first issue."
2. "Yes, you can add the demo sandbox console."
3. "in the demo catalog we should have many scenarios from easy scenarios with explanation into medium
   and hard scenarios in different kind of incident and triggers. I want you to plan a demo sandbox user
   interface with different scenarios of incidents that user will be able to easily choose from the list
   and together investigate to see the value of the system."
4. Revision, later the same day: "I don't think that it should have its own vertical in the side menu
   because that's something that is going to be more or less used once or maybe twice when a new
   organization is being created. So it should be somewhere in the incident tab, the ability to click on
   demo. And then there should be a list with all the incidents that can be created ... There should be a
   general explanation what is going to happen, but once clicked and started, basically local stack or
   whatever other simulator should be loaded with the incident resources and a link should be provided
   to the investigators. So they can start investigating."

**Names.** What a person sees is the **Demo sandbox**: a **scenario catalog**, and **demo rooms**. In code
the feature is `practice` (the repository already has a `demo` module, the first-run guided demo, and a
`sandbox-worker`, which runs widget code; neither is this).

## The problem

A person who has just registered, or just accepted an invitation to a team, lands in an empty product.
Landfall only shows what it is for when something is broken and more than one person is looking at it.
Until a real incident happens, a new member has nothing to do, and the first real incident is the worst
moment to learn the room.

On 2026-10-01 a realistic two-person cascading failure was built and rehearsed end to end on the hosted
sandbox (`demos/live-session/`, PR #2311). It showed the product well: Beacon's first conclusion was
plausible and wrong, the facts that closed the case came from a person's own tools, and the wall told the
truth after each fix. But it is driven by a script on the operator's laptop, one team at a time, and only
the operator can start it. An older first-run guided demo also exists; it opens a room on a sandbox with
no moving data.

This feature puts the experience inside the product: any member opens a catalog of simulated incidents,
picks one that suits their level, brings colleagues in, and resolves it together.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Choose a scenario from the catalog and be inside it in a minute (Priority: P1)

A member who has never been in an incident room opens the product. The Incidents page carries a Demo
button (and, while the organization has no incidents, its empty state points at it). They click it and
see a short explanation of what is about to happen, followed by a catalog: scenarios grouped from easy to hard, each with a
premise that gives nothing away, the kind of incident it is, what raised the alarm, how long it takes,
how many people it suits and what it needs. They can narrow the list by level, kind and alert source.
They pick one and start it. The simulator is loaded with that incident's resources, and the page hands
them the links an investigator needs: the room, the join link for a coding agent, and how to reach the
sandbox from a terminal. Within a minute they are in a real incident room, clearly marked as a demo,
where a simulated system is failing live: charts move, logs arrive, Beacon investigates, and their own
coding agent can join with a link exactly as it would in a real incident.

**Why this priority**: without this there is no feature. A single person must be able to get from "I just
joined" to "I am inside a live incident" with no help from anyone.

**Independent Test**: as a member of an organization with no incidents, open the Demo sandbox, start an
easy scenario, and confirm a demo room opens with live simulated data, a Beacon investigation and a
working agent share link, with no setup outside the product.

**Acceptance Scenarios**:

1. **Given** any member, **When** they open the Incidents page, **Then** they see a Demo button; the
   product's side menu has no Demo destination.
2. **Given** the catalog, **When** the member reads a scenario, **Then** they see its title, a premise
   that does not reveal the cause, its level, the kind of incident, the alert source that raises it,
   expected duration, the team size it suits, what it exercises and what a participant needs.
3. **Given** the catalog, **When** the member filters by level, kind or alert source, **Then** only
   matching scenarios remain, and clearing the filters restores the list.
4. **Given** a scenario, **When** the member starts it, **Then** within 60 seconds a demo room exists,
   is marked as a demo everywhere it is shown, opened by the alert source the scenario names, and its
   simulated system is already failing.
5. **Given** a demo room, **When** the member asks Beacon or their own agent about the system,
   **Then** the answers come from the simulated system's live data and from nothing else.
6. **Given** a demo room, **When** a real incident opens in the same organization, **Then** the real
   incident is unaffected: demo data, demo findings and the demo's data source do not appear in it.

---

### User Story 2 - Bring colleagues in and investigate together (Priority: P1)

The member who started the demo wants a colleague. Every other member of the organization sees that a
demo is in progress and can join it in one click, from Home or from the Demo sandbox. Inside the room
they split the work, share findings, review each other's findings and watch the same wall, exactly as in
a real incident. The scenario says how many people it suits and suggests how to split.

**Why this priority**: the request is a demo "in which they can interact with colleagues and together
resolve the first issue". A solo-only demo misses the point of the product.

**Independent Test**: with two members signed in on two machines, one starts a scenario; the other sees
it on Home, joins in one click, and both see each other's messages, findings and votes in the room.

**Acceptance Scenarios**:

1. **Given** a demo in progress, **When** another member opens Home or the Demo sandbox, **Then** they
   see who started it, which scenario, how long ago, who is in it, and a way to join.
2. **Given** a demo in progress, **When** a second member tries to start another scenario,
   **Then** they are told one is already running and offered to join it instead.
3. **Given** two members in a demo room, **When** one shares a finding, **Then** the other can review it
   and their vote counts, as in a real incident.
4. **Given** a demo room, **When** a member leaves and comes back, **Then** they return to the same room
   with everything that happened in between.

---

### User Story 3 - Fix it for real, on a sandbox that belongs to this demo (Priority: P1)

The simulated system is broken in a way that people can actually repair. Each demo has its own sandbox:
its own simulated cloud account that no other demo can see or change. There are two ways to change it.
A person with a terminal pastes one block and uses their own tools, and their own coding agent can use
the same access. A person without one uses the **sandbox console**, a page that plays the simulated
company's cloud console: the config files and network settings the scenario allows, edited by hand.
When someone makes a change, right or wrong, the simulated system responds truthfully and the wall shows
it. A partial fix helps partly. The wrong fix does not help.

**Why this priority**: resolving is the promise, and a member without a terminal must not be stuck at
the last step. The operator approved the console on 2026-10-02.

**Independent Test**: start a scenario and apply its fix from a terminal; in a second run apply it from
the sandbox console; in both the system recovers on the wall within the time the scenario states. Start
two demos in two organizations and confirm a change in one has no effect on the other.

**Acceptance Scenarios**:

1. **Given** a demo, **When** a member opens its sandbox access, **Then** they see one block to paste
   into a terminal that gives that terminal, and any agent started from it, access to this demo's
   sandbox and to nothing real.
2. **Given** a demo, **When** a member opens the sandbox console, **Then** they see the things this
   scenario lets a person change, with their current values, and nothing that tells them which to change.
3. **Given** a demo room, **When** a member applies the correct change from a terminal or from the
   console, **Then** the simulated system starts recovering within one minute and the wall shows it.
4. **Given** a scenario with more than one cause, **When** only one is fixed, **Then** the system
   improves by the amount that fix is worth and no more.
5. **Given** two demos running in two organizations, **When** one team changes its sandbox,
   **Then** the other team's system and data do not change.
6. **Given** the sandbox console, **When** Beacon or a member's agent is asked to apply a fix through
   Landfall, **Then** it cannot: only a signed-in person can use the console, and the room's own
   remediation flow stays suggest-only.

---

### User Story 4 - A guide that teaches: explained steps, hints and a debrief (Priority: P1)

A person new to the product does not know what a good next step looks like. Every demo carries a guide.
Easy scenarios are **guided**: the guide walks through the investigation step by step, and each step
says what to do in the room, what to notice, and why an experienced responder does it. Medium and hard
scenarios give a briefing and milestones only, and hints the team can ask for one at a time; a hint asks
a question that points at evidence, it does not give the answer. When the system has recovered, the demo
shows a debrief: what was actually wrong, what the team did and when, the false leads, the hints used and
how long it took. The scenario is then marked completed for everyone who took part.

**Why this priority**: the operator asked for "easy scenarios with explanation". Without the guide the
catalog is a set of puzzles; with it, the first scenario teaches the product.

**Independent Test**: start an easy scenario and follow its guided steps to recovery without any other
help; start a hard one, ask for two hints, fix it, and confirm the debrief names the real causes, lists
both hints, and the scenario shows as completed for each participant in the catalog.

**Acceptance Scenarios**:

1. **Given** an easy scenario, **When** a member opens the guide, **Then** each step explains what to
   do, what to look for and why, and the next step opens when the team has done the current one or
   chooses to move on.
2. **Given** any demo, **When** the team reaches a milestone (a second person joined, an agent joined,
   a finding was shared, a finding was reviewed, a fix took effect, the system recovered), **Then** the
   guide marks it without anyone clicking.
3. **Given** a team that is stuck, **When** a member asks for a hint, **Then** the next hint is shown to
   everyone in the demo and recorded.
4. **Given** a recovered system, **When** a member opens the debrief, **Then** it states the real cause
   or causes, the fixes, the false leads, the time to recovery, the hints used and what changed in the
   sandbox in order.
5. **Given** a demo that is not yet solved, **When** a member looks for the cause, **Then** no page of
   the product reveals it before the debrief.

---

### User Story 5 - A catalog wide enough to show the product (Priority: P2)

One scenario shows one thing. The catalog covers different kinds of incident (a bad deploy, a config
mistake, a dependency failing, capacity, the network, a queue, data, security, an expiry), different
alert sources (the monitoring, paging, error tracking, source control and security tools Landfall opens
rooms from), and three levels. A team that finishes one has a reason to try the next.

**Why this priority**: the operator asked for "many scenarios ... in different kind of incident and
triggers". The first four stories work with a small catalog; this one fills it.

**Independent Test**: the catalog lists at least twelve scenarios, at least three per level, covering at
least six kinds of incident and at least six alert sources; each one that is available can be started
and solved; each one not yet available says so and cannot be started.

**Acceptance Scenarios**:

1. **Given** the catalog, **When** a member counts by level, **Then** easy, medium and hard each have at
   least three scenarios.
2. **Given** an available scenario, **When** it is started, **Then** its room is opened by the alert
   source it names, with an alert a responder would recognize from that tool.
3. **Given** a scenario that is planned but not built, **When** a member looks at it, **Then** it is
   shown as coming soon and cannot be started.
4. **Given** a member who has completed scenarios, **When** they open the catalog, **Then** those are
   marked completed and the next suggested scenario is highlighted.

---

### User Story 6 - The demo ends cleanly and leaves no trace in the real record (Priority: P2)

A demo must not linger. A member can end it at any time. One that is abandoned ends by itself. When it
ends, its sandbox is cleaned up, its room is closed and kept as a record marked demo, and the
organization can start another. Nothing from a demo reaches the organization's real record: it does not
page anyone, does not send a stakeholder update or a notice outside the product, does not write the
organization's memory, and does not count in its statistics.

**Why this priority**: a demo that leaks into the real record, or leaves a sandbox running, costs trust
and capacity. It is not needed to show the first run, so it follows the first four.

**Independent Test**: start a demo and abandon it; confirm it ends after the idle limit, the sandbox is
gone, the room is closed and marked demo, nothing was sent, no memory was written, statistics did not
move, and a new demo can be started.

**Acceptance Scenarios**:

1. **Given** a demo in progress, **When** any participant ends it, **Then** the simulation stops, the
   room is closed, and the catalog allows a new start.
2. **Given** a demo nobody has touched for the idle limit, **When** the limit passes, **Then** it ends
   by itself in the same way.
3. **Given** a demo room, **When** a stakeholder update is approved in it or it is resolved, **Then**
   nothing leaves the product.
4. **Given** a finished demo, **When** a real incident later opens, **Then** the organization's memory,
   similar-incident suggestions and statistics contain nothing from the demo.

---

### Edge Cases

- The demo sandbox is at capacity: starting is refused with a plain message and nothing is half created.
- The simulation cannot reach the sandbox mid-demo: the guide says the demo data is paused, and it
  resumes without losing its place when the sandbox returns.
- A member's role is read-only: they can watch a demo; they cannot start one or use the console.
- The person who started the demo leaves the organization or closes the browser: the demo goes on for
  the others.
- A fix is applied before the team has found the cause, or in an unexpected order: the system responds
  truthfully in every order.
- Someone breaks the sandbox further (removes a route, uploads a broken file): the system gets worse in
  the way that change implies, and can still be repaired.
- A demo is started while a real incident is open: allowed, and the two never mix.
- The product is redeployed or restarted during a demo: the demo continues from where it was.
- Two people change the same thing in the console at once: the last change wins and both see it.

## Requirements *(mandatory)*

### Functional Requirements

**The catalog**

- **FR-001**: The Incidents page MUST carry a Demo button that opens the Demo sandbox: a general
  explanation of what will happen (a sandbox is built, an alert fires, a real room opens, nothing real
  can break), followed by a list of every scenario with its title, a
  premise that does not reveal the cause, level (easy, medium, hard), kind of incident, alert source,
  expected duration, suited team size, what it exercises and what a participant needs.
- **FR-002**: The catalog MUST be filterable by level, kind of incident and alert source, and MUST group
  scenarios by level by default.
- **FR-003**: The catalog MUST list at least twelve scenarios across at least six kinds of incident and
  at least six alert sources, with at least three per level. A scenario that is planned but not yet
  playable MUST be shown as coming soon and MUST NOT be startable.
- **FR-004**: Adding a scenario MUST NOT require changes to the catalog page, the room or the lifecycle:
  a scenario is one self-contained definition.
- **FR-005**: The catalog MUST show, per member, which scenarios they have completed, and MUST suggest
  the next one.
- **FR-006**: The Demo sandbox MUST NOT have a destination of its own in the product's side menu. It is
  reached from the Incidents page. The Incidents page MUST show every member a demo in progress in their
  organization with a way to join, and its empty state (an organization with no incidents) MUST point at
  the Demo button.

**Starting and joining**

- **FR-007**: Any member whose role allows taking part in incidents MUST be able to start a demo and to
  join one. Read-only roles MUST be able to watch.
- **FR-008**: An organization MUST have at most one demo in progress. A second start MUST be refused
  with an offer to join the running one.
- **FR-009**: Starting MUST produce, within 60 seconds, a demo room whose simulated system is already
  failing, opened by the scenario's alert source, with Beacon's investigation started.
- **FR-010**: A demo room MUST be a real incident room with every room capability a member has in a
  real incident, and MUST be marked as a demo wherever it appears (room header, incident lists, Home,
  the postmortem).
- **FR-011**: Once a demo has started, the product MUST hand the investigators what they need to begin,
  in one place and copyable: the link to the room, the room's join link for a coding agent, and the
  sandbox access block of FR-014. Members MUST also be able to bring others in through the product's
  existing ways of sharing a room.

**The sandbox**

- **FR-012**: Each demo MUST have its own sandbox that no other demo, in any organization, can read or
  change through the product.
- **FR-013**: Everything the demo room reads (Beacon, members' agents, the wall) MUST come from that
  demo's sandbox only, and the demo's data source MUST NOT be offered or readable in any other room, in
  the organization's integration settings or in any organization-wide feature.
- **FR-014**: The demo MUST show how to reach its sandbox from a member's own terminal as one copyable
  block, and MUST NOT require any secret that belongs to a real system.
- **FR-015**: The demo MUST offer a sandbox console through which a signed-in person whose role allows
  taking part in incidents can make the changes the scenario allows. The console MUST present itself as
  the simulated company's cloud console, MUST NOT say which change is the fix, and MUST NOT be usable by
  Beacon, by a member's agent or by any automation.
- **FR-016**: The simulated system MUST respond truthfully to every change, in any order: a correct fix
  recovers what it is worth, a partial fix helps partly, a harmful change makes it worse.
- **FR-017**: The number of demos in progress across all organizations MUST be capped; at the cap a
  start MUST be refused with a plain message.

**Guide, hints, debrief**

- **FR-018**: Every demo MUST carry a briefing and milestones that advance from what actually happened
  in the room and in the sandbox, without manual ticking.
- **FR-019**: An easy scenario MUST carry guided steps; each step MUST say what to do, what to notice and
  why. Medium and hard scenarios MUST NOT show guided steps.
- **FR-020**: A member MUST be able to ask for the next hint. Hints MUST be questions that point at
  evidence, MUST be visible to all participants, and MUST be recorded.
- **FR-021**: Once the simulated system has recovered, the demo MUST offer a debrief with the real cause
  or causes, the fixes, the false leads, the time to recovery, the hints used and what changed in the
  sandbox in order. The debrief MUST also be available after a demo is ended unsolved.
- **FR-022**: No page MUST reveal a scenario's cause before its debrief is available.
- **FR-023**: Completing a demo MUST be recorded for each member who took part.

**Ending and containment**

- **FR-024**: Any participant MUST be able to end a demo. A demo MUST end by itself after an idle limit
  and after a maximum duration.
- **FR-025**: Ending MUST stop the simulation, release the sandbox, close the room and keep it as a
  record marked demo.
- **FR-026**: A demo MUST NOT page anyone, MUST NOT send anything outside the product (stakeholder
  updates, resolved notices, chat mirrors), MUST NOT write the organization's memory, and MUST NOT
  appear in similar-incident suggestions or in the organization's incident statistics.
- **FR-027**: A demo MUST survive a restart or redeploy of the product without losing its state.
- **FR-028**: Starting, joining, hints, sandbox console changes and ending MUST be recorded in the
  organization's audit trail with who did them.
- **FR-029**: Only the product itself may mark a room as a demo. A member or an agent MUST NOT be able
  to mark or unmark one.

**Operation**

- **FR-030**: The feature MUST be switchable per deployment: off, on for named organizations, or on for
  all. When off for an organization it MUST leave no visible trace there.
- **FR-031**: An operator MUST be able to see how many demos are in progress and to end any of them.
- **FR-032**: While the Demo sandbox is on for an organization, it replaces the older first-run guided
  demo there: the guided demo is not seeded and its prompts are not shown.

### Key Entities

- **Scenario**: a self-contained definition of one simulated incident: how it is presented in the
  catalog (level, kind, alert source), the simulated system and its failure, what can be changed and
  what each change does, its guided steps or hints, milestones and debrief, and whether it is available.
- **Demo run**: one team's play of one scenario: which organization, who started it, when, its sandbox,
  its room, its state (preparing, in progress, recovered, ended), what was changed and when, hints used,
  and when it ended and why.
- **Participation**: that a member took part in a run, and whether the run was solved.
- **Demo sandbox account**: the isolated simulated cloud account a run owns, with the access details
  shown to its participants and the things its console lets a person change.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new member reaches a live demo room in under 2 minutes from opening the product, with no
  setup outside it.
- **SC-002**: A second member joins a demo in progress in one click from Home.
- **SC-003**: An easy scenario is solvable by one person using only the browser, following its guided
  steps, in under 15 minutes.
- **SC-004**: In a scenario with two causes, each fix changes the wall within 1 minute of being applied,
  and every combination of fixes produces the outcome the scenario documents.
- **SC-005**: Two demos in two organizations run at the same time with no change in one visible in the
  other.
- **SC-006**: After a demo ends, the organization's memory, statistics and everything sent outside the
  product are exactly what they were before it started.
- **SC-007**: An abandoned demo is fully cleaned up within 10 minutes of its limit.
- **SC-008**: With the feature off for an organization, no page, link or request related to it is
  reachable there.
- **SC-009**: The catalog offers at least twelve scenarios, of which at least six are playable in the
  first release, covering all three levels.

## Assumptions

- **One demo per organization at a time.** The request is about a team's shared first incident. It also
  keeps "join the demo in progress" unambiguous. Several at once is a later change.
- **A demo starts already broken.** A new member should not wait for a fault to fire. The scenario's
  history is seeded so the alert has just fired when the room opens.
- **The sandbox console is an accepted, narrow exception to Constitution Principle V** ("Landfall MUST
  NOT offer a way to approve or run a change"), by operator decision of 2026-10-02. It changes only a
  demo's own simulated account, only by a signed-in person's hand, never through an agent, and the
  room's remediation flow stays suggest-only. The plan records it in the constitution.
- **A demo room uses the organization's normal Beacon.** It costs real model usage per demo. The cap on
  demos in progress bounds it.
- **Capacity is small at first.** The hosted sandbox is one small shared instance. The global cap starts
  low and is a setting.
- **The first release ships a subset of the catalog as playable** and the rest as coming soon, so the
  whole plan is visible and each later scenario is one definition.
- **Idle limit 30 minutes, maximum duration 2 hours**, both settings.
- **Docs**: the docs site gets a Demo sandbox page. This is not a new external integration, so the four
  integration requirements of the constitution do not apply.
- **The desktop app (Edge) does not get the Demo sandbox pages in this feature.** A demo room itself
  opens there like any room. Parity is a follow-up.
