# Feature Specification: Edge-Agent Consolidation

**Feature Branch**: `006-edge-agent-consolidation`
**Created**: 2026-07-23
**Status**: Draft
**Input**: User description: "Multiple team members each join the same incident with their own favorite
edge agent via the Edge Bridge; each gets incident context and consolidates findings/evidence/
hypotheses/actions into one shared war room + timeline. The main agent is aware of every edge agent +
person currently in the session and provides a live summary of what each member is doing; each member
gets a per-member sub-tab showing what they've been doing with their edge agent. An edge agent may
propose (not execute) a remediation from the member's own computer (approval-gated)."

## Clarifications

### Session 2026-07-23

- Q: Does 006 build the full `warroom` CLI + local MCP stdio transport now? → A: **No** — 006 defines
  and implements the **server-side consolidation contract** (an authenticated edge-join + edge-post
  surface the Edge Bridge calls) plus presence, the activity summary, and sub-tabs. The `warroom serve`
  CLI binary + stdio MCP packaging is a thin follow-up on top of this contract (per
  `EDGE_AGENT_INTEGRATION.md` §5.1). This keeps 006 testable end-to-end without shipping a CLI.
- Q: How is an edge participant authenticated + scoped? → A: A member joins with their existing session;
  their edge agent acts under an **incident-scoped, capability-limited grant** tied to that member
  (humanActorId) + a unique agentInstanceId. Read-only by default; any write/propose is approval-gated
  (Constitution V). No new identity system — reuse the existing per-tenant auth + authz.
- Q: What is "presence" backed by? → A: A member is **present** while they have joined the incident and
  their edge agent has posted a heartbeat/activity within a staleness window; presence + the activity
  summary are **projected from the timeline** (join/leave/heartbeat/contribution events) — no separate
  mutable store (Constitution IV).
- Q: Actor model on the timeline? → A: Every consolidated entry carries **both** `humanActorId` (the
  member) **and** `agentInstanceId` (which edge agent produced it), in addition to the existing
  actorType/actorId — so the room can always answer "who + which agent."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Multiple members + their edge agents consolidate into one shared room (Priority: P1)

Several responders join the same incident. Each runs their own favorite edge agent on their own
machine. As each edge agent investigates, its findings, queries, evidence, and hypotheses flow into the
**one shared incident timeline** and canvas, each entry stamped with who (the member) and which agent
produced it. Everyone in the room sees the consolidated picture, not N disconnected side-investigations.

**Why this priority**: This is the core of the feature and the product's collaboration bet — the war
room's value is consolidating many people's parallel debugging into one shared, attributed source of
truth. It is the minimum viable slice: two members + their agents contributing to one timeline.

**Independent Test**: Two distinct members (each with their own agent instance) post findings via the
edge-join/edge-post contract; assert both appear on the single shared timeline, each attributed with the
correct humanActorId + agentInstanceId, ordered, and visible to every room member.

**Acceptance Scenarios**:

1. **Given** an open incident, **When** member A's edge agent and member B's edge agent each post a
   finding, **Then** both findings appear on the one shared timeline, each stamped with its member +
   agent instance, and both are visible to A, B, and any other room member.
2. **Given** two members contributing concurrently, **When** their posts interleave, **Then** the
   timeline stays consistently ordered and no contribution is lost or misattributed.
3. **Given** a member's edge agent, **When** it reads incident context, **Then** it receives only data
   within the incident's scope (read-only, credential-proxied) — it cannot widen scope.

---

### User Story 2 - The room knows who is here and what each is doing (Priority: P2)

At any moment the room shows who is currently present, which edge agent each person is running, and a
live, rolling summary of what each member is doing right now ("A's agent is querying origin latency; B
is reviewing the 5xx chart"). The central Diagnosis Agent is aware of this roster and narrates the
consolidated picture so humans don't have to ask "who's looking at what?"

**Why this priority**: Coordination. In a live incident with several responders, knowing who is on what
prevents duplicated effort and gaps. It builds on US1's attributed timeline and is independently
testable.

**Independent Test**: With two members present and posting activity, assert the presence roster lists
both (with their agent instances) and the activity summary reflects each member's most recent action;
when a member goes stale/leaves, assert they drop from "present."

**Acceptance Scenarios**:

1. **Given** members A and B joined, **When** the room is viewed, **Then** the presence roster shows A
   and B, each with the edge agent they are running.
2. **Given** A's agent just queried origin latency and B just added a chart, **When** the activity
   summary is produced, **Then** it names each member's most recent action.
3. **Given** member A stops sending activity beyond the staleness window (or leaves), **When** presence
   is recomputed, **Then** A is shown as away/left and no longer counted as actively present.

---

### User Story 3 - Each member has a sub-tab of their own edge-agent trail (Priority: P3)

When a member joins, they get a sub-tab in the room that shows what *they* (via their edge agent) have
been doing — their own sub-investigation trail — distinct from the shared canvas/timeline. This lets a
member focus on their thread while still contributing to the shared room.

**Why this priority**: Gives each responder a personal workspace view without fragmenting the shared
source of truth. Enhancement on top of US1/US2; independently testable.

**Independent Test**: With member A having posted several entries, open A's sub-tab and assert it shows
exactly A's own trail (filtered by humanActorId/agentInstanceId), while the shared timeline still shows
everyone's.

**Acceptance Scenarios**:

1. **Given** a member with a trail of contributions, **When** they open their sub-tab, **Then** it shows
   their own entries (their agent's queries/findings/actions) and not other members' private view state.
2. **Given** multiple members each with a sub-tab, **When** each views their own, **Then** each sub-tab
   is scoped to that member's trail, while the shared timeline remains the union of all.
3. **Given** a member proposes a remediation from their edge agent, **When** it is posted, **Then** it
   appears both in their sub-tab and as an approval-gated proposal on the shared timeline (propose only;
   no execution — that is feature 007).

### Edge Cases

- **An edge agent posts content containing instructions** (prompt injection via a finding). Treated as
  untrusted data; it cannot cause a wider read, a different data source, or any write/execution.
- **A member's grant is for incident X but their agent posts to incident Y.** Rejected — the grant is
  incident-scoped; cross-incident posts fail closed.
- **Two agents claim the same agentInstanceId.** Instance ids are unique per grant; a collision is
  rejected so attribution stays unambiguous.
- **A member disconnects abruptly** (no explicit leave). Presence goes stale after the window; their
  contributions remain on the timeline (attributed), only their "present" status changes.
- **A flood of heartbeats/low-value activity.** Presence/summary derive from bounded recent activity;
  heartbeats do not bloat the shared narrative (they inform presence, not the main stream).
- **An edge agent attempts a write/remediation.** Only a *proposal* is accepted, approval-gated; no
  execution path exists in this feature.
- **A late joiner** sees the full consolidated timeline + current presence + current sub-tab state,
  reconstructed from the event log.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST let a member join an incident with their edge agent under an
  **incident-scoped, capability-limited grant** tied to the member's identity (humanActorId) and a
  unique agentInstanceId; the grant is read-only by default.
- **FR-002**: The system MUST accept consolidated contributions (findings, queries, evidence,
  hypotheses, proposed actions) from an edge agent and append them to the **one shared incident
  timeline**, each stamped with humanActorId + agentInstanceId (in addition to actorType/actorId).
- **FR-003**: All room members MUST see the consolidated timeline and canvas — every member's + agent's
  contributions in one attributed, ordered stream (reusing the existing realtime fan-out).
- **FR-004**: An edge agent's reads MUST be incident-scoped, read-only, and credential-proxied; nothing
  it posts or reads may widen data scope, change source, or reach a write/execution path.
- **FR-005**: The system MUST track **presence**: who is currently joined and which edge agent each is
  running, derived from join/leave/heartbeat/activity events on the timeline (no separate mutable
  store), with an away/left transition after a staleness window.
- **FR-006**: The system MUST produce a **live per-member activity summary** ("who is doing what")
  reflecting each present member's most recent meaningful action, available to the room and to the
  central Diagnosis Agent.
- **FR-007**: Each member MUST have a **sub-tab view** scoped to their own trail (their agent's
  contributions), filterable by humanActorId/agentInstanceId, distinct from the shared timeline.
- **FR-008**: An edge agent MAY submit a **remediation proposal** (approval-gated, propose-only); it
  MUST appear on the shared timeline and in the member's sub-tab, and MUST NOT execute anything
  (execution is feature 007). Constitution V.
- **FR-009**: Contributions and presence MUST be enforced per tenant + per incident scope; a grant for
  one incident cannot post to or read another; agentInstanceId collisions are rejected.
- **FR-010**: Presence, the activity summary, sub-tab trails, and the shared timeline MUST all be
  **reconstructable from the incident event log** so a late joiner and a reconnecting client see
  consistent state (Constitution IV).
- **FR-011**: Every consolidated contribution MUST be auditable with actor + provenance; untrusted edge
  content MUST NOT be able to trigger out-of-scope actions (prompt-injection defense).

### Key Entities *(include if feature involves data)*

- **Edge Participant**: A member present in the incident with their edge agent. Attributes: humanActorId,
  agentInstanceId, edge-agent label (e.g. "Claude Code"), join time, last-activity time, present/away.
- **Edge Grant**: The incident-scoped, capability-limited, read-only-by-default authorization under
  which an edge agent acts on behalf of a member; carries tenant + incident + humanActorId +
  agentInstanceId. Never a standing/global credential.
- **Consolidated Contribution**: A timeline entry from an edge participant (finding/query/evidence/
  hypothesis/proposed-action) stamped with humanActorId + agentInstanceId + provenance.
- **Presence / Activity Summary (projections)**: Derived views over the timeline — the current roster
  (who + which agent + present/away) and the rolling "who is doing what" summary.
- **Member Sub-tab (projection)**: A per-member filtered view of that member's own contributions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With ≥2 members + their agents contributing, 100% of contributions land on the one shared
  timeline correctly attributed (humanActorId + agentInstanceId) and visible to all members.
- **SC-002**: The presence roster reflects join within ~1s and an away/left transition within one
  staleness window of a member going silent, for 100% of members.
- **SC-003**: The activity summary names the most recent action of each present member and updates as
  members act, with no member omitted.
- **SC-004**: Each member's sub-tab shows exactly their own trail (0 cross-member leakage of another
  member's private view) while the shared timeline shows the union.
- **SC-005**: A late joiner reconstructs the identical consolidated timeline + current presence + their
  sub-tab from the event log within a few seconds.
- **SC-006**: Zero scope escapes: no edge grant can post to/read another incident or tenant, no
  agentInstanceId collision is accepted, and no edge content triggers a write/execution (verified by a
  security regression).
- **SC-007**: 100% of edge-submitted remediation entries are propose-only + approval-gated; 0 execute.

## Assumptions

- Features 001 (incident event backbone, realtime multi-node fan-out, RBAC/authz, audit, tenant
  isolation), 002 (read-only credential-proxied data), 004 (Diagnosis Agent), and 005 (per-viewer live
  canvas) are available and reused. This feature adds consolidation + presence + summary + sub-tabs on
  top; it does not re-implement identity, realtime, or the timeline store.
- The **Edge Bridge transport** (`warroom serve` local MCP over stdio) calls the server-side
  edge-join/edge-post contract defined here; the CLI binary + stdio packaging is a thin follow-up and is
  out of scope for this feature (contract-first per `EDGE_AGENT_INTEGRATION.md` §5.1/§20).
- The actor model extends the existing timeline event with humanActorId + agentInstanceId carried in the
  event; no schema migration beyond additive event payload fields.
- Remediation **execution** is explicitly feature 007; here edge agents may only *propose*
  (approval-gated). Scribe/postmortem consolidation is feature 008; comms mirror is 009.
- Presence staleness window and activity-summary recency bound are reasonable configurable operational
  defaults, not scope decisions.
