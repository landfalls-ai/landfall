> # ⛔ SUPERSEDED BY CONSTITUTION v2.0.0 — DO NOT IMPLEMENT THIS
>
> **Landfall does not execute remediations, and no longer offers a way to approve
> one.** This spec's central requirements — FR-002 (execution requires a prior
> explicit human approval), FR-004 (execution through a write-adapter port),
> FR-005 (an approved proposal executes at most once), FR-006 (an approval binds
> to a proposal version), FR-007 (the proposed → approved → executing → executed
> state machine) — describe a lane the product deliberately removed. Building to
> this document would rebuild exactly what was taken out.
>
> **What replaced it.** Constitution v2.0.0 (2026-09-03) redefined Principle V
> from "agents propose, humans approve" to **"agents suggest, humans apply
> outside Landfall"**. The change shipped in
> `specs/20260903-223324-suggest-only-remediation-quiet-widgets/` (PR #2166).
> Landfall records a suggestion — what to change, its blast radius, how to undo
> it, the evidence it rests on — and records a human's statement that it was
> applied externally. There is no approve action and no executor.
>
> **What is actually running.** `apps/core-api/src/remediation/remediation.controller.ts`
> answers the old approve/execute routes with **410 Gone**, deliberately, because
> the released CLI still calls them. `libs/remediation` keeps only the types,
> events and state machine that the suggest-only lane still needs. The one
> approval left anywhere in the product is the comms gate: a human approves a
> drafted stakeholder update before it is sent.
>
> **Why 007 was never real.** v2.0.0's own Sync Impact Report records it: this
> executor shipped as scaffolding and never ran for real. Every "execution" was a
> simulation through `SimulationWriteAdapter`. The spec below is kept unchanged as
> a point-in-time record of what was specified and built, per the repo's rule that
> per-feature artifacts are history, not current documentation.
>
> Read `.specify/memory/constitution.md` Principle V, then
> `specs/20260903-223324-suggest-only-remediation-quiet-widgets/spec.md`.

---

# Feature Specification: Remediation Execution

**Feature Branch**: `007-remediation-execution`
**Created**: 2026-07-23
**Status**: Draft
**Input**: User description: "We should be able to execute remediation from the main war room, and also
let members working with their own edge agents execute their remediation procedure from their own
computers via their agents — always human-initiated and approval-gated. Collect all the data so it is
consolidated and later narrated in the postmortem."

## Clarifications

### Session 2026-07-23

- Q: Autonomous execution ever? → A: **Never.** Every execution requires an explicit **human approval**
  event first (Constitution V — attended, not unattended). An agent (central or edge) may only
  *propose*; a human approves; execution then runs. No path executes on an agent's say-so.
- Q: Dual initiation — how do the two paths stay safe? → A: A proposal may originate from **the war
  room** or **a participant's edge agent**, but **both funnel through the ONE gated executor** — same
  approval requirement, same write-adapter boundary, same audit. Neither path is a bypass.
- Q: Real production writes now? → A: **No.** This feature ships the **executor + approval gate + a
  write-adapter port** with a **dry-run / simulation adapter** (LocalStack harness) as the only
  registered adapter. Wiring real production credentials is a later, explicitly creds-gated step; the
  default is dry-run and write tools are segregated from read tools.
- Q: Consolidation + postmortem? → A: Every proposal / approval / execution / result is event-sourced on
  the shared timeline (feature 006 actor model — who proposed, who approved, which path executed) and in
  the acting member's sub-tab, ready for the 008 scribe to narrate.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Approval-gated execution from the war room (Priority: P1)

An agent (or a member) proposes a remediation with a dry-run preview. A human in the war room reviews
it and explicitly approves. Only then does the system execute it through a credentialed write adapter,
and the result (success/failure, with output) is recorded. Without approval, nothing executes.

**Why this priority**: This is the core safety-critical capability and the MVP — a single, correct,
approval-gated execution path. Getting the gate right is the whole point; everything else builds on it.

**Independent Test**: Create a proposal, attempt to execute WITHOUT approval → rejected, nothing runs.
Approve it (as a human), then execute → the write adapter is invoked and a result is recorded. Assert
the execution event carries who approved + who executed.

**Acceptance Scenarios**:

1. **Given** a proposal with a dry-run preview, **When** a human approves it and execution is triggered,
   **Then** the write adapter runs and a success/failure result is recorded with actor + provenance.
2. **Given** a proposal that has NOT been approved, **When** execution is attempted, **Then** it is
   rejected and no write adapter is invoked.
3. **Given** an approved proposal, **When** it executes, **Then** the timeline shows
   proposed → approved → executed (or failed) with who approved and who executed.

---

### User Story 2 - Execution initiated from a member's own edge agent (Priority: P2)

A member working in their own edge agent proposes and (after approval) runs their remediation procedure
from their own computer. It goes through the SAME gated executor and lands on the shared timeline, so
the room sees it and it is consolidated — not a side-channel action.

**Why this priority**: Delivers the decentralized "act from where you're working" model, while keeping
the single approval gate. Builds on US1's executor.

**Independent Test**: An edge-originated proposal (feature 006 `edge.action.proposed`) is approved and
executed through the same executor; assert it is attributed to the member + their agent instance and
appears on the shared timeline identically to a war-room-originated one.

**Acceptance Scenarios**:

1. **Given** an edge agent's proposal, **When** a human approves and it executes, **Then** it runs
   through the same gated executor and is attributed to the member (humanActorId + agentInstanceId).
2. **Given** two proposals — one war-room, one edge — **When** both are approved and executed, **Then**
   both appear consolidated on the shared timeline via the identical proposed→approved→executed flow.
3. **Given** an edge proposal, **When** no human approves it, **Then** it never executes (same gate).

---

### User Story 3 - Everything is consolidated for the postmortem (Priority: P3)

Every remediation action — who proposed it, who approved it, which path executed it, the dry-run
preview, and the result — is recorded on the shared timeline and in the acting member's sub-tab, so the
later postmortem (feature 008) can narrate exactly what was done and by whom.

**Why this priority**: Ensures the executor's output is postmortem-ready and auditable. Enhancement on
US1/US2.

**Independent Test**: After a proposal→approval→execution, assert the full attributed trail is present
on the timeline and reconstructable, including the dry-run preview and the result.

**Acceptance Scenarios**:

1. **Given** a completed remediation, **When** the timeline is read, **Then** the proposal, approval,
   execution, and result are all present, attributed, and ordered.
2. **Given** a member's sub-tab, **When** viewed, **Then** their own proposed/approved/executed actions
   appear in their trail.
3. **Given** a failed execution, **When** recorded, **Then** the failure + reason is on the timeline (no
   silent failure), and the proposal is not marked succeeded.

### Edge Cases

- **Approve then the proposal changes.** An approval binds to a specific proposal version; if the
  proposal content differs, the approval does not authorize the changed action.
- **Double execution.** An approved proposal executes at most once; a second execution attempt is
  rejected (idempotency).
- **Executor/adapter failure or timeout.** Recorded as a failed execution with reason; no partial
  "succeeded" state; safe to inspect and (with a new approval) retry.
- **An agent tries to approve its own proposal.** Rejected — approval MUST be a human actor
  (actorType human), never an agent.
- **Injected content in a proposal.** Treated as data; it cannot alter the approval requirement, widen
  the adapter's scope, or select a different adapter.
- **No adapter for the proposed action type.** Rejected at execute with a clear reason; nothing runs.
- **Real-credential adapter absent.** The default dry-run/simulation adapter runs and clearly labels the
  result as simulated; no real change is made.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST accept a **remediation proposal** (from the war room or from an edge
  agent) carrying a description + a dry-run preview + the target action; a proposal is inert until
  approved.
- **FR-002**: Execution MUST require a prior **explicit human approval** event for that exact proposal;
  an agent MUST NOT be able to approve (approver actorType MUST be human). No autonomous execution
  (Constitution V).
- **FR-003**: Both initiation paths (war room, edge agent) MUST funnel through the **same gated
  executor**, the same write-adapter boundary, and the same audit — neither is a bypass.
- **FR-004**: Execution MUST go through a **write-adapter port** whose write capability is segregated
  from read tools and is never under model/agent control; adapters are credential-proxied and
  tenant/incident-scoped. The default registered adapter MUST be **dry-run/simulation** (no real
  production writes in this feature).
- **FR-005**: An approved proposal MUST execute **at most once** (idempotent); a repeat execution
  attempt MUST be rejected.
- **FR-006**: An approval MUST bind to a specific proposal version; if the proposal content changes, the
  prior approval MUST NOT authorize execution.
- **FR-007**: Every state transition — proposed → approved → executing → executed | failed — MUST be
  event-sourced on the shared incident timeline with actor (proposer, approver, executor) + provenance,
  and reconstructable (Constitution IV).
- **FR-008**: A failed or timed-out execution MUST be recorded as failed with a reason; there MUST be no
  silent failure and no partial "succeeded" state.
- **FR-009**: Remediation entries MUST appear in the acting member's sub-tab (feature 006) and on the
  shared timeline, consolidated and postmortem-ready (feature 008).
- **FR-010**: Untrusted content (in a proposal or telemetry) MUST NOT be able to remove the approval
  requirement, widen adapter scope, choose a different adapter, or trigger execution.
- **FR-011**: If a proposed action has no registered adapter, execution MUST be rejected with a clear
  reason and nothing MUST run.

### Key Entities *(include if feature involves data)*

- **Remediation Proposal**: description, dry-run preview, target action + parameters, origin (war-room |
  edge), proposer (humanActorId and/or agentInstanceId), a content version/hash. Inert until approved.
- **Approval**: a human actor's explicit authorization bound to a specific proposal version (approver
  humanActorId, at). Never an agent.
- **Execution + Result**: the gated run through a write adapter — executor actor, adapter used, dry-run
  vs real, outcome (succeeded | failed), output/reason, at. At most one per approved proposal.
- **Write Adapter (port)**: the boundary that performs the change; read/write-separated,
  credential-proxied, scoped; the only registered implementation here is dry-run/simulation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of executions are preceded by an explicit human approval of that exact proposal
  version; 0 executions occur without one (verified by the gate test).
- **SC-002**: 0 agent-approved executions — an agent attempting to approve is always rejected.
- **SC-003**: Both war-room- and edge-originated proposals execute through the identical gated path and
  are attributed correctly (proposer/approver/executor) 100% of the time.
- **SC-004**: An approved proposal executes at most once; 100% of repeat-execution attempts are rejected.
- **SC-005**: 100% of executions produce a recorded result (succeeded or failed-with-reason); 0 silent
  failures; 0 partial "succeeded" states.
- **SC-006**: The full proposed→approved→executed trail is reconstructable from the timeline and present
  in the member's sub-tab for 100% of remediations.
- **SC-007**: 0 real production writes in this feature — the default adapter is dry-run/simulation and
  results are labeled as such; no untrusted content can select a different adapter or bypass the gate.

## Assumptions

- Features 001 (timeline, authz, audit, tenant isolation), 002 (credential-proxied plugins +
  LocalStack simulation harness), 004 (agent proposals), 006 (edge proposals + actor model) are
  available. This feature reuses the actor model + timeline + the propose-only `edge.action.proposed`
  and the 004 remediation proposal, adding the approval gate + executor + write-adapter port.
- **No real production write credentials are wired in this feature.** The only registered adapter is a
  dry-run/simulation adapter over the LocalStack harness. Real adapters are a later, creds-gated step
  and are out of scope here.
- Scribe/postmortem narration is feature 008; comms is 009. This feature makes remediations executable +
  consolidated; it does not write the postmortem.
- The approval gate reuses the existing human authorization (RBAC/authz); an "approve" is an
  authenticated human action, never an agent or a token acting unattended.
