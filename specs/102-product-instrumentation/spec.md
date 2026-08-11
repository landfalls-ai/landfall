# Feature Specification: Product Instrumentation

**Feature Branch**: `102-product-instrumentation`
**Created**: 2026-08-11
**Status**: Draft
**Input**: Review of the shipped analytics implementation (features 038 and 099), read from source on 2026-08-11.

## Problem

Landfall measures how people arrive and stops at the front door. The shipped event
canon covers landing, signup, organization creation, incident creation, one agent
approval and invitations. It covers nothing that happens after a person is inside the
product, and it contains several properties that look like segmentation dimensions but
are hardcoded constants.

Four specific consequences, each verified against the source rather than inferred:

1. **No sign-in is recorded anywhere.** The question "how many people try to sign in,
   and how many fail" cannot be answered at all. A failed sign-in is the loudest churn
   signal at this stage of the product, and the most recent real instance of it (a
   published CLI release that could not reach the product) reached the operator through
   a person's message rather than through any measurement.

2. **The war room emits nothing.** The product premise is that humans and AI agents
   share context in a live room. Nothing is recorded when an incident is opened, a
   message is sent, an agent posts a finding, a widget renders, a postmortem is read, or
   an incident is resolved. The only observable fact about an incident is that it was
   created, so "did anyone actually use it" is unanswerable.

3. **Everything is emitted from the browser.** The audience is engineers, a population
   with high ad-blocker use, so undercounting is structural rather than incidental. The
   same defect class recently hid every invitation-based registration until one call site
   was fixed, and it can recur at any new call site because correctness depends on a
   person remembering to add a line.

4. **Several recorded properties are constants.** Incident source and demo flag, the
   agent-approval dry-run flag, invitation count and the onboarding step name are
   hardcoded at every call site. The onboarding stage is worse than uninformative: its
   completion event fires on the same line as organization creation with a total step
   count of one, so it is a synonym for a different event and adds nothing to the funnel
   while appearing to add a stage.

The durable fix for (3) is that the facts worth measuring already exist on the server,
in the event-sourced incident timeline and in the database. The browser is being asked to
re-derive product truth that the server already holds.

## Scope note on population

The real population today is four people, two of them external. **This feature does not
aim to produce statistical conclusions and will not produce them at this volume.** Its
purpose is to build history so that conclusions are available when volume arrives, and to
give per-person operational visibility in the meantime ("this person got stuck here"),
which is useful at four users in a way that aggregate rates are not. Feature 038's
regression thresholds require hundreds of entries per window and will correctly stay
silent.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See who is trying to get in, and who fails (Priority: P1)

The operator wants to answer, without asking anyone, how many people attempted to sign
in over a period, how many succeeded, how many failed, and for what class of reason.

**Why this priority**: It is the question the operator has actually asked more than once,
it is currently unanswerable, and it is the smallest change in the feature. A sign-in
that fails is the clearest signal that a real person wanted in and did not get in.

**Independent Test**: Attempt a successful sign-in and a failed one against a running
environment, then confirm both appear as distinct records with the failure carrying a
reason class, without any other part of this feature being present.

**Acceptance Scenarios**:

1. **Given** a signed-out person on the organization-first sign-in screen, **When** they
   submit valid credentials, **Then** an attempt and a success are both recorded, and the
   success is attributed to the same pseudonymous person identifier used elsewhere.
2. **Given** a signed-out person, **When** they submit credentials that are rejected,
   **Then** an attempt and a failure are recorded, the failure carries a reason drawn from
   a fixed set of classes, and no email address, password, organization name or free text
   appears in the record.
3. **Given** a person whose organization uses its own identity provider, **When** they
   sign in through it, **Then** the attempt and outcome are recorded with the method
   distinguished from password sign-in.

---

### User Story 2 - Product events are emitted by the server, not the browser (Priority: P2)

The operator wants counts of the things that matter to be right, rather than approximately
right and silently biased by whoever blocks scripts.

**Why this priority**: This is the durable fix. It makes the undercount class of defect
structurally impossible for the events it covers rather than fixing it one call site at a
time, and it is the foundation the war-room story rides on.

**Independent Test**: With the browser's analytics fully blocked, perform a registration
and create an incident, then confirm both are recorded with the correct pseudonymous
identifier. Confirm that performing the same actions with analytics unblocked produces one
record each and not two.

**Acceptance Scenarios**:

1. **Given** a browser with analytics blocked, **When** a person registers, **Then** the
   registration is recorded.
2. **Given** analytics working normally, **When** a person registers, **Then** exactly one
   registration record exists for that action, not two.
3. **Given** the analytics destination is unreachable or slow, **When** any product action
   is performed, **Then** the action itself succeeds normally and the person experiences no
   added delay or error.
4. **Given** no analytics credential is configured, **When** the system runs, **Then** no
   attempt to send is made and nothing fails.
5. **Given** a recorded server-side event, **When** its contents are inspected, **Then** it
   contains no email address, display name, organization name, incident title, message body
   or any other free text authored by a person.

---

### User Story 3 - See whether the war room is actually used (Priority: P3)

The operator wants to distinguish an organization that created an incident and abandoned it
from one where people and agents worked in it together.

**Why this priority**: It is the biggest blind spot and it measures the product's actual
premise, but it is larger than the two stories above and is most accurate once the server
emits events.

**Independent Test**: Run one incident from creation through messages by both a person and
an agent to resolution, then confirm the sequence is visible as distinct records including
which participant kind authored each message.

**Acceptance Scenarios**:

1. **Given** an incident, **When** a person opens its war room, **Then** an open is recorded
   once per session rather than once per navigation between tabs within it.
2. **Given** an open incident, **When** a message is posted, **Then** a record is made
   carrying whether the author was a person or an agent, and never the message text.
3. **Given** an agent posts a finding or a widget renders, **Then** each is recorded with a
   kind, and never with any content.
4. **Given** an incident moves to a resolved state, **Then** a record is made carrying how
   long the incident was open as a bounded duration band rather than an exact timestamp pair.
5. **Given** an incident that is synthetic, seeded by the guided demo or created by an
   automated check, **Then** its records are marked so they can be excluded from any count of
   real usage.

---

### User Story 4 - Recorded properties are true (Priority: P4)

The operator wants to be able to segment by a recorded property without the segmentation
being meaningless.

**Why this priority**: Actively misleading data is worse than absent data, but the change is
small and touches events that already exist.

**Independent Test**: Create a demo incident and a real one, approve a proposal, and send an
invitation to more than one address, then confirm each recorded property reflects what
actually happened.

**Acceptance Scenarios**:

1. **Given** a demo or synthetic incident, **When** it is recorded, **Then** its demo flag is
   true and its source reflects how it was created.
2. **Given** an approval, **When** it is recorded, **Then** the dry-run flag reflects the
   actual execution mode rather than a constant.
3. **Given** invitations sent to several addresses at once, **When** recorded, **Then** the
   count reflects the number sent.
4. **Given** the onboarding sequence, **When** it is recorded, **Then** it either represents a
   real sequence of distinct steps or it is removed, and it is not a duplicate of organization
   creation carrying no additional information.

---

### User Story 5 - See whether anyone reads the documentation (Priority: P5)

The operator wants to know whether the documentation site, which is now the entry point for
installing the command-line tool, is reached and which pages are read.

**Why this priority**: It is the top of the real onboarding funnel and is entirely unmeasured,
but it is the least likely of these to change a decision this quarter.

**Independent Test**: Visit several documentation pages and copy an install command, then
confirm page records exist carrying route patterns only.

**Acceptance Scenarios**:

1. **Given** a visitor to any documentation page, **When** the page loads, **Then** a record is
   made carrying a route pattern, never a full address or search string.
2. **Given** the documentation site, **When** its records are inspected, **Then** it writes
   nothing to the visitor's device and collects no identifier that survives the tab, matching the
   marketing site's posture exactly.

---

### User Story 6 - One written definition of an activated organization (Priority: P6)

The operator wants a single agreed answer to "is this customer actually using Landfall", written
down, so that every later conversation and chart refers to the same thing.

**Why this priority**: It costs almost nothing to write and prevents each future chart from
inventing its own definition, but it depends on the earlier stories for the underlying records.

**Independent Test**: Read the definition, then reproduce the number it describes by hand from the
recorded events for a known organization.

**Acceptance Scenarios**:

1. **Given** the definition, **When** applied to an organization where a person and an agent both
   posted in the same incident within the qualifying window, **Then** that organization counts as
   activated.
2. **Given** an organization that only ever created an incident and never worked in it, **Then** it
   does not count as activated.
3. **Given** demo, synthetic and automated-check organizations, **Then** they are excluded.

### Edge Cases

- The analytics destination is down, slow, or rate-limited. No product request may block, fail, or
  slow down as a result.
- No analytics credential is configured, which is the normal state for local development and for
  automated tests. Nothing may attempt to send and nothing may fail.
- The free allowance is exhausted. Collection stops; the product is unaffected; no charge is
  incurred.
- The same logical action is performed while both the browser and the server are capable of
  recording it. It must produce one record, and the spec must name which side owns each fact.
- The server runs as several replicas and retries requests. A single logical action must not
  produce several records.
- A person is not signed in when an action is recorded, so no pseudonymous identifier exists.
- The pseudonymous identifier derived on the server must be identical to the one the browser
  already sends for the same person, or that person becomes two people in the record.
- Roughly seven of the ten organizations present today are demo fixtures or are created twice daily
  by an automated onboarding check. Any count of real usage that includes them is wrong.
- Free text authored by people (incident titles, chat messages, findings, organization names) must
  never reach a recorded property, both because the published privacy notice states that analytics
  receives pseudonymous events only, and because that text may describe people who are not users.

## Requirements *(mandatory)*

### Functional Requirements

**Sign-in visibility**

- **FR-001**: The system MUST record a sign-in attempt, distinguishing the method used.
- **FR-002**: The system MUST record a sign-in outcome as either success or failure.
- **FR-003**: A recorded failure MUST carry a reason drawn from a fixed, enumerated set of classes
  and MUST NOT carry the submitted credential, the email address, the organization name, or any
  message text.

**Authoritative server-side emission**

- **FR-004**: The system MUST emit the product events that represent durable facts from the server,
  where the fact is already known, rather than depending on the browser to report them.
- **FR-005**: Each logical fact MUST be recorded exactly once. The specification MUST name, for every
  event in the canon, which side owns it, and no fact may be owned by both.
- **FR-006**: Emission MUST NOT be able to fail, delay, or alter any product request. A failure to
  send MUST be swallowed and, at most, logged.
- **FR-007**: When no analytics credential is configured, the system MUST make no attempt to send and
  MUST behave identically in every other respect.
- **FR-008**: A server-emitted event MUST identify the person by the same one-way pseudonym the
  browser already uses, so that one person is one person.
- **FR-009**: A server-emitted event MUST NOT contain any email address, display name, organization
  name or slug, incident title, message body, finding text, or any other free text authored by a
  person.
- **FR-010**: Emission MUST be resilient to the system running as several replicas and to request
  retries, such that one logical action yields one record.

**War room engagement**

- **FR-011**: The system MUST record when a war room is opened, at most once per person per incident
  per session, and MUST NOT record a new open when a person moves between tabs inside the same room.
- **FR-012**: The system MUST record a message posted in an incident, carrying whether the author was
  a person or an agent, and never the text.
- **FR-013**: The system MUST record an agent finding and a widget render, each carrying a kind and
  never any content.
- **FR-014**: The system MUST record an incident reaching a resolved state, carrying the time it was
  open as a bounded band rather than exact times.
- **FR-015**: Every incident-related record MUST carry whether the incident is synthetic, so real
  usage can be counted separately.

**Truthful properties**

- **FR-016**: Every property recorded on an event MUST reflect the actual state of the thing being
  recorded. No property may be a constant written at the call site.
- **FR-017**: The onboarding stage MUST either represent a genuine sequence of distinct steps or be
  removed from the canon. It MUST NOT remain as a duplicate of organization creation.

**Documentation site**

- **FR-018**: The documentation site MUST record page views as route patterns.
- **FR-019**: The documentation site MUST write nothing to the visitor's device and MUST NOT collect
  an identifier that survives the browser tab, matching the marketing site exactly, so that the
  published privacy position continues to hold without amendment.

**Definition and review surface**

- **FR-020**: The repository MUST carry one written definition of an activated organization, stating
  the qualifying actions, the window, and the exclusions.
- **FR-021**: A saved review surface MUST exist showing the sign-in funnel, the signup funnel, and
  war-room engagement, so that answering these questions does not require writing a query.

**Guardrails**

- **FR-022**: The property allowlist MUST remain the single chokepoint through which every recorded
  property passes, on the server as well as in the browser, so that a new event cannot smuggle an
  unlisted property.
- **FR-023**: The addition of a new event or property MUST be prevented from silently diverging
  across the places the canon is defined, by an automated check rather than by convention.

### Key Entities

- **Product event**: A named, enumerated fact about a person's interaction with the product, carrying
  only allowlisted properties.
- **Pseudonymous person identifier**: A one-way value derived from the internal account identifier,
  identical whether derived in the browser or on the server, never reversible to a person.
- **Event ownership map**: The record of which side, browser or server, is responsible for emitting
  each event in the canon. The mechanism that makes "exactly once" checkable.
- **Activation definition**: The written statement of what counts as a genuinely-using organization.
- **Synthetic marker**: The flag distinguishing demo, seeded and automated-check records from records
  of real people.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The operator can state how many sign-in attempts occurred in a period, how many
  succeeded, and the breakdown of failure reasons, in under one minute and without writing a query.
- **SC-002**: With the browser's analytics fully blocked, a registration and an incident creation are
  both still recorded, and with it unblocked each action produces exactly one record.
- **SC-003**: For a single incident worked end to end, the recorded sequence distinguishes person
  authorship from agent authorship, and shows the incident opened and resolved.
- **SC-004**: Every property on every event in the canon takes at least two distinct values across a
  representative period, or is removed. No property is a constant.
- **SC-005**: A count of real usage can be produced that excludes demo, seeded and automated-check
  organizations, and it differs from the unfiltered count.
- **SC-006**: No recorded event, in the browser or on the server, contains an email address, display
  name, organization name, or any free text authored by a person. Verified by inspection of a live
  sample rather than by assertion.
- **SC-007**: With the analytics destination made unreachable, the product's own behaviour is
  unchanged: every request succeeds and no added latency is observable.
- **SC-008**: The activation definition exists in the repository, and the number it describes can be
  reproduced by hand from recorded events.
- **SC-009**: The published privacy notice remains accurate without amendment after this feature
  ships. If any change would make it inaccurate, the notice is updated in the same change.

## Out of Scope

Stated explicitly rather than omitted, because each was considered and rejected for a reason:

- **A persistent identifier on the marketing site.** Storing nothing on the visitor's device is what
  supports the current position that no consent banner is required, a position the published privacy
  notice describes and which question four of the counsel briefing pack has not yet answered.
  Returning-visitor and retention metrics on the marketing site are therefore unavailable and stay
  unavailable. They are not worth trading that position for at this population.
- **Command-line tool telemetry.** It would have caught the recent broken release, and it is still
  out of scope here: it must be genuinely opt-in and off by default, it lives in a separate public
  repository with its own release process, and it would require amending the published privacy
  notice. It belongs in its own feature.
- **Session replay, heatmaps, and automatic event capture.** Disabled deliberately at both the
  project and client level; this feature does not revisit that.
- **Moving the analytics region.** Assessed and recorded already: the material data transfer is the
  hosting environment, not analytics, so relocating analytics alone would change nothing.
- **Any statistical or regression conclusion.** The population does not support one, and this feature
  does not claim otherwise.

## Assumptions

- The existing pseudonym derivation is reusable on the server, so that a person recorded from the
  browser and from the server is one person rather than two.
- Reason classes for a failed sign-in can be derived without recording the submitted values.
- The event-sourced incident timeline already carries the facts needed for war-room events (opened,
  messages with author kind, findings, status changes), so this feature reads existing state rather
  than introducing new product state.
- Synthetic and seeded records are already distinguishable in the product's own data, following the
  existing marker used by the guided demo.
- No database migration is needed: this feature records what already happens, it does not create new
  durable product state.
- The free analytics allowance remains sufficient at this population, and exhausting it stops
  collection rather than incurring a charge.
- Documentation-site instrumentation can reuse the marketing site's client and posture directly.
