# Feature Specification: War-Room Context Frame

**Feature Branch**: `116-war-room-context-frame`
**Created**: 2026-08-15
**Status**: Draft
**Input**: User description: "Fix real-time context sharing for edge investigators in the war room, scoped to Phases 0 and 1 of `docs/architecture/context-sharing-architecture.md`. The incident timeline conflates durable knowledge with high-frequency presence noise (a real 3-edge-agent incident produced 2,034 timeline events, 2,006 of them heartbeats); `join_war_room`/`get_brief` return a bare event-type count instead of a usable brief; `search_context` returns a hit count with no hits; delivery of what other investigators found is unranked (a directed human chat message was hidden behind '+4 earlier update(s) not shown' while widget-build plumbing was spelled out); newly joined edge-agent presence does not appear live. Fix: presence becomes ephemeral state instead of a durable timeline event type; a `ContextFrame` projection folds the timeline + presence into one brief with a version/freshness stamp; delivery is ranked (P0 addressed-to-you / P1 new findings from others / P2 counted-only plumbing) instead of newest-5; new read surface serves the rendered frame and real search hits. The new storage access must sit behind a narrow internal port with exactly one implementation in this feature, so a later, separately-scoped feature can formalize that seam into a swappable driver contract without rewriting this one."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A joining investigator gets a usable brief in one call (Priority: P1)

An engineer's coding agent joins a war room (via a share link or an authenticated session) and needs to understand the incident well enough to start investigating: what's happening, how severe it is, what's already established, what's still open, and who else is in the room. Today it gets a bare count of event types and has to separately pull the raw timeline to learn anything.

**Why this priority**: This is the very first thing every edge investigation does, every time. A blank or useless brief means the agent wastes a turn (and tokens) just to reach the starting line every prior spec's live-investigation loop assumed it already had.

**Independent Test**: Join a war room on an incident with a real alert and a mix of findings/claims/remediation state; the join/brief response alone (no follow-up read of the raw timeline) must let a reader state the incident's title, severity, and current status, and name at least one established fact and one open question, when either exists.

**Acceptance Scenarios**:

1. **Given** an incident opened from a real alert with a title and severity, **When** an investigator joins the war room, **Then** the response includes that title and severity without a further read.
2. **Given** an incident with at least one admitted finding and one open remediation proposal, **When** an investigator requests the brief, **Then** the response distinguishes what is established from what is still open.
3. **Given** an incident with zero findings yet, **When** an investigator requests the brief, **Then** the response says so plainly rather than returning an empty or misleading section.
4. **Given** an investigator wants to recall something specific from earlier in the incident, **When** they search for a term, **Then** they receive the matching items themselves (not merely a count), each traceable back to where it came from.

---

### User Story 2 - A directed question never gets buried under routine plumbing (Priority: P1)

While an edge investigator is heads-down, a human in the room or another investigator publishes something that should reach them: a question aimed at them, a finding that changes their current line of work, or a ruling that something they relied on was wrong. Today, what reaches them is whatever is most recent, and high-frequency routine activity (build-in-progress notices, automated query plumbing, the investigator's own prior activity) can push the one thing that mattered out of view entirely.

**Why this priority**: A channel that can silently drop the one message actually meant for its recipient is worse than no channel — it creates false confidence that "nothing new happened."

**Independent Test**: Simulate a burst of routine room activity immediately followed by one message directly addressed to a specific investigator, then have that investigator pull for updates; the addressed message must be present in full, never summarized to a count, regardless of how much routine activity surrounds it.

**Acceptance Scenarios**:

1. **Given** a burst of automated/plumbing activity and one human message directly addressed to an investigator arriving around the same time, **When** that investigator checks for updates, **Then** the addressed message is shown in full and never folded into an "N more not shown" count.
2. **Given** another investigator has published a new finding since this investigator last checked, **When** this investigator checks for updates, **Then** that finding is surfaced, distinguishable from this investigator's own prior activity and from routine plumbing.
3. **Given** an investigator's own activity (their own routine status updates) has occurred since they last checked, **When** they check for updates, **Then** their own routine activity is not repeated back to them as if it were news from someone else.
4. **Given** nothing of substance has happened since an investigator last checked, **When** they check for updates, **Then** the response says so concisely rather than listing only routine noise.

---

### User Story 3 - Who's here shows up live (Priority: P2)

A human already in the war room wants to see, without reloading anything, who else — human or agent — is actively investigating right now, and roughly what they're doing.

**Why this priority**: Presence is what makes the room feel shared in real time; a stale "0 active" undermines trust in everything else the room reports as live, even though it doesn't block an individual investigation the way Story 1/2 gaps do.

**Independent Test**: Join a war room as a new investigator while a human observer is already watching the room; the observer must see the new investigator listed as active without taking any action (no reload, no re-navigation).

**Acceptance Scenarios**:

1. **Given** a human is already viewing an incident's war room, **When** a new investigator joins and begins working, **Then** that investigator appears in the room's active-participant view without the human needing to reload.
2. **Given** an investigator stops sending activity (their session ends or goes idle) for longer than the room's presence window, **When** the human views the room, **Then** that investigator is no longer shown as active.
3. **Given** an investigator's identity and role were established when they joined, **When** their presence later expires and is later renewed, **Then** their displayed identity/role is unchanged (presence expiring does not erase who they are).

### Edge Cases

- What happens when an investigator asks for the brief on an incident that has no alert-derived title or severity at all (a manually declared incident)? The brief must degrade to whatever is genuinely known rather than fabricating a title or severity.
- What happens when two investigators' addressed messages arrive in the same short window? Both must be delivered in full; ranking must never cause one addressed message to silently displace another.
- What happens when an investigator has been away long enough that a very large number of events have accumulated? The brief and delta responses must stay bounded in size while still guaranteeing every addressed-to-you item and every still-relevant established fact is represented, with a way to fetch the full detail on request.
- What happens when the room's vetting state changes (something an investigator relied on is later ruled wrong) after their last check? That must be treated as addressed-to-them, not as routine plumbing, even though no human explicitly typed a message.
- What happens to a room with zero edge investigators (only the platform's own investigation agent active)? Existing behavior for that path must be unaffected.
- What happens when the presence store is temporarily unreachable? The room must degrade to "presence unknown" rather than falsely reporting nobody active, and must not block any existing read or write.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST stop recording routine participant presence/activity updates as permanent entries on an incident's durable record; participation presence MUST become a live-only signal that a human observing the room sees update in real time without needing to reload.
- **FR-002**: The system MUST continue to permanently record the durable facts about an investigator's participation that already matter today (that they joined, that they left, their displayed identity and role), independent of the change in FR-001.
- **FR-003**: The system MUST provide a single response, returned the moment an investigator joins or first asks for the incident's status, that includes: the incident's title, severity, and status when known; a distinction between what is established versus still open (reusing whatever the room's existing admission/quarantine rules already treat as established, without introducing a new or competing judgment about truth); and the list of currently active participants.
- **FR-004**: That response MUST carry a marker of how current it is (equivalent to "as of this point, this fresh"), so a consumer can tell a stale answer from a fresh one.
- **FR-005**: The system MUST allow an investigator to search the incident's content and receive the actual matching items (with enough detail to identify what they are and where they came from), not merely a count of matches.
- **FR-006**: When an investigator checks for what has happened since they last checked, the system MUST classify what happened into: things addressed to this investigator specifically (a direct human message, a ruling against content they relied on or authored, an unanswered conflict with something they asserted, a change in the incident's overall severity/status); new substantive contributions from other investigators (findings, proposed remediations, and similar durable knowledge); and routine/low-value activity.
- **FR-007**: Anything classified as "addressed to this investigator" MUST always be delivered in full and MUST NEVER be reduced to a count or omitted, regardless of how much other activity occurred in the same window.
- **FR-008**: Anything classified as "routine/low-value activity" MUST be summarized as a count rather than spelled out individually, and MUST NEVER be allowed to push an "addressed to this investigator" item out of the delivered response.
- **FR-009**: An investigator's own prior activity MUST NOT be reported back to them as if it were new information from someone else.
- **FR-010**: The system MUST provide a way to fetch the full detail behind any summarized/counted activity, on request, for an investigator who wants it.
- **FR-011**: The underlying storage and retrieval mechanism used to implement FR-001 through FR-010 MUST be accessed through one narrow, well-defined internal boundary rather than being called directly and inconsistently from multiple places, so that a future change to how or where this data is stored can be made without altering the behavior described by FR-001 through FR-010. This feature MUST ship exactly one implementation behind that boundary; it MUST NOT introduce a second implementation, a runtime-selectable choice between implementations, or any other general-purpose plugin mechanism.
- **FR-012**: None of the above MAY weaken or bypass the incident's existing rules about what content is excluded from an investigator's context (quarantined or not-yet-admitted content continues to be excluded exactly as it is today).
- **FR-013**: None of the above MAY change how remediation approval, vetting votes, or any other existing human-in-the-loop decision is made; this feature only changes what is surfaced and how it is ranked, never who decides what.

### Key Entities

- **Context Frame**: The single, freshness-stamped snapshot of an incident handed to an investigator on join/brief: incident summary, established-vs-open knowledge, active participants, and a currency marker.
- **Delivery Item**: A unit of "what changed since you last checked," carrying enough information to identify what it is, who it came from, and which of the three classes (addressed-to-you / substantive-from-others / routine) it falls into.
- **Presence Entry**: A live-only record of one participant's current activity and identity, expiring automatically if activity stops.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On an incident with several concurrently active investigators, the volume of durable, permanently recorded incident history no longer grows in proportion to how often each investigator merely checks in — recorded history reflects investigative substance, not liveness pings.
- **SC-002**: An investigator can state the incident's title, severity, current status, and at least one established fact or open question (when either exists) using only the information returned by joining/requesting the brief — with no additional read required.
- **SC-003**: In a scenario where routine activity and one message addressed to a specific investigator occur together, that investigator sees the addressed message in full 100% of the time when they check for updates, independent of how much routine activity surrounded it.
- **SC-004**: A human watching the war room sees a newly joined investigator appear as active within the room's normal presence-refresh window, with no manual reload.
- **SC-005**: Every existing acceptance scenario for the incident's admission/quarantine rules (which content is excluded from an investigator's context) continues to hold unchanged after this feature ships.
- **SC-006**: A search for a specific known term returns the matching item(s) themselves, not only a count, on the first request.

## Assumptions

- "Investigator" in this spec covers both an edge agent (joined via the existing bridge/share-link mechanism) and the platform's own investigation agent, unless a requirement says otherwise; this feature does not change who is allowed to join, only what they see once joined.
- The existing rules for what counts as "established" versus "not yet admitted" (today's corroboration/quarantine mechanism) are reused as-is; this feature does not redefine truth, only reads the existing verdict.
- The existing rules for remediation proposals and their approval are unaffected; only how a proposal is surfaced to an investigator (as a substantive item) changes.
- A reasonable, short presence window (on the order of tens of seconds, not minutes) is acceptable for "how long until an inactive investigator disappears from the active list" — the exact figure is a planning-time default, not a product decision requiring sign-off.
- Structured, exact/keyword-style search over existing recorded content is sufficient for FR-005/SC-006 in this feature; broader meaning-based (semantic) search is out of scope and reserved for a later feature.
- Consolidating or renaming the investigator-facing tool surface (how many distinct actions an investigator's agent can take, and what each is called) is out of scope for this feature; this feature changes what those actions return, not how many there are or what they're named.
- Faster-than-"next check" delivery mechanisms (e.g., interrupting an investigator mid-task, or waking an idle one with no action from them) are out of scope for this feature; it only changes what is delivered at each existing check-in point.
- Meaning-based recall of past incidents ("has this happened before, elsewhere") is out of scope for this feature.
