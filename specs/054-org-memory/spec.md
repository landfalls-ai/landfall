# Feature Specification: Org Memory (Per-Organization Institutional Memory)

**Feature Branch**: `054-org-memory`
**Created**: 2026-08-07
**Status**: Draft
**Input**: User description: "Org Memory ('second brain' per organization) — a persistent, tenant-scoped institutional memory that closes the loop between incidents so agents and humans stop starting cold every time," informed by researching `github.com/eugeniughelbur/obsidian-second-brain` and adapted to Landfall's event-sourced, multi-tenant, human-in-the-loop architecture.

## Why now

Every incident Landfall has ever handled ends the same way: the timeline closes, the postmortem (feature 008) gets written, and then the knowledge in it goes dormant. The next time something in the same family breaks — the same flaky dependency, the same misconfigured alert threshold, the same vendor outage pattern — the diagnosis agent starts from zero, the chat-reactive agent (feature 026) has no memory of the room ever discussing it before, and a human has to *remember* to go dig up the old postmortem, if they remember it happened at all.

This is not a missing nice-to-have; it is the platform failing to use its own output. Landfall already produces high-quality, event-sourced, human-vetted incident knowledge (postmortems, corroborated root causes, remediation history) — it just throws it away the moment the incident closes. This feature keeps it, in a form agents and humans can actually retrieve later, scoped to the organization that produced it.

## The problem this feature actually solves

Three things are missing today, none of them safe to bolt on carelessly:

1. **Nothing persists across incidents.** Every incident is an island. There is no place where "this org's checkout service has flaked under load three times this quarter" lives as a queryable fact instead of three separate postmortems nobody has cross-referenced.
2. **Whatever eventually stores this has to inherit the platform's existing truth-telling discipline, not relax it.** Landfall already distinguishes a corroborated fact from a single agent's guess (feature 034) and already quarantines contested or wrong context so it cannot mislead a future decision (feature 029). A memory feature that ingests raw incident chatter without those same guards would manufacture confident-sounding "known facts" out of exactly the content the platform has already decided not to trust — and unlike a single incident's chat, a wrong "known fact" here would go on to mislead *every future incident* that reads it.
3. **Retrieval has to be additive, not another thing every consumer has to remember to check.** The diagnosis agent, the chat-reactive agent, and the manager brief / mobile MCP surface (features 030/042) all already have defined, tested behavior with memory absent. This has to make them better when memory exists and be invisible when it doesn't — never a new failure mode for an org's first incident.

The load-bearing decision is that **this is a projection of already-produced, already-classified incident knowledge, not a new place for agents to freely write conclusions.** Only facts the platform has already corroborated get remembered as fact; everything else is either labeled as unconfirmed or not admitted at all.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An org's memory is built from its own closed incidents (Priority: P1)

As the platform, when an incident is closed and its postmortem is finalized, I extract the corroborated facts from it and record or update the organization's memory of the relevant subject (a service, a dependency, a recurring failure pattern), so that what was learned outlives the incident.

**Why this priority**: Nothing else in this feature is possible until an organization has memory to read. This is the foundation every other story depends on, and it is also where the trust boundary lives — get the admission rule wrong here and every downstream consumer inherits the mistake.

**Independent Test**: Close an incident whose postmortem contains a mix of corroborated findings, unconfirmed theories, and previously-quarantined chat content. Verify the organization's memory gains entries only for the corroborated findings, that the unconfirmed theories are recorded (if at all) visibly labeled as unconfirmed, and that quarantined content never appears in memory in any form. Verify none of this is visible to, or affects, a different organization.

**Acceptance Scenarios**:

1. **Given** an incident closes with a postmortem containing a corroborated root cause, **When** the memory extraction runs, **Then** the organization's memory contains an entry reflecting that root cause, attributed back to the source incident.
2. **Given** the same postmortem also contains a theory that was never corroborated, **When** extraction runs, **Then** that content either does not appear in memory, or appears clearly marked as unconfirmed — never presented as established fact.
3. **Given** content that was quarantined during the incident (flagged and voted wrong), **When** extraction runs, **Then** that content is never admitted into memory under any label.
4. **Given** two different organizations each close an incident, **When** memory is inspected, **Then** each organization's memory reflects only its own incidents.
5. **Given** a memory entry already exists for a subject and a new incident adds corroborated information about the same subject, **When** extraction runs, **Then** the entry is updated in place (not duplicated) and its prior content remains recoverable, not silently lost.

---

### User Story 2 - Investigating agent can fetch organizational history without ever depending on it (Priority: P1)

As an incident responder, I want the investigating agent to be able to look up whether this organization has relevant history on record while it works an incident, so it doesn't have to be told twice — but the second brain is fundamentally a bookkeeping record, not a real-time system the investigation depends on, so its absence, staleness, or unavailability must never slow down, block, or degrade an active investigation.

**Why this priority**: This is the primary payoff of the whole feature — it's the difference a responder actually feels. It is prioritized alongside Story 1 because a memory nobody reads delivers no value, but it strictly depends on Story 1 existing first. It is deliberately scoped as an on-demand lookup the agent can make, not a mandatory step the investigation waits on — the second brain is a reference the agent consults, not infrastructure the investigation is built on top of.

**Independent Test**: Open a new incident in an organization whose memory already contains a relevant prior entry. Verify the investigating agent's output references the prior occurrence with a visible pointer back to the source incident. Separately, simulate organizational memory being unavailable, erroring, or slow, and verify the investigation proceeds exactly as it does today, with no error, stall, or visible gap attributable to this feature. Separately again, verify a newly created organization with no history investigates exactly as it does today.

**Acceptance Scenarios**:

1. **Given** an organization's memory contains an entry relevant to a newly opened incident, **When** the investigating agent looks it up during its work, **Then** its reasoning may incorporate that prior knowledge, with a citation back to the incident it came from.
2. **Given** an organization has no memory yet (its first incident, or nothing relevant on record), **When** an incident opens, **Then** the agent proceeds exactly as it does today — no error, no delay, no visible gap.
3. **Given** organizational memory is unavailable, erroring, or responds too slowly to be useful, **When** the investigating agent attempts to consult it, **Then** the investigation continues unaffected — the lookup is best-effort and never a blocking dependency.
4. **Given** organization A has relevant memory and organization B does not, **When** organization B opens a similar incident, **Then** organization B's agent never sees organization A's memory.

---

### User Story 3 - A human can ask the room whether this has happened before (Priority: P2)

As a war-room participant, I want to ask "has this happened before?" in chat and get an answer grounded in this organization's own history, with a citation, so I don't have to remember or go searching for an old postmortem myself.

**Why this priority**: High value, but it is a second way of reading the same memory Story 2 already established — it extends reach to humans rather than introducing a new capability.

**Independent Test**: In a room with relevant organizational history, ask the existing room agent a "have we seen this before" style question and verify a grounded, cited answer. Ask the same style of question when nothing relevant is on record and verify an honest "nothing on record" response rather than an invented one.

**Acceptance Scenarios**:

1. **Given** relevant memory exists, **When** a participant asks whether this has happened before, **Then** the agent answers with reference to the specific prior incident(s), not a vague generality.
2. **Given** no relevant memory exists, **When** the same kind of question is asked, **Then** the agent says so plainly rather than fabricating a plausible-sounding answer.

---

### User Story 4 - An organization's history travels with its incident brief (Priority: P2)

As a manager or an external agent reading an incident through the hosted brief/connector surface, I want relevant organizational history included alongside the current incident's facts, so the brief reflects whether this is a first-time or a recurring problem.

**Why this priority**: Extends the same underlying capability to an existing external-facing surface; valuable but strictly additive to Stories 1–2, and lower urgency than giving the humans actually running the incident (Story 3) access first.

**Independent Test**: Request a brief for an incident in an organization with relevant history and verify the history appears, attributed and read-only. Request the same for an organization with none and verify the brief is unchanged from today's behavior.

**Acceptance Scenarios**:

1. **Given** relevant memory exists for the incident's organization, **When** the brief is generated, **Then** it includes that history as a distinctly labeled, attributed section.
2. **Given** no relevant memory exists, **When** the brief is generated, **Then** it is identical to what would be produced without this feature.
3. **Given** any caller of this surface, **When** they attempt to use it to modify memory rather than read it, **Then** the request is refused — this surface is read-only.

---

### User Story 5 - Conflicting history is flagged, not silently overwritten (Priority: P3)

As the platform, when a newly corroborated fact contradicts something already recorded in an organization's memory, I flag the conflict for a human to resolve rather than picking a winner myself, so memory never quietly drifts to a wrong answer.

**Why this priority**: Important for long-term trustworthiness but only becomes observable once an organization has enough history to actually produce contradictions — a real but later-order concern.

**Independent Test**: Close an incident whose corroborated findings contradict an existing memory entry. Verify the conflict is surfaced for human attention and that the memory entry is not silently replaced — both the old and new content remain inspectable until a human resolves it.

**Acceptance Scenarios**:

1. **Given** an existing memory entry states one thing and a newly closed incident corroborates something incompatible, **When** extraction runs, **Then** the conflict is flagged rather than resolved automatically.
2. **Given** a flagged conflict, **When** it has not yet been resolved by a human, **Then** any consumer reading that entry can tell it is disputed rather than being handed one version as settled fact.

---

### User Story 6 - An admin can see and correct what the organization's memory contains (Priority: P3)

As an organization admin, I want to view what has been remembered about my organization and correct or remove an entry that is wrong or no longer wanted, so the organization is never stuck with a stale or mistaken "fact" it can't fix.

**Why this priority**: A necessary safety valve and trust-builder, but by definition only needed once memory exists and has had time to accumulate something worth correcting.

**Independent Test**: As an org admin, view the organization's memory, edit an entry, and delete another. Verify both actions are visible only to that organization's admins, take effect immediately for future retrieval, and are themselves recorded as an accountable action rather than an invisible edit.

**Acceptance Scenarios**:

1. **Given** an org admin, **When** they open the memory view, **Then** they see every current entry for their own organization and nothing from any other organization.
2. **Given** an org admin corrects or deletes an entry, **When** the action completes, **Then** subsequent retrieval by agents and humans reflects the change, and the action itself is attributable to who made it and when.
3. **Given** a non-admin member of the organization, **When** they attempt the same action, **Then** they are refused.
4. **Given** an entry has been marked downgraded because a claim it rested on was later quarantined, **When** an admin views the memory list, **Then** that entry is visible with its downgraded status and full prior content — not hidden, not deleted.

---

### User Story 7 - A team member's own connected coding agent can read organizational history and metrics (Priority: P2)

As a team member (or admin) whose own coding agent is already joined to a live incident through the platform's existing local-agent connection, I want that same agent to be able to look up organizational history and a summary of what the organization's memory contains, so I don't have to leave my own tool to get context Landfall already has.

**Why this priority**: This is the other half of "bring your own agent" — a capability the platform already sells as a core value proposition. A team member working through their own tool should have no less access to organizational memory than a manager reading the hosted brief (Story 4).

**Independent Test**: With a team member's local-agent connection already joined to an incident, invoke the history lookup and confirm results are scoped strictly to that member's own organization and cited back to source incidents, exactly like Story 3. Separately, invoke the organization-wide summary and confirm it reflects only that organization's memory. Separately again, attempt to use either capability to create, correct, or delete an entry and confirm it is refused.

**Acceptance Scenarios**:

1. **Given** a team member's coding agent is connected to a live incident, **When** it looks up organizational history, **Then** it receives the same cited, scoped results a human in that room would get from Story 3.
2. **Given** the same connection, **When** it requests an organization-wide summary of memory (e.g., how much is on record, across what subjects), **Then** it receives an accurate, tenant-scoped summary reflecting only that organization — never another organization's.
3. **Given** a team member's connection, **When** it attempts to create, correct, or delete a memory entry through this surface, **Then** the request is refused — this surface is read-only, identically for a regular member and an admin; correcting or deleting stays exclusive to the dedicated admin surface (Story 6).
4. **Given** two different organizations each with their own team members connected, **When** either looks up history or a summary, **Then** neither ever sees the other's organization's memory.

---

### User Story 8 - Org Memory is represented on the marketing site in the existing brand voice (Priority: P3)

As a prospective customer reading the marketing site, I want to understand that Landfall remembers an organization's incident history across time, explained in the same voice and visual language as every other capability described there, so the feature reads as part of one coherent product rather than a bolted-on afterthought.

**Why this priority**: Pure external communication, not product behavior — valuable for adoption, but has no bearing on whether the underlying feature works and blocks nothing else in this spec.

**Independent Test**: View the new section and confirm it introduces no visual element (color, typography, component shape) that doesn't already exist elsewhere on the site, and that a reader cannot distinguish its tone from the site's other feature sections — both checks are performable by a reviewer independent of whether the backend feature has shipped yet.

**Acceptance Scenarios**:

1. **Given** the marketing site's existing design system, **When** the new section is added, **Then** it uses only existing colors, typography, and layout components — nothing new is introduced.
2. **Given** the site's established copywriting voice, **When** the new section's copy is reviewed, **Then** it is not distinguishable in tone, sentence rhythm, or level of concreteness from the site's existing feature sections.
3. **Given** the site's existing pattern for introducing a substantial capability (a short scene-setting headline followed by a plain-language mechanism explanation), **When** the new section is authored, **Then** it follows that same structural pattern rather than inventing a new one.

### Edge Cases

- What happens when an incident closes with *no* corroborated findings at all (everything stayed a working theory or was quarantined)? Memory gains nothing from that incident — this must not be treated as an error.
- What happens when two incidents closing at nearly the same time both touch the same memory entry? Updates must not race each other into a lost or corrupted entry.
- What happens when an organization is deleted or offboarded? Its memory must not become retrievable by any other organization, now or later.
- What happens when a memory entry references a source incident that a human later re-opens or otherwise changes the classification of a fact within (e.g., a finding is later quarantined after memory already recorded it)? The entry is marked downgraded/superseded, never deleted or silently rewritten — the record that a wrong conclusion was reached and later corrected is itself part of the organization's history and must remain visible, not erased.
- What happens when an org has so much history that "relevant" memory for a new incident isn't obvious? Retrieval must surface what's actually relevant to the incident at hand, not everything the organization has ever recorded.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST derive organizational memory entries only from incidents that have reached a closed/resolved state — never from an incident still in progress. There is no separate "postmortem finalized" precondition: an incident's closure is itself the trigger, since requiring a separately-completed postmortem step as well would silently exclude any incident nobody happened to draft one for.
- **FR-002**: The system MUST admit a fact into memory as established only if it carries the platform's existing "corroborated" classification; a fact that is merely a working theory MUST either be omitted or stored with a visible, unambiguous "unconfirmed" label that can never be silently upgraded to established later.
- **FR-003**: The system MUST NOT admit into memory, under any label, content that was quarantined by the platform's existing wrong-context handling.
- **FR-004**: Every memory entry MUST be attributed to the specific source incident(s) it was derived from, so any consumer can trace a remembered fact back to its origin.
- **FR-005**: Organizational memory MUST be strictly isolated per organization — no retrieval, listing, or query performed on behalf of one organization may return or reveal another organization's memory, under any circumstance, including administrative and automated (non-human) access paths.
- **FR-006**: When new information updates an existing memory entry, the system MUST preserve the entry's prior content in a recoverable form rather than discarding it on overwrite.
- **FR-007**: The investigating (diagnosis) agent MUST be able to query relevant organizational memory, when it exists, during its work on a newly opened incident, and MUST cite the source incident(s) when it incorporates that memory into its reasoning. This is a lookup the agent may make, not a mandatory step the investigation is built on top of — the second brain is a bookkeeping record the agent consults, never infrastructure the investigation depends on.
- **FR-008**: The investigating agent's behavior MUST be unchanged from its current (pre-feature) behavior — no error, no visible delay, no degraded output attributable to this feature — whenever organizational memory is absent (a new organization, or nothing relevant on record), unavailable, or fails or responds too slowly to be useful. A failed or slow memory lookup MUST be treated as "nothing on record," never as an investigation-blocking error.
- **FR-009**: A human participant MUST be able to ask, in the existing room conversation, whether the organization has encountered a given situation before, and receive either a cited, grounded answer or an explicit "nothing on record" — never a fabricated answer.
- **FR-010**: The existing hosted incident-brief / connector surface MUST be able to include relevant organizational memory as a distinctly labeled, attributed, read-only addition; it MUST NOT expose any way to write to or modify memory through that surface.
- **FR-011**: When newly corroborated information conflicts with an existing memory entry, the system MUST flag the conflict for human resolution rather than automatically overwriting or reconciling it, and MUST make the disputed status visible to anyone retrieving that entry until a human resolves it.
- **FR-012**: An organization admin MUST be able to view the complete current contents of their own organization's memory, and to correct or delete any entry.
- **FR-013**: A non-admin member of an organization MUST NOT be able to correct or delete a memory entry.
- **FR-014**: Every correction or deletion of a memory entry MUST be recorded as an attributable, auditable action (who, what, when) rather than an invisible mutation.
- **FR-015**: If a fact's underlying classification is later downgraded or quarantined after it was already admitted into memory (e.g., a postmortem finding is revisited and found wrong), the system MUST NOT delete the memory entry and MUST NOT continue presenting it as current, established fact. Instead it MUST mark the entry downgraded/superseded while retaining its full prior content and history — the record that the organization once believed something and was later corrected is itself worth keeping, not a defect to clean up.
- **FR-016**: A team member's (or admin's) own coding agent, connected through the platform's existing local-agent join mechanism, MUST be able to read organizational history relevant to the incident it is currently joined to, using the same admission rules and citation requirement as every other consumer (FR-002, FR-004).
- **FR-017**: The same connection MUST be able to retrieve an organization-wide summary of what memory contains (e.g., how many entries exist, across which subjects, how recently updated), scoped strictly to that member's own organization.
- **FR-018**: Read access to organizational memory and its summary through a team member's local-agent connection MUST require no privilege beyond the existing incident-join grant, and MUST NOT provide any way to create, correct, or delete a memory entry through that surface, for a regular member or an admin alike — correction and deletion remain exclusive to the dedicated admin surface (FR-012).
- **FR-019**: The marketing site MUST include a section describing organizational memory that introduces no new visual element (color, typography, layout component) beyond what the site already uses elsewhere.
- **FR-020**: That section's copy MUST match the site's established voice and structural pattern for introducing a capability, rather than a generic or clinical description.

### Key Entities *(include if feature involves data)*

- **Memory Entry**: A unit of organizational knowledge about one subject (e.g., a service, a dependency, a recurring failure signature, a vendor, a runbook). Carries its current content, a confidence label (established vs. unconfirmed), the source incident(s) it was derived from, its revision history, and — when applicable — an unresolved-conflict marker.
- **Subject**: The thing a memory entry is about. Distinct from an incident — one incident can produce or update entries for several subjects, and one subject accumulates knowledge across many incidents over time.
- **Extraction Event**: The record of an incident's closure producing (or attempting to produce) memory changes — which entries were created, updated, flagged as conflicting, or produced nothing.
- **Correction/Deletion Record**: The audit trail of an admin's manual change to a memory entry, distinct from an automated extraction.
- **Organization Memory Summary**: A computed, not stored, roll-up of an organization's current memory (counts by subject/status, recent activity) — the Story 7 org-wide view, analogous to how the platform already computes org-wide incident metrics from event-sourced data rather than storing a separate summary record.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For an organization with at least one prior relevant closed incident, a newly opened similar incident's investigation surfaces that prior history without adding any perceptible delay to when investigation begins or proceeds; when memory is unavailable or slow, investigation time is identical to today's, with zero incidents of the lookup itself causing a stall.
- **SC-002**: 100% of memory entries an organization can retrieve are traceable to at least one specific closed incident from that same organization; zero entries can be traced to a different organization's incident.
- **SC-003**: 0% of quarantined incident content is ever discoverable, in any form or label, through organizational memory.
- **SC-004**: When a responder asks the room whether a situation has occurred before, and it has, a correct, cited answer is returned; when it has not, the response is an honest "nothing on record" rather than an invented answer, in 100% of tested cases.
- **SC-005**: An organization's first ten incidents (before any memory could plausibly exist) show no behavioral difference — no new errors, no new failure states — compared to the platform's behavior before this feature existed.
- **SC-006**: 100% of manual corrections or deletions to memory entries are attributable to a specific admin and timestamp when audited.
- **SC-007**: A conflict between new and existing memory is never resolved automatically; 100% of detected conflicts remain visibly disputed until a human acts on them.
- **SC-008**: A team member's local-agent connection can retrieve organizational history and a summary read-only, scoped strictly to their own organization, with zero cross-tenant leakage under the same adversarial testing already applied to every other tenant-isolated surface in the platform.
- **SC-009**: A design/content review of the new marketing-site section finds zero new colors, fonts, or component types introduced, and cannot distinguish its copy's tone from the site's existing feature sections.

## Out of scope

- Ingesting anything other than closed, finalized incidents — live/in-progress chat, voice sessions, or agent scratch-work are not memory sources in this feature (a possible later extension, not this one).
- A cross-organization or platform-wide knowledge base of any kind — every scenario, requirement, and success criterion above is strictly single-organization.
- Automatic resolution of conflicting memory (Story 5 flags; a human always decides).
- A general-purpose free-text knowledge-base editor for admins beyond correcting/deleting entries this feature itself produces.
- Any change to how incidents are diagnosed, postmortems are written, or facts are corroborated/quarantined today — this feature reads the output of those existing processes and does not alter them.
- Purging an organization's memory rows when the organization itself is deleted/offboarded — a known, accepted gap, the same one features 041 and 051 already recorded for tenant secrets and object keys respectively. Tenant isolation (FR-005) already prevents any other organization from ever reading it; no active sweep removes it in this increment.

## Assumptions

- The platform's existing distinction between a corroborated fact and an unconfirmed theory, and its existing quarantine of contested/wrong context, are trustworthy enough to serve as the sole admission gate for memory — this feature does not introduce a second, independent trust judgment.
- Organizations generate enough closed incidents over time for cross-incident memory to become valuable; a brand-new organization with zero history is an expected, well-handled steady state, not an edge case to special-case away.
- "Relevant" memory for a given new incident can be determined well enough automatically to be useful without a human curating it by hand for every incident.
- Existing admin-permission and per-organization access boundaries are the correct model to reuse for who may view, correct, or delete memory — no new permission tier is being introduced.
- A memory entry's "subject" (service, dependency, recurring pattern, vendor, runbook) is identifiable from postmortem content without requiring a human to manually name or tag it at incident-close time.
- Which process actually performs the write into memory — the incident's own investigating agent as a closing step, the existing postmortem/scribe process, or a dedicated extraction step — is deliberately left open here as an implementation choice for the planning phase to research and decide, not a business rule this spec dictates. What this spec does fix is the *timing and gate* (FR-001–FR-003): only from closed, finalized, corroborated incident content, never from a live/in-progress one.
- Story 7's "team member's own coding agent" refers to whatever mechanism the platform already uses to let a member connect their own local coding agent to a live incident — this spec does not assume that mechanism lives in the same codebase as the rest of the platform, only that it exists and already has an established permission/scoping model to extend.
- "The marketing site" (Story 8) means the platform's feature-rich public site, wherever it actually lives — this spec does not assume a specific one of the platform's public-facing surfaces is the right target if more than one exists; that was confirmed during planning to be the site that already describes other capabilities this way, not a bare placeholder page with no comparable content to match.
