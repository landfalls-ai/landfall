# Feature Specification: Confidence & Context Vetting (Wrong-Context Flagging + Quarantine + Path Confidence)

**Feature Branch**: `029-confidence-context-vetting`
**Created**: 2026-07-26
**Status**: Draft
**Input**: User description: "An internal voting / confidence system where ALL the agents AND ALL the humans vote on the good investigation path. A system that can MARK when a member of the investigation is posting WRONG context into the investigation — context that would make agents investigate in the wrong direction. The main investigation war room must NOT be informed with (fed) wrong context, and agents must NOT be injected with wrong context. When the investigation finishes, produce a SUMMARY of the wrong contexts that were put in and voted down. Intention: avoid wrong context reaching the main investigation war room and avoid agents being injected with wrong context."

## User Scenarios & Testing *(mandatory)*

A live war room mixes many contributors — human responders, guests, and one or more investigator agents — all pouring findings, messages, and context into the same incident. Some of that context is simply **wrong**: a mistaken theory, an out-of-date fact, a copy-pasted log from a different incident, or a well-meaning guess that would send the investigation (and the agents) chasing the wrong root cause. Today nothing stops wrong context from spreading: it appears in the room feed and, worse, gets ingested by the diagnosis/edge agents, who then reason from it and can misdirect everyone.

This feature adds a lightweight **vetting layer** the whole room shares. Anyone — human or agent — can **flag** a contribution as wrong/misleading; humans and agents then **vote**; once a flagged item crosses a down-vote/confidence threshold it is **quarantined**. A quarantined item disappears from the main room feed and, critically, is **excluded from the context window fed to the agents** so it can no longer misdirect them. In parallel, the room can **express confidence in candidate investigation paths/hypotheses** so everyone sees the collectively-favored direction. When the incident closes, the postmortem gains a **wrong-context summary** listing every item that was flagged and voted down, who posted it, the vote outcome, and why it was rejected.

Two safety rules are absolute and shape every story below: (1) a vote **only changes the visibility and agent-ingestion** of a piece of context — it never turns context into an instruction an agent must obey (context stays **untrusted data**, injection-safe, regardless of how it was voted); and (2) quarantine is **reversible** — a human can always appeal/restore a wrongly-quarantined item, so a correct fact is never silently and permanently lost.

### User Story 1 - Flag and vote a piece of wrong context (Priority: P1)

As any participant in an open war room (human responder, guest, or investigator agent), I want to mark a specific contribution — a chat message, a finding, or any context item — as wrong or misleading, and have humans and agents vote on it, so the room can collectively decide whether that context should keep influencing the investigation.

**Why this priority**: Identifying and collectively judging wrong context is the foundation the whole feature rests on; without a flag + vote record there is nothing to quarantine or summarize. It is demonstrable on its own.

**Independent Test**: Post a context item, have one participant flag it as wrong, have several humans and/or agents cast down-votes, and confirm the item accrues an attributed, event-sourced vote tally that crosses a defined threshold — with each flag and vote attributed to a named participant (never a raw id).

**Acceptance Scenarios**:

1. **Given** an open incident with a posted context item, **When** a participant flags it as wrong/misleading with a short reason, **Then** the system records an attributed flag event and the item enters a "flagged / under review" state visible to the room.
2. **Given** a flagged item, **When** humans and/or agents cast votes (concur it is wrong, or dissent that it is valid), **Then** each vote is recorded once per voter with attribution and provenance, and a running tally (concur vs. dissent / confidence) is maintained.
3. **Given** votes accumulate, **When** the down-vote tally crosses the configured quarantine threshold, **Then** the item transitions to a "quarantined" state (the transition itself is an appended, immutable event).
4. **Given** a participant has already voted on an item, **When** they vote again, **Then** the system updates (not duplicates) their single vote, keeping one active vote per voter.

---

### User Story 2 - Quarantine protects the room feed and the agents (Priority: P1)

As an incident responder and as the platform's safety owner, I want quarantined (voted-wrong) context to be removed from the main war-room feed AND excluded from the context window given to the diagnosis and edge agents, so that wrong context can neither mislead the humans reading the room nor misdirect the agents' reasoning.

**Why this priority**: This is the core safety property and the entire point of the feature — "the main investigation war room must NOT be fed wrong context, and agents must NOT be injected with wrong context." US1 without US2 records opinions but never protects anyone.

**Independent Test**: With an item quarantined via US1, confirm (a) it no longer appears in the main room feed within a few seconds and (b) a subsequent agent turn's assembled context contains zero quarantined items — verifiable by inspecting exactly what the agent was given.

**Acceptance Scenarios**:

1. **Given** an item becomes quarantined, **When** any room member views the main incident feed, **Then** the item is no longer shown in the main feed (it is moved to a clearly-labeled "quarantined / under review" area, not deleted).
2. **Given** an item is quarantined, **When** a diagnosis or edge agent next assembles its context window, **Then** the quarantined item is excluded from the context the agent receives, and the agent's reasoning cannot cite it.
3. **Given** an item was ingested by an agent in a turn that started **before** quarantine, **When** the item is quarantined, **Then** all subsequent agent turns exclude it (quarantine takes effect no later than the next turn; no agent turn that begins after quarantine may include it).
4. **Given** quarantined context is excluded from agents, **When** it is (while still visible in the review area) read by a human, **Then** it is still treated as untrusted data and never as an instruction to any agent — a vote changes visibility/ingestion only, never trust-as-instruction.
5. **Given** an item is quarantined, **When** anyone inspects it, **Then** its quarantine is attributed and traceable (who flagged, how the room voted, when it was quarantined).

---

### User Story 3 - Confidence voting on investigation paths / hypotheses (Priority: P2)

As a member of the war room, I want humans and agents to express confidence votes on the candidate investigation paths/hypotheses, so the whole room can see the collectively-favored direction and avoid diverging effort.

**Why this priority**: The user's intent explicitly includes voting "on the good investigation path." It amplifies the value of US1/US2 (steering toward the right direction, not only pruning the wrong context) but the safety-critical pruning (US1/US2) must land first.

**Independent Test**: With two or more candidate hypotheses present in an incident, have humans and agents cast confidence votes and confirm the room surfaces a ranked/weighted view of the favored path with attributed tallies, updating live as votes change.

**Acceptance Scenarios**:

1. **Given** an incident has two or more candidate hypotheses/paths, **When** participants cast confidence votes on them, **Then** the system maintains an attributed confidence tally per path and surfaces the collectively-favored direction.
2. **Given** confidence votes change over time, **When** a new vote is cast, **Then** the favored-path view updates for all viewers within a few seconds.
3. **Given** an agent expresses confidence on a path, **When** the tally is shown, **Then** the agent's confidence is attributed to that named agent with provenance, and is displayed as one input among the room's — never as a binding decision.

---

### User Story 4 - End-of-incident wrong-context summary (Priority: P2)

As a reviewer writing the postmortem, I want a summary of every context item that was flagged and voted down during the incident — what it was, who posted it, the vote outcome, and why it was rejected — so the team can learn from the wrong turns and improve.

**Why this priority**: The user explicitly asks for an end-of-investigation summary of down-voted context. It depends on the vetting record produced by US1 (and the quarantine outcomes of US2) and is naturally a closing-time projection, so it follows the P1 safety work.

**Independent Test**: Run an incident in which several items are flagged (some quarantined, some restored), close it, and confirm the postmortem contains a wrong-context section listing 100% of the down-voted items with poster, outcome, and rejection reason.

**Acceptance Scenarios**:

1. **Given** an incident with flagged/down-voted context is closed, **When** the postmortem draft is produced, **Then** it includes a wrong-context section listing each flagged/down-voted item, who posted it, the final vote outcome, and the recorded rejection reason.
2. **Given** an item was quarantined and later restored on appeal, **When** the summary is produced, **Then** it reflects the final state (restored) and notes that it was contested, so the record is honest about reversals.
3. **Given** no context was flagged during an incident, **When** the postmortem is produced, **Then** the wrong-context section states explicitly that no context was flagged (rather than being absent).

---

### Edge Cases

- **Contested / tied vote**: when concur and dissent are balanced (or below threshold), the item stays "flagged / under review" — it is neither quarantined nor treated as clean; the room sees it is contested, and it remains visible until the threshold is crossed.
- **Legitimately-correct item wrongly down-voted**: a human can **appeal** a quarantined item and **restore** it; restoration re-admits it to the feed and to agent context. Restore is an attributed, appended event and can itself be re-contested.
- **Self-flagging / retraction**: the participant who posted an item may flag/retract their own context (e.g. "ignore my last message, it was wrong"); a self-retraction counts toward quarantine and needs no further votes.
- **Agent flags a human, or a human flags an agent**: flags and votes are symmetric across participant kinds; an agent's flag is one vote (subject to corroboration rules), and a human can always override any outcome.
- **Race between quarantine and an agent mid-turn**: if quarantine lands while an agent turn is already reading the item, the guarantee is *next-turn* exclusion — the just-completed turn is recorded as having used now-quarantined context (traceable), and every subsequent turn excludes it.
- **Malicious or accidental flag flood**: a single participant cannot quarantine an item alone by spamming flags/votes (one vote per voter); rate limits and a minimum-distinct-voter / corroboration rule prevent a flood or a lone actor (human or agent) from suppressing valid context. A human override remains available in both directions.
- **Voting on an already-quarantined or already-closed item**: votes after quarantine keep accruing (to support appeal/restore); once the incident is closed, the vetting state freezes and only the summary is produced.
- **Item never posted / deleted source**: a flag references an immutable timeline event, so quarantining hides it from projections without needing to mutate or delete the original.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Any participant (human, guest, or agent) MUST be able to **flag** a specific context item (a chat message, a finding, or any incident context item, referenced by its immutable timeline event) as wrong/misleading, with a short reason.
- **FR-002**: Any participant MUST be able to cast a **vote** on a flagged item — concur (it is wrong) or dissent (it is valid) — with the system keeping **exactly one active vote per voter per item** (a re-vote updates, never duplicates).
- **FR-003**: The system MUST maintain, per flagged item, an **attributed tally** (concur vs. dissent, or a confidence score) derived from the votes, and MUST expose the item's vetting state: `clean` → `flagged/under-review` → `quarantined` → (optionally) `restored`.
- **FR-004**: When an item's down-vote tally crosses a **configurable quarantine threshold** (with a minimum number of distinct voters / corroboration so a lone actor cannot quarantine alone), the system MUST transition it to **quarantined**.
- **FR-005**: A quarantined item MUST be **excluded from the main war-room feed** (moved to a labeled "quarantined / under review" area, not deleted) for all viewers.
- **FR-006**: A quarantined item MUST be **excluded from the context window** assembled for the diagnosis agent and for edge agents, such that no agent turn that begins after quarantine can ingest or cite it. (This is the core safety property.)
- **FR-007**: A vote or quarantine outcome MUST **only** change an item's visibility and agent-ingestion. It MUST NOT change the item's trust level as *content*: all context remains **untrusted data** and is never elevated to an instruction the agent must obey — voting must never be usable to inject an instruction into an agent. (Injection-safety is preserved regardless of votes.)
- **FR-008**: A human MUST be able to **appeal and restore** a quarantined item; restoration MUST re-admit it to the feed and to agent context, and MUST be an attributed, appended event that can itself be re-contested.
- **FR-009**: A human MUST be able to **override** any vote-derived outcome in either direction (force-quarantine or force-restore), and the override MUST be attributed and take precedence over the tally.
- **FR-010**: All flags, votes, quarantine decisions, restorations, and overrides MUST be **event-sourced** (immutable, totally-ordered, appended), **incident-scoped**, and **tenant-isolated**, and MUST carry **attribution + provenance** (which participant, referencing which item/event) — never a raw participant id in any surfaced view.
- **FR-011**: Participants MUST be able to cast **confidence votes on candidate investigation paths/hypotheses**, and the system MUST maintain an attributed per-path confidence tally and surface the collectively-favored direction to the room.
- **FR-012**: The confidence/path tally MUST be presented as **one input among the room's**, never as a binding automated decision; agents' confidence is attributed to the named agent with provenance and does not by itself change any item's quarantine state.
- **FR-013**: The system MUST **rate-limit** flags/votes per participant and enforce a **one-active-vote-per-voter** rule so that a malicious or accidental flood cannot unilaterally quarantine valid context or suppress dissent.
- **FR-014**: A participant MUST be able to **flag/retract their own** contribution; a self-retraction MUST count toward quarantine without requiring additional corroboration.
- **FR-015**: When an incident is **closed/resolved**, the vetting state MUST freeze and the system MUST produce a **wrong-context summary** listing every flagged/down-voted item with: what it was, who posted it, the final vote outcome, its final state (quarantined or restored/contested), and the recorded rejection reason. The summary MUST be folded into the incident postmortem alongside the existing ledger sections.
- **FR-016**: If no context was flagged during an incident, the wrong-context summary MUST **state that explicitly** rather than be omitted.
- **FR-017**: Every vetting state change (quarantine/restore/override) MUST propagate to all room members and to the agent-context assembly path in near-real-time so the feed and the next agent turn reflect the current state.
- **FR-018**: Quarantine MUST hide an item from projections **without mutating or deleting** the original timeline event it references (event-sourced immutability preserved; full replay/audit intact).

### Key Entities *(include if feature involves data)*

- **Context Item (vetting view)**: a reference to an immutable incident timeline event (a chat message, a finding, or other context) plus its current **vetting state** (`clean` / `flagged` / `quarantined` / `restored`), the poster's attribution, and its aggregated tally. Not a new stored record — a projection over the timeline.
- **Flag**: an attributed assertion that a specific context item is wrong/misleading, with a short reason and a reference to the flagged event; created by any participant (including a self-retraction).
- **Vote**: an attributed concur/dissent (or confidence) signal on a flagged item or a path, one active vote per voter, updatable.
- **Confidence Tally**: the aggregated, attributed vote signal for a flagged item (concur vs. dissent) or for a candidate path/hypothesis (relative confidence), from which the favored direction and quarantine decision are derived.
- **Quarantine Decision**: the derived-or-overridden state transition that removes an item from the feed and from agent context; carries the triggering tally or the human override, with full attribution.
- **Restoration / Appeal**: an attributed re-admission of a quarantined item to the feed and agent context, contestable again.
- **Investigation Path / Hypothesis (confidence view)**: a candidate direction the room can vote confidence on; carries an attributed per-path tally. Reuses the existing hypothesis notion where present.
- **Wrong-Context Summary**: the end-of-incident projection listing every flagged/down-voted item, poster, outcome, final state, and rejection reason; a section of the postmortem.
- **Participant (voter)**: the human/guest/agent casting flags and votes, identified by displayName/initials/kind — never a raw id (reuses existing identity/presence).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Quarantined context reaches **0%** of agent context windows — across all incidents, no agent turn that begins after an item is quarantined includes that item (verified by inspecting the exact context assembled for each turn).
- **SC-002**: A quarantined item disappears from the main war-room feed for all viewers within **5 seconds** of the quarantine decision.
- **SC-003**: The end-of-incident wrong-context summary lists **100%** of items that were flagged and down-voted during the incident (no down-voted item is missing), with poster, outcome, and rejection reason for each.
- **SC-004**: **0** instances occur where a vote or quarantine outcome causes context to be treated as an instruction to an agent (voting never mutates trust-as-instruction; injection-safety holds regardless of votes).
- **SC-005**: **No single participant**, acting alone (via flag/vote flooding), can quarantine an item — every quarantine requires the configured threshold and minimum distinct voters, or an explicit human override (verified across simulated flood attempts).
- **SC-006**: **100%** of flags, votes, quarantine decisions, and restorations are attributed to a named participant (displayName/initials/kind) and are reconstructable from the event timeline (0 raw ids surfaced; 0 unattributed vetting events).
- **SC-007**: Every quarantined item is **reversible** — a human appeal/restore re-admits it to the feed and to the next agent turn's context within 5 seconds, in **100%** of restore attempts.
- **SC-008**: For incidents with two or more candidate hypotheses, the room can see the collectively-favored path, and the favored-path view reflects a new confidence vote within **5 seconds** for all viewers.

## Assumptions

- **Threshold & corroboration** (recorded default, tunable): an item is quarantined when its **net down-votes reach a configurable threshold (default: net ≥ 2 concur-wrong)** AND at least **2 distinct voters** have concurred (or a single **self-retraction** by the poster, or an explicit human override). This prevents a lone actor from quarantining alone (FR-004/FR-013/SC-005). Exact numbers are configurable per org/incident.
- **Vote weighting**: one participant, one active vote; human and agent votes carry equal base weight in the tally, but a **human override always wins** over any tally (FR-009). Agent votes count toward the tally but cannot, by themselves, satisfy the distinct-voter corroboration minimum for quarantine (an agent alone cannot suppress human context) — recorded as a safe default, tunable.
- **What "context item" covers**: chat messages, agent/human findings, and other incident context that flows into the room feed and/or the agent context window; each is referenced by its immutable timeline event. Telemetry/metrics query results are out of scope for flagging in this phase (they are re-derivable data, not asserted context).
- **Quarantine is hide-not-delete**: quarantine removes an item from projections (feed + agent context) but never mutates or deletes the underlying timeline event; full replay/audit remains intact (FR-018).
- **Enforcement point**: agent-context exclusion happens where the diagnosis/edge agent context window is assembled (the ingestion boundary), reusing the existing "chat is untrusted" posture; this feature filters *which* items enter, not how they are treated once in (they stay untrusted).
- **Reuse of existing platform**: participant identity/attribution/presence (features 006/022/024), the event backbone + realtime fan-out (001), the diagnosis + chat-reactive agent context assembly (004/026), and the postmortem projection (008) are provided and reused; this feature adds a vetting layer over them.
- **Incident lifecycle** (open vs. closed/resolved) is available from the existing event backbone and gates when the summary is produced and when vetting freezes.
- **Confidence representation** aligns with how confidence/provenance are already modeled for findings/hypotheses (features 004/027) for consistency.
- **Multi-tenant isolation and event-sourcing** are inherited from the platform and apply to every vetting event.
