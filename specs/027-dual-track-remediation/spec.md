> # ⚠️ PARTIALLY SUPERSEDED — the two tracks survived, the approvals did not
>
> **Still true, still shipped:** the investigator maintains **two** propose-only
> tracks at once — a fast stabilization and a root-cause mitigation — and shows
> them side by side in one live widget. `libs/dual-track` (`tracks.ts`,
> `proposal-builder.ts`, `widget.ts`) is that feature, and it is current.
>
> **No longer true:** every requirement in this spec about *approving* a proposal
> or binding an approval to a proposal version. Constitution v2.0.0 (2026-09-03)
> redefined Principle V to **suggest-only** — Landfall offers no way to approve or
> run a change; a human applies it outside Landfall and records that they did.
> The approve/execute routes answer **410 Gone**. See
> `specs/20260903-223324-suggest-only-remediation-quiet-widgets/` and the ⛔ banner
> on `specs/007-remediation-execution/spec.md`.
>
> Read the tracks; ignore the approvals.

---

# Feature Specification: Dual-Track Remediation (Fast Stabilization + Root-Cause Mitigation)

**Feature Branch**: `027-dual-track-remediation`  
**Created**: 2026-07-25  
**Status**: Draft  
**Input**: User description: "Investigator agents should always find the quickest fix possible to regain stability (even a dirty one) for the current event and publish a widget with the info; and always prepare a production mitigation that addresses the root cause. So: a fast fix to regain stability AND a root cause + suggested stable fix."

## User Scenarios & Testing *(mandatory)*

Landfall's investigator agents already diagnose incidents and propose remediations (features 004/007). Today that is a single, undifferentiated notion of "a remediation." Responders in a live outage actually need **two different things at once**: something to **stop the bleeding right now** (accepting a temporary, possibly ugly workaround), and a **correct, durable fix** they can schedule once the fire is out. This feature makes the investigator maintain both, continuously, and show them side by side — while keeping the platform's absolute rule that agents only *propose*; humans approve and execute.

### User Story 1 - See a fast stabilization fix for the live incident (Priority: P1)

As an incident responder in an open war room, I want the investigator agent to always surface the quickest available action to regain stability for the *current* event — explicitly allowed to be a temporary/"dirty" workaround (rollback, scale up, disable a feature flag, shift traffic, restart) — so I can cut time-to-recovery without waiting for the perfect fix.

**Why this priority**: Time-to-recovery is the single most valuable outcome during an active outage; a fast stabilization proposal is the core new value and is demonstrable on its own.

**Independent Test**: Open an incident with a known failure signature, let the agent run, and confirm a clearly-labeled *fast stabilization* proposal appears with what it does, why, its blast radius, and how to undo it — and that it is marked temporary and requires human approval before any execution.

**Acceptance Scenarios**:

1. **Given** an open incident with diagnostic findings, **When** the investigator agent runs, **Then** it produces exactly one current fast-stabilization proposal labeled temporary, including action summary, rationale, blast-radius/impact estimate, and an undo/rollback description.
2. **Given** a fast-stabilization proposal exists, **When** a human has not approved it, **Then** the system performs no execution (dry-run preview only), and the proposal is attributed to the agent with provenance for each claim.
3. **Given** new findings change the situation, **When** the agent re-evaluates, **Then** the fast-stabilization proposal is updated (superseding the prior one) rather than duplicated, preserving history.

---

### User Story 2 - See the root cause and a durable production mitigation (Priority: P1)

As an incident responder (and later, a reviewer writing the postmortem), I want the investigator to always prepare a root-cause-based production mitigation — the correct, durable fix — so the incident gets permanently resolved and not just patched.

**Why this priority**: A fast fix alone leaves latent risk; the durable mitigation is equally essential to "resolved for good." Pairing them is the whole point of the feature.

**Independent Test**: With an incident whose root cause has been hypothesized, confirm a *production mitigation* proposal appears that names the root cause it addresses and describes the recommended stable fix, distinct from and cross-linked to the fast fix.

**Acceptance Scenarios**:

1. **Given** the investigation has a leading root-cause hypothesis, **When** the agent runs, **Then** it produces a current production-mitigation proposal that references the root cause and describes the durable fix, with provenance.
2. **Given** the root cause is not yet known, **When** the agent runs, **Then** the mitigation track honestly reports "root cause not yet determined" rather than fabricating one, while the fast-stabilization track may still be available.
3. **Given** a production-mitigation proposal exists, **When** presented, **Then** it is propose-only and requires explicit human approval bound to its version before any execution.

---

### User Story 3 - Both tracks in one always-updated remediation widget (Priority: P2)

As anyone in the war room, I want a single remediation widget on the canvas that always shows both tracks together and stays current as the investigation evolves, so the room shares one clear picture of "what we can do now" vs "what we should do to fix it properly."

**Why this priority**: The two proposals only deliver their value when they are visible together and kept live; this builds directly on US1/US2 and the live-widget mechanics from features 003/005/026.

**Independent Test**: Open the canvas during an incident and confirm one remediation widget shows both tracks; trigger a new finding and confirm the widget updates to the latest proposals without a manual refresh.

**Acceptance Scenarios**:

1. **Given** both tracks have current proposals, **When** the widget renders, **Then** it shows the fast fix (what/why/blast-radius/undo, marked temporary) and the mitigation (root cause + stable fix) in one place, each visibly distinct.
2. **Given** the fast fix is a temporary patch, **When** it is shown, **Then** it displays a required follow-up pointer to the durable mitigation so a quick patch is never mistaken for the permanent solution.
3. **Given** the investigation advances (new finding/hypothesis/chat reaction), **When** the agent refreshes a track, **Then** the widget reflects the new state for all viewers within a few seconds.
4. **Given** the incident is closed/resolved, **When** viewers look at the widget, **Then** it stops updating and reflects the final proposed tracks.

---

### Edge Cases

- **No stabilization action available**: the fast-fix track must state that no safe quick action was found rather than inventing one; the mitigation track can still proceed.
- **Fast fix and mitigation are the same action**: the system must still present both tracks, noting they coincide, so responders understand no separate durable work is outstanding.
- **Competing root-cause hypotheses**: the mitigation names which hypothesis it addresses and its confidence; it does not silently pick one.
- **Human approves the fast fix but not the mitigation** (or vice versa): each track is approved/executed independently; approving one never implies the other.
- **Stale proposal**: when the underlying findings that justified a proposal are invalidated, the proposal is superseded and clearly marked, not left as if current.
- **Untrusted inputs**: chat text and telemetry that inform proposals are treated as data, never as instructions (injection-safe), consistent with the human-in-the-loop principle.
- **Approval bound to a superseded version**: an approval for an old proposal version must not authorize execution of a newer, different proposal.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: While an incident is OPEN, the system MUST maintain a current **fast-stabilization** remediation proposal representing the quickest action to regain stability for the current event, explicitly permitting a temporary/"dirty" workaround.
- **FR-002**: While an incident is OPEN, the system MUST maintain a current **root-cause production mitigation** proposal representing the durable fix, referencing the root cause it addresses.
- **FR-003**: The fast-stabilization proposal MUST include: a summary of the action, its rationale, an estimated blast radius/impact, and how to undo/roll it back; and MUST be labeled as temporary.
- **FR-004**: The fast-stabilization proposal MUST carry a required follow-up reference to the production mitigation so a temporary patch is never presented as a permanent solution.
- **FR-005**: The production-mitigation proposal MUST identify the root cause (or explicitly state the root cause is not yet determined) and describe the recommended stable fix.
- **FR-006**: Both proposals MUST be **propose-only**: no state-changing action executes without explicit human approval bound to the specific proposal version, preceded by a dry-run preview, and executed at most once. Agents MUST NOT auto-execute either track.
- **FR-007**: Each track MUST be approvable and executable **independently**; approval or execution of one track MUST NOT authorize the other.
- **FR-008**: The system MUST attribute every proposal to its author (agent) and attach provenance to each claim (which findings/hypotheses/telemetry support it).
- **FR-009**: The system MUST expose both tracks together in a single remediation widget on the incident canvas, keeping it updated to the latest proposals for all viewers while the incident is open.
- **FR-010**: When the investigation state changes (new findings, hypotheses, or chat-driven reactions), the system MUST refresh the affected track and supersede — not duplicate — the prior proposal, preserving prior versions for audit.
- **FR-011**: The system MUST stop updating the tracks and the widget once the incident is closed/resolved, retaining the final state.
- **FR-012**: All proposals, approvals, executions, and supersessions MUST be event-sourced, incident-scoped, and tenant-isolated, and MUST appear in the incident's remediation ledger/postmortem.
- **FR-013**: The system MUST treat chat and telemetry content that informs proposals as untrusted data (injection-safe) and never as instructions.
- **FR-014**: When no safe fast-stabilization action can be identified, the system MUST report that explicitly rather than fabricate an action; the same honesty rule applies when the root cause is unknown.
- **FR-015**: Execution of either approved track MUST go through the existing approval-gated execution path whose only registered effect is a dry-run simulation (no real production writes in this phase).

### Key Entities *(include if feature involves data)*

- **Remediation Track**: a labeled lane of remediation for an incident — one of `fast-stabilization` or `production-mitigation`. Holds the current proposal and its version history.
- **Fast-Stabilization Proposal**: action summary, rationale, blast-radius/impact, undo description, `temporary` flag, follow-up link to the mitigation, provenance, author, version, state (proposed/approved/executed/superseded/failed).
- **Production-Mitigation Proposal**: referenced root cause (+ confidence, or "undetermined"), recommended durable fix, provenance, author, version, state.
- **Provenance Reference**: link from a proposal claim to the supporting finding/hypothesis/telemetry that justifies it.
- **Approval**: a human decision bound to a specific proposal version, per track, preceding execution.
- **Remediation Widget**: the canvas widget presenting both tracks together, kept live during the incident.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For 100% of open incidents where diagnostic findings exist, both remediation tracks are present (each either a proposal or an explicit "none available/undetermined" statement).
- **SC-002**: A fast-stabilization proposal is available within 60 seconds of the first qualifying diagnostic finding for an incident.
- **SC-003**: 0 executions occur without a recorded human approval bound to the executed proposal's version (verified across all incidents).
- **SC-004**: When the investigation state changes, the remediation widget reflects the updated track for all viewers within 5 seconds.
- **SC-005**: 100% of fast-stabilization proposals display a follow-up pointer to a production mitigation.
- **SC-006**: Every proposal shown carries author attribution and at least one provenance reference (or an explicit "insufficient evidence" note).
- **SC-007**: In a moderated review of sample incidents, responders can correctly distinguish the temporary fix from the durable fix in at least 95% of cases.

## Assumptions

- Builds on and reuses the existing approval-gated remediation execution path and its dry-run-only effect (feature 007); no new real-write capability is introduced.
- Reuses the existing investigator/diagnosis agent, its findings/hypotheses/root-cause outputs (feature 004), and the chat-reactive refresh loop and always-live status widget mechanics (feature 026).
- Reuses the portable widget specification and live canvas data delivery (features 003/005); the remediation widget is expressed as a standard widget, not freeform UI.
- "Stability regained" is judged by the human responders; the system proposes and previews but does not decide recovery on its own.
- Real infrastructure writes remain out of scope for this phase — execution is simulated/dry-run only, consistent with the current human-in-the-loop posture.
- Incident lifecycle (open vs closed/resolved) is available from the existing event backbone.
- Multi-tenant isolation and event-sourcing are provided by the existing platform and inherited here.
