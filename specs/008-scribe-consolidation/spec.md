# Feature Specification: Scribe Consolidation

**Feature Branch**: `008-scribe-consolidation`
**Created**: 2026-07-23
**Status**: Draft
**Input**: "Maintain the consolidated incident trail and draft a postmortem that narrates each
participant's investigation and every remediation taken, with timeline + provenance. Read-only — the
scribe drafts; humans finalize."

## Clarifications

### Session 2026-07-23
- Q: Does the scribe publish anything externally? → A: **No.** It produces a **draft** postmortem
  (event-sourced), read-only; a human edits/finalizes. External status-page/Slack is feature 009.
- Q: Where does the draft come from? → A: A **pure projection over the incident timeline** — the
  findings/hypotheses/root cause (004), widgets built (005), participants + their trails (006), and the
  remediation ledger (007). No new data source; reconstructable (Constitution IV).
- Q: Auto-regenerate or on demand? → A: On demand (fetch the current projected draft any time) plus an
  explicit "save a draft snapshot" that appends `scribe.postmortem.drafted` for the record.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A consolidated postmortem draft, auto-narrated (Priority: P1)
After (or during) an incident, a responder opens the postmortem and sees a draft already assembled from
what actually happened: a summary, the ranked root cause, a chronological timeline of key events, the
widgets that were built, **each participant's** investigation, and **every remediation** (proposed →
approved → executed/failed, with who + simulated/real). No one hand-compiles it.

**Why this priority**: This is the feature — turning the consolidated timeline into a coherent, attributed
narrative is the whole value; it is the MVP.

**Independent Test**: Given a timeline with agent findings, a hypothesis, built widgets, two members'
edge contributions, and a remediation that was approved + executed, assert the projected draft contains
the root cause, both participants' sections, the widget list, and the remediation with its outcome +
approver + executor.

**Acceptance Scenarios**:
1. **Given** an incident timeline, **When** the postmortem draft is requested, **Then** it includes a
   summary, the root-cause hypothesis (highest confidence), a chronological key-event timeline, the
   built widgets, per-participant sections, and the remediation ledger.
2. **Given** a remediation that executed (simulated), **When** the draft is produced, **Then** the
   remediation entry shows its description, status, approver, executor, and simulated/real label.
3. **Given** no incident activity yet, **When** requested, **Then** the draft is a valid empty-ish
   document (no fabricated content).

### User Story 2 - Per-participant narration (Priority: P2)
The draft has a section per participant (each member + their edge agent, from the 006 actor model)
summarizing what that person's investigation contributed, so credit + context are clear.

**Why this priority**: Consolidating *whose* work did what is the collaboration payoff; builds on US1.

**Independent Test**: With two members having distinct trails, assert each appears as their own section
with their own contributions and neither leaks into the other.

**Acceptance Scenarios**:
1. **Given** members A and B with contributions, **When** the draft is built, **Then** there is one
   section per participant with their own items and a contribution count.
2. **Given** a participant who only observed (no contributions), **When** built, **Then** they are not
   invented into the narrative.

### User Story 3 - Save a draft snapshot (Priority: P3)
A responder can save the current draft as a snapshot on the timeline (`scribe.postmortem.drafted`), so
the postmortem-in-progress is itself part of the auditable record and can be revisited.

**Why this priority**: Makes the draft durable + auditable; enhancement on US1.

**Independent Test**: Save a draft; assert a `scribe.postmortem.drafted` event is appended with the
draft summary + author, and the saved snapshot is retrievable.

**Acceptance Scenarios**:
1. **Given** a projected draft, **When** a human saves it, **Then** a `scribe.postmortem.drafted` event
   is appended with author + timestamp, and it is read-only (no external publish).

### Edge Cases
- **Conflicting hypotheses.** The draft ranks by confidence and shows the top one as root cause; others
  are listed as considered.
- **A remediation failed.** Shown as failed with reason — never omitted or shown as succeeded.
- **A late-arriving event.** The draft is a fresh projection each time, so it always reflects the
  current timeline.
- **Untrusted content in findings.** Rendered as data (text), never interpreted; no injection.

## Requirements *(mandatory)*

- **FR-001**: The system MUST produce a postmortem **draft** as a pure projection over the incident
  timeline — summary, root-cause hypothesis, chronological key-event timeline, built widgets,
  per-participant sections, and the remediation ledger.
- **FR-002**: The remediation ledger MUST list each remediation with description, final status
  (proposed/approved/executed/failed), approver, executor, and simulated/real label (from feature 007).
- **FR-003**: Per-participant sections MUST be derived from the 006 actor model (humanActorId +
  agentInstanceId) — each participant's own contributions, with no cross-participant leakage.
- **FR-004**: The root cause MUST be the highest-confidence hypothesis (004); other hypotheses MUST be
  listed as considered, not dropped.
- **FR-005**: The draft MUST be **read-only** and reconstructable from the timeline; the scribe MUST NOT
  publish externally (that is feature 009) and MUST NOT fabricate content when data is absent.
- **FR-006**: A human MUST be able to **save a draft snapshot**, appending `scribe.postmortem.drafted`
  with author + timestamp (event-sourced, auditable).
- **FR-007**: Untrusted content MUST be treated as data (text) — it MUST NOT be able to alter the
  narrative structure or trigger any action.

### Key Entities
- **Postmortem Draft (projection)**: summary, root cause + considered hypotheses, key-event timeline,
  widgets, participants[], remediations[] — all derived from the timeline.
- **Participant Section**: a member (+ their edge agent) and their contributions.
- **Remediation Ledger Entry**: one remediation's lifecycle outcome + attribution + simulated/real.
- **Draft Snapshot (event)**: `scribe.postmortem.drafted` — author, at, summary.

## Success Criteria *(mandatory)*
- **SC-001**: For a populated incident, the draft includes 100% of: root cause, every built widget,
  every participant with contributions, and every remediation with its outcome + attribution.
- **SC-002**: 0 cross-participant leakage in per-participant sections.
- **SC-003**: 100% of failed remediations are shown as failed (with reason); 0 shown as succeeded.
- **SC-004**: The draft is reproducible from the timeline (same events → same draft) and contains 0
  fabricated entries when data is absent.
- **SC-005**: A saved draft appends exactly one `scribe.postmortem.drafted` event with author + time.

## Assumptions
- Features 004/005/006/007 are available; the scribe only READS their timeline events. No new store.
- Narration quality is a projection/formatting concern; the scribe assembles structured content, not
  free-form LLM prose (an LLM polish pass is a later enhancement, out of scope).
- External publishing (status page, Slack) is feature 009; this feature stops at a saved draft.
