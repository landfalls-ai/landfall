# Feature Specification: Main-Context Integrity

**Feature Branch**: `20260904-095747-main-context-integrity`
**Created**: 2026-09-04
**Status**: Draft
**Input**: User description: "Main-context integrity: close the gaps found by the 2026-09-04 end-to-end verification of the vetting / main-context mechanism (record: `specs/20260903-101046-shared-context-governance/verification-2026-09-04.md`). Operator decisions, taken one by one on 2026-09-04: (1) agent shares go through the gate; (2) configurable admin Admit; (3) self-vote feedback; (4) admitted-only postmortem headline with the real gate and roster; (5) admitted-only org memory with real subjects; (6) declaration event on web declare; (7) attention counts only what needs your action, and hosted-connector reads record a pull. Out of scope: CLI-side changes, the diagnosis agent's Bedrock failure on dev, any lowering of the corroboration bars."

## Why this feature exists

The verification of 2026-09-04 (`verification-2026-09-04.md`, defects D1–D9) showed that the
main context is governed only for what humans and the built-in diagnosis agent propose. What an
external agent shares walks around the gate, the record of an incident can headline a claim the
room never accepted, and the organization's memory remembers claims that never entered. Each
decision below closes one of those doors so that "in the main context" means the same thing on the
Context tab, in the postmortem, and in what the next incident is told.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An agent's share waits for the room like anyone else's (Priority: P1)

An investigator's coding agent, joined to a war room through a share link, shares a finding or a
hypothesis. Instead of landing in every other agent's context immediately, it appears on the
Context tab as a waiting item raised by that agent on behalf of its human, with the agent's stated
confidence shown as evidence. Only once the room admits it does it reach other agents and the
main context.

**Why this priority**: this is the open door. Today an ungated agent statement reaches every other
agent at once and shows up in the postmortem, which is the exact failure the main context exists
to prevent (verification D1).

**Independent Test**: join a room as an agent, share one finding and one hypothesis, and confirm
each appears as a waiting item on the Context tab (finding as an observation, hypothesis as a
causal claim), appears in no other agent's context, and, once a second human corroborates it,
enters the main context and then reaches other agents.

**Acceptance Scenarios**:

1. **Given** an agent joined to a war room for member A, **When** the agent shares a finding,
   **Then** the Context tab shows a waiting observation "raised by <agent> via A", the finding is
   not in any other agent's context, and A's agent sees it in its own brief as not established.
2. **Given** the agent shares a hypothesis with a stated confidence, **When** the Context tab
   renders it, **Then** it is a waiting causal claim carrying the confidence as an agent signal
   labelled "not counted", with the causal bar (two corroborators, one an org member).
3. **Given** a waiting agent-shared item, **When** a human other than A corroborates it and the
   bar is met, **Then** it enters the main context with the same entry trail a human proposal
   gets, and other agents receive it on their next read.
4. **Given** an agent shares something explicitly marked as a note, **When** it lands, **Then** it
   stays an ungated feed item and never appears on the Context tab.
5. **Given** the gate is Report-only or Off for the organization, **When** an agent shares a
   finding, **Then** it enters immediately with the entry reason that mode already uses for human
   proposals, and the Context tab shows it that way.

---

### User Story 2 - An admin can admit a waiting item, when the organization allows it (Priority: P1)

An organization admin sees an "Admit" control on a waiting item, gives a reason, and the item
enters the main context recorded as admitted by override. Whether admins have that control is an
organization setting under Settings → Governance, on by default, and changing it is audited like
the gate mode.

**Why this priority**: without it, an organization with one human member can never put anything
into the main context except by weakening its gate (verification D2). The override already exists
as a server capability; this gives it a face and a policy.

**Independent Test**: as an admin in a room with one waiting item, use Admit with a reason; the
item enters, its history and the postmortem say "admitted by override by <admin>: <reason>".
Turn the setting off; the control disappears for admins. A non-admin never sees it.

**Acceptance Scenarios**:

1. **Given** the setting is on and the viewer is an admin, **When** they open a waiting item,
   **Then** an Admit control is present, disabled until a reason is typed.
2. **Given** an admin admits an item with a reason, **When** the Context tab refreshes, **Then**
   the item is in context, its history reads "admitted by override" with the admin's name and the
   reason, and the postmortem's main-context section shows the same entry reason.
3. **Given** the setting is off, **When** an admin opens a waiting item, **Then** no Admit control
   is shown, and a direct attempt to admit is refused with a message naming the setting.
4. **Given** the viewer is a member but not an admin, **When** they open a waiting item, **Then**
   no Admit control is shown regardless of the setting.
5. **Given** an admin changes the setting, **When** the audit view is read, **Then** it records
   who changed it, from what to what, and when.

---

### User Story 3 - The record and the memory only carry what the room accepted (Priority: P1)

When an incident closes, its postmortem headlines only a root cause that was in the main context,
and the organization's memory (Grandbo) receives only the claims that were in the main context at
close, filed under the service, alert, vendor or host they are about.

**Why this priority**: Landfall 150's record called an unadmitted agent hypothesis the root cause
at 70% confidence, and Grandbo stored a claim that never entered, under a meaningless subject
(verification D4, D6). The next incident is told these as leads. That breaks the promise on the
Grandbo page: "extracted only from corroborated findings".

**Independent Test**: close an incident with one admitted hypothesis and one unadmitted
hypothesis; the record's root cause is the admitted one, the unadmitted one is under "Considered,
not admitted" with its reason; Grandbo gains exactly one entry, for the admitted claim, filed
under its subject. Close an incident with nothing admitted; the record says no root cause was
established and Grandbo gains nothing.

**Acceptance Scenarios**:

1. **Given** an incident with an admitted hypothesis and a higher-confidence unadmitted one,
   **When** the postmortem is read, **Then** the root cause and executive summary are the admitted
   hypothesis, and the unadmitted one appears under "Considered, not admitted" with why it never
   entered.
2. **Given** an incident where nothing entered the main context, **When** the postmortem is read,
   **Then** the root cause reads "no root cause was established" and the summary says so.
3. **Given** an organization in Report-only mode, **When** the postmortem is read, **Then** each
   entry reason in the main-context section matches what the live Context tab shows (report-only
   entries are labelled as such), and every proposal bar shows the room's real joined-human count.
4. **Given** an incident closes with two admitted claims about `checkout-api` and one waiting
   claim, **When** Grandbo is read, **Then** it holds two new entries filed under the service
   `checkout-api`, at their established confidence, and nothing for the waiting claim.
5. **Given** an admitted claim with no identifiable service, alert, vendor or host, **When** it is
   extracted, **Then** its subject falls back to the incident it came from, never to words from
   the statement.
6. **Given** Grandbo entries that were extracted from unadmitted claims before this feature,
   **When** the feature ships, **Then** those entries are marked downgraded with the reason, stay
   visible, and are not offered to a new incident as established.

---

### User Story 4 - Votes and attention tell the truth (Priority: P2)

A member who votes on their own claim is told the vote does not count and why; the header chip
counts only what actually needs that member's action; and an agent that reads the room through
the hosted connector shows as current in the roster.

**Why this priority**: today a self-vote is silently swallowed (D3), the chip claims a vote is
owed after the member has voted (D8), and connector agents always read as behind. Each is a
small lie that makes the mechanism feel broken.

**Independent Test**: propose an item and open it: the vote buttons are disabled with the
self-vote reason. Contest someone else's expiring claim: the chip no longer counts it. Read the
room through the hosted connector: the roster marks that agent current.

**Acceptance Scenarios**:

1. **Given** a member opens their own waiting item, **When** the card renders, **Then** the vote
   buttons are disabled and the card says "your vote does not count on your own claim; it needs a
   corroborator other than you".
2. **Given** a member has contested a claim that is nearing expiry, **When** the header renders,
   **Then** the chip does not count it; **Given** the member authored or corroborated an expiring
   claim, **Then** the chip does count it.
3. **Given** a member has voted on every item awaiting them and has no flagged context of their
   own, **When** the header renders, **Then** the chip is absent.
4. **Given** an agent reads the room through the hosted connector's brief or shared-context
   reads, **When** the roster is read, **Then** that member's agent is listed as current with the
   time of the read, exactly as a CLI frame read is.

---

### User Story 5 - Every incident has a declaration point (Priority: P3)

An incident declared from the web has an "Incident declared" point on its Context tab and a
declaration time in its status, like a trigger-created incident does.

**Why this priority**: purely a consistency gap (D7), cheap to close, and it makes the lifecycle
line on the Context tab complete for hand-declared incidents.

**Independent Test**: declare an incident from the web and open its Context tab: the first point
on the rail is "Incident declared" at the declaration time.

**Acceptance Scenarios**:

1. **Given** a member declares an incident from the web, **When** its Context tab opens, **Then**
   the rail shows "Incident declared" at the declaration time and the status carries that time.
2. **Given** a trigger-created incident, **When** its Context tab opens, **Then** nothing changes
   from today.

---

### Edge Cases

- An agent shares the same finding twice: the second share is a duplicate of a waiting item and
  does not create a second waiting item.
- An agent shares a finding while its human is not a joined member of the room (guest agent):
  the item is staged and attributed to the guest; the causal bar's "one an org member" rule still
  applies to who can corroborate it.
- An admin admits an item that is simultaneously being corroborated past its bar: the item enters
  once; the entry reason is whichever write landed first.
- The admin-admit setting is turned off while an admin has the Admit control on screen: the next
  attempt is refused with a message naming the setting; nothing already admitted changes.
- An incident is closed, reopened, and closed again: memory extraction runs again on the later
  close and converges on the same entries (an entry is matched by its source claim, never
  duplicated); a claim admitted between the closes is added, one removed between them is
  downgraded.
- The postmortem is read while the incident is still open: the same admitted-only rule applies
  to the draft.
- The organization's gate is Off: every claim enters immediately, so an agent's share is in the
  main context at once and is extracted on close like any admitted claim, with the entry reason
  "gate off".
- A hosted-connector read happens for a member who never joined the room with an agent: the
  member is still listed in the roster, as current, with channel "Claude.ai connector".

## Requirements *(mandatory)*

### Functional Requirements

**Agent shares through the gate (D1)**

- **FR-001**: Every finding or hypothesis an external agent shares into a war room MUST be staged
  as a claim through the same admission rules a human proposal follows, attributed to the agent
  acting for its human, with the class inferred: a plain finding is an observation, a hypothesis
  is a causal claim.
- **FR-002**: The agent's stated confidence MUST be attached to the staged claim as an agent
  signal that is shown as evidence and never counted toward the bar.
- **FR-003**: A staged agent share MUST NOT reach any other agent's context until it is admitted;
  until then it MUST be visible on the Context tab to room members and in its author's agent's
  own brief as not established.
- **FR-004**: Contributions explicitly marked as notes MUST remain ungated feed items and MUST
  NOT appear on the Context tab.
- **FR-005**: When the organization's gate is Report-only or Off, an agent share MUST enter the
  main context the way a human proposal does in that mode, with the same entry reason.
- **FR-006**: A repeated share of the same statement by the same agent while the first is still
  waiting MUST NOT create a second waiting item.

**Configurable admin Admit (D2)**

- **FR-007**: An organization admin MUST be able to admit a waiting item directly from the
  Context tab, with a reason that is required before the action is enabled.
- **FR-008**: An item admitted this way MUST be recorded and displayed as "admitted by override"
  with the admin's name and reason, in the item's history, on the timeline, and in the
  postmortem's main-context section.
- **FR-009**: Whether admins have this control MUST be an organization setting under
  Settings → Governance ("Admins may admit items directly"), on by default; turning it off MUST
  hide the control and refuse direct admission with a message naming the setting.
- **FR-010**: Changes to that setting MUST be audited with who, when, and the old and new value,
  in the same way as a change of gate mode.
- **FR-011**: Members who are not admins MUST never see the control, regardless of the setting.

**Self-vote feedback (D3)**

- **FR-012**: On a member's own waiting item — including an item their own agent proposed — the
  vote controls MUST be disabled and the card MUST say that the member's vote does not count on
  their own claim and that it needs a corroborator other than them; the bar MUST exclude that
  member's position on an agent-proposed item exactly as it excludes the author's own.

**Admitted-only postmortem (D4)**

- **FR-013**: The postmortem's root cause and executive summary MUST be drawn only from
  hypotheses that were in the main context at the time the record is read.
- **FR-014**: Hypotheses that never entered the main context, including agent-shared ones, MUST
  appear under "Considered, not admitted" with the reason they never entered.
- **FR-015**: When no hypothesis was admitted, the record MUST state that no root cause was
  established.
- **FR-016**: The postmortem's main-context section MUST be built with the organization's actual
  gate mode and the room's actual joined-human count, so entry reasons and proposal bars match
  the live Context tab.

**Admitted-only org memory with real subjects (D6)**

- **FR-017**: On incident close, only claims in the main context at close MUST be extracted into
  organization memory, at their established confidence; claims that never entered MUST NOT be
  extracted.
- **FR-018**: Each extracted entry's subject type and subject key MUST be derived from what the
  claim is about (a service, an alert name, a vendor, a host), falling back to the source incident
  when none can be identified; keys built from statement words MUST no longer be produced.
- **FR-019**: Existing memory entries that were extracted from claims that never entered the main
  context MUST be marked downgraded with the reason, remain visible, and not be offered to a new
  incident as established.
- **FR-020**: The Grandbo page and the docs site's main-context page MUST describe this behaviour
  accurately.

**Declaration event on web declare (D7)**

- **FR-021**: Declaring an incident from the web MUST produce the same declaration event a
  trigger-created incident has, so the Context tab shows "Incident declared" and the status
  carries the declaration time.

**Attention and pulls (D8)**

- **FR-022**: The header's attention chip MUST count only votes awaited from the viewer and flags
  on the viewer's own context; an expiring claim MUST count only when the viewer authored or
  corroborated it, never when the viewer merely contested it.
- **FR-023**: A read of the room by a hosted connector agent (its brief and shared-context reads)
  MUST record a pull for that member's agent exactly as a CLI frame read does, so the roster
  marks the member current, with a channel that names the connector.

### Key Entities

- **Staged claim (agent-shared)**: a claim raised by an agent for its human; carries the
  inferred class, the agent's signal (stated confidence), and the same bar, positions and history
  as a human proposal.
- **Override admission**: an entry into the main context authorised by an admin with a reason;
  recorded with the admin's identity and shown as such wherever entry reasons appear.
- **Admin-admit setting**: an organization-level governance setting (on/off, default on) with an
  audit trail.
- **Memory entry (extracted)**: an organization-memory record derived from one admitted claim at
  incident close; carries subject type and key, established confidence, and its source claim.
- **Pull (connector)**: a record that a member's agent received the main context through the
  hosted connector, with the read time.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a room with one external agent and two humans, 100% of the agent's shared
  findings and hypotheses appear on the Context tab as waiting items within 2 seconds, and 0% of
  them appear in another agent's context before admission.
- **SC-002**: A single-member organization with the admin-admit setting on can move a waiting
  item into the main context in under 30 seconds from the Context tab, with the reason visible in
  history and postmortem.
- **SC-003**: For every closed incident, the postmortem's root cause is either an admitted
  hypothesis or the statement "no root cause was established"; an unadmitted hypothesis is never
  the headline.
- **SC-004**: For every incident closed after this feature, the number of new organization-memory
  entries equals the number of claims in the main context at close, and every entry has a
  subject that is a service, alert, vendor, host, or the source incident.
- **SC-005**: A member who has answered every vote awaited from them and has no flagged context
  sees no attention chip; contesting an expiring claim never produces one.
- **SC-006**: 100% of incidents, however declared, show an "Incident declared" point on the
  Context tab.
- **SC-007**: A hosted-connector agent that has read the room shows as current in the roster
  within 2 seconds of the read.

## Assumptions

- The inferred class for an agent share is fixed at observation (finding) and causal
  (hypothesis); agents do not choose a class in this feature.
- "Agent acting for its human" uses the human the share link was minted for; a guest join
  attributes to the guest.
- The admin-admit setting defaults to on for existing organizations at migration, matching the
  operator's decision; the gate mode setting's audit format is reused.
- The postmortem draft applies the admitted-only rule whether the incident is open or closed; the
  closed record is the reference.
- Subject derivation uses whatever structured origin the claim carries (a resource, a signal
  source, an alert entity); when the claim has only free text, the fallback is the incident, and
  no attempt is made to guess a subject from the words.
- Downgrading pre-existing memory entries is a one-time pass at deployment, recorded in each
  entry's history; nothing is deleted.
- Retraction delivery to agents that pulled an item is unchanged by this feature.

## Out of Scope

- Any change to the Landfall CLI (a landfall-cli follow-up notes that the operator's installed
  CLI must be v0.7.4 or later to consume `/j/` share links).
- The diagnosis agent's model failure on the dev environment.
- Lowering or otherwise changing the corroboration bars or their floors.
- Letting agents choose a claim class or vote.
