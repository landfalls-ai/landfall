# Feature Specification: Configurable Incident Lifecycle Workflows

**Feature Branch**: `20260818-235255-incident-lifecycle-workflows`
**Created**: 2026-08-18
**Status**: Draft
**Input**: User description: "workflows, org should be able to configure the incident behaviour, meaning what integrations should be checked in each step of the incident lifecycle - Triggered - Converge - Mitigate - Landfall: for example a user should be able to set that an incident coming from pagerduty first starts by quering (from connected integrations) datadog -> aws -> open project management tickets in (monday - jira) -> landfall eg post mortem, update grandbo context lake etc." (monday.com epic 3170310797, 4 linked tasks: 3170319178 define the 4-stage model + config schema, 3170325649 wire lifecycle transitions to run configured steps, 3170313816 add Jira + Monday.com connectors, 3170309250 builder UI in org settings)

## Scoping Note

The platform has no notion of incident lifecycle *stages* today — an incident's only tracked state
is a free-string `status` (`open` by default, event-sourced via `status.changed`, with only
`resolved`/`closed` treated as terminal, per `incident-events.ts`). This feature introduces a
genuinely new, separate concept — four named stages (Triggered → Converge → Mitigate → Landfall) —
alongside `status`, not a replacement for it.

Two of the source epic's four tasks reach into work already tracked as its own, separate,
dedicated backlog item: a real Jira connector (monday.com epic 3169243970) and a real Monday.com
connector (monday.com epic 3169245654) neither exist in `libs/integrations` today, and building
either is a substantial integration in its own right (config schema, `verify()`, a ticketing
capability, a setup guide — the same shape as every existing adapter). Building full Jira/Monday
adapters as a side effect of this feature would duplicate that already-planned work and blur which
epic owns it. This feature instead builds the **workflow engine's action-step contract** generically
— any integration with a ticketing-shaped capability can be wired into a Mitigate-stage step — and
ships **zero** built-in ticketing adapters. Connecting Jira or Monday.com to actually use that step
is those two epics' job, sequenced independently.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An org admin defines what happens automatically at each stage (Priority: P1)

An org admin wants incidents to investigate themselves as far as possible before a human has to
drive: "when a PagerDuty-triggered incident reaches Converge, query Datadog then AWS automatically;
when it reaches Mitigate, propose opening a ticket." Today there is no such configuration surface —
every incident behaves identically regardless of what's connected or how it started. The admin opens
a workflow configuration screen, and for each of the four stages picks which connected, read-capable
integrations should be queried automatically, optionally scoped to a specific trigger source (e.g.
"only when triggered via PagerDuty").

**Why this priority**: Every other story depends on this configuration existing to act on. It is
also the part of the original ask most directly named ("org should be able to configure the
incident behaviour") and is deliverable with zero new adapters or execution risk — pure
configuration CRUD.

**Independent Test**: An admin can save a per-stage, optionally trigger-source-scoped
configuration and read it back unchanged, with no incident yet needing to exist.

**Acceptance Scenarios**:

1. **Given** an org with AWS, Datadog, and PagerDuty connected, **When** an admin opens workflow
   configuration, **Then** they see the four stages (Triggered, Converge, Mitigate, Landfall) and,
   per stage, a list of connected integrations they can enable a query step for.
2. **Given** the admin enables Datadog and AWS query steps on Converge, scoped to "trigger source =
   PagerDuty", **When** they save, **Then** the configuration persists and reloading shows the same
   selection.
3. **Given** an integration is later disconnected, **When** the admin reopens workflow
   configuration, **Then** any step configured against it is shown as broken/needs attention rather
   than silently vanishing or silently still claiming to run.
4. **Given** no configuration has ever been saved, **When** an incident moves through its lifecycle,
   **Then** it behaves exactly as it does today — an unconfigured org sees no change in behavior.

---

### User Story 2 - Reaching a stage automatically runs its configured read steps (Priority: P1)

Once a workflow is configured, it needs to actually run. When an incident transitions into a stage
that has configured read/query steps (and — if scoped — matches the incident's trigger source),
those steps execute automatically and their results are posted into the incident timeline as
findings, the same way a manual or agent-driven query result would be, with clear attribution to
"workflow step," not a human or the investigating agent.

**Why this priority**: This is what makes User Story 1's configuration real rather than inert
settings — without it, the feature is a form that does nothing. Read-only steps carry no
approval-gate risk (Principle V only binds state-changing actions), so this is safe to automate
fully.

**Independent Test**: With a Converge-stage Datadog step configured, moving a test incident into
Converge produces a timeline finding attributed to the workflow step, without any human or agent
action.

**Acceptance Scenarios**:

1. **Given** a Converge-stage step querying Datadog is configured, **When** an incident transitions
   into Converge, **Then** the query runs automatically and a finding appears on the timeline,
   attributed to "workflow" with the stage and step named.
2. **Given** a step is scoped to trigger source "PagerDuty", **When** an incident triggered via
   Datadog reaches that stage, **Then** the step does not run.
3. **Given** a configured step's integration query fails or times out, **When** the step runs,
   **Then** the failure is recorded on the timeline (not silently dropped) and does not block the
   incident's lifecycle from advancing.
4. **Given** multiple steps are configured on one stage, **When** the stage is reached, **Then**
   they run independently — one step's failure does not prevent the others from running.

---

### User Story 3 - A configured action step proposes, never executes unattended (Priority: P2)

An admin configures a Mitigate-stage step that would open a ticket or otherwise change state in a
connected system. Per the platform's binding human-in-the-loop principle, this can never fire
unattended: reaching that stage creates an approval-gated proposal — the same mechanism already
used for remediation actions — that a human must approve before anything is written to the external
system. If no ticketing-capable integration is connected, the step is visibly unavailable rather
than silently absent.

**Why this priority**: Materially riskier than User Story 2 (real external-system writes) and
depends on User Story 1's configuration surface distinguishing "query" steps from "action" steps —
correctly gated automation over the existing approval mechanism, not a new one.

**Honest scope note (added during planning, senior review S8)**: this platform has zero
ticketing-capable integrations today (FR-013 — Jira/Monday.com are separately tracked, not built
here). So what actually ships in this pass is the generic action-step *contract* — a real,
tested, approval-gated proposal path any ticketing adapter can plug into the moment one exists —
plus its honest unavailable/disabled state (AC4 below) in the settings UI. AC1–3 describe the
contract's behavior and are verified by unit/contract tests calling the proposal path directly,
not by an in-product click-through against a real ticketing integration, since none exists to
click through to yet.

**Independent Test**: `RemediationService.proposeAsSystem(...)` called directly with a
workflow-shaped input creates a pending, human-visible proposal attributed to the workflow (not a
human actor), and nothing is written to any external system regardless of approval, until a real
write adapter for that `actionType` exists.

**Acceptance Scenarios**:

1. **Given** a Mitigate-stage action step is configured, **When** an incident reaches Mitigate,
   **Then** a proposal is created and surfaced for human approval, attributed to the workflow step
   — no external write happens yet.
2. **Given** a human approves the proposal, **When** approval is granted, **Then** the action
   executes through the existing approval-gated execution path (today: the platform's existing
   simulation adapter, honestly labeled as simulated — see plan.md) and the outcome is recorded on
   the timeline.
3. **Given** a human never approves, **When** the incident continues past Mitigate, **Then** the
   proposal remains visible as pending — never silently expires into an unattended execution.
4. **Given** no ticketing-capable integration is connected to the org (true for every org today,
   per FR-013), **When** an admin opens the Mitigate stage's action-step configuration, **Then**
   the step type is shown as unavailable/needs-connection rather than offered as if it would work.

---

### User Story 4 - Reaching Landfall runs the org's closing steps (Priority: P2)

An admin wants an incident that reaches its final stage to automatically kick off closing work:
drafting a postmortem and folding what was learned into the org's Grandbo context lake. Landfall is
configured the same way as any other stage (Story 1's surface), but its available steps are the
platform's own closing actions rather than third-party integrations.

**Why this priority**: Directly named in the original ask and ties this feature to two things that
already exist in the platform (Scribe's postmortem drafting, feature 054's org memory) rather than
requiring new integration work — lower implementation risk than Story 3, but depends on Stories 1/2
existing first.

**Independent Test**: With the Landfall-stage postmortem prompt enabled, an incident reaching
Landfall surfaces its postmortem draft prominently, without a human having to know to go look for
it.

**Acceptance Scenarios** (revised during planning — the platform's postmortem draft is already
computed on demand, not something a step "creates"; see plan.md's Senior Design Review, finding
S7):

1. **Given** the Landfall stage has the postmortem prompt enabled, **When** an incident reaches
   Landfall, **Then** the UI surfaces/links the postmortem draft the platform's existing
   on-demand mechanism already computes — this step changes discovery, not generation; there is no
   new "draft created" event.
2. **Given** an incident reaches Landfall, **Then** the org's existing org-memory
   corroboration/extraction pipeline runs exactly as it already does today, regardless of any
   setting in this feature — this is stated as always-true informational text in the settings UI,
   not a configurable step, because this feature must not gain the ability to gate a pipeline it
   does not own (FR-012).

---

### User Story 5 - An admin manages workflow configuration through a real settings screen (Priority: P3)

Rather than editing raw configuration, the admin uses a dedicated screen under org settings: one
view per stage, each showing available steps as a checklist (enable/disable, pick trigger-source
scope), matching the platform's existing admin-settings visual language. Not a drag-and-drop
workflow builder — a structured form is sufficient for four fixed stages with a bounded step list.

**Why this priority**: Genuinely lowest risk/urgency — Story 1 already requires *some* interface to
be independently testable; this story is the difference between that interface and a fully
polished one, appropriate to refine last.

**Independent Test**: An admin can complete Story 1's full configuration flow through this screen
without needing API/curl access.

**Acceptance Scenarios**:

1. **Given** the org settings area, **When** an admin navigates to it, **Then** a "Workflows"
   destination is present alongside the existing settings sections (General, Members, Security,
   Billing — Memory and Integrations moved out of Settings into their own dedicated rail
   destinations in earlier features and are not part of this list; verified fresh against
   `OrgDashboardPage.tsx` during planning, corrected from an earlier draft of this spec).
2. **Given** the four-stage view, **When** an admin toggles a step, **Then** the change is saved
   immediately or via an explicit save action consistent with how other settings screens in this
   app already behave (matching existing UX convention, not inventing a new one).

---

### Edge Cases

- An incident that skips a stage entirely, or whose trigger source doesn't cleanly map to any
  configured scope — its unscoped (no trigger-source filter) steps for that stage still run;
  scoped steps that don't match simply don't fire, per User Story 2 AC2.
- Two incidents in the same org reaching the same stage concurrently — steps run per-incident,
  independently; no shared mutable state between them.
- An org disables/reconfigures a stage's steps while an incident is mid-stage — the incident that
  already started that stage's steps is not retroactively affected; only incidents that reach the
  stage after the change see the new configuration.
- A read step's integration is rate-limited or the org is over its query budget (if one exists) —
  treated as a failure per User Story 2 AC3, recorded, non-blocking.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST introduce a four-stage incident lifecycle concept — Triggered,
  Converge, Mitigate, Landfall — distinct from and additional to the existing free-string `status`.
- **FR-002**: An org MUST be able to configure, per stage, zero or more **query steps**, each
  naming one connected read-capable integration and an optional trigger-source scope.
- **FR-003**: An org MUST be able to configure, per stage, zero or more **action steps** (e.g. a
  ticketing action), each naming one connected action-capable integration and an optional
  trigger-source scope.
- **FR-004**: Workflow configuration MUST be tenant-level settings (not incident-timeline truth) —
  changing it MUST NOT rewrite or retroactively affect any incident's own history.
- **FR-005**: When an incident transitions into a stage, every configured query step for that
  stage whose trigger-source scope matches (or is unscoped) MUST run automatically, without any
  human or agent action.
- **FR-006**: A query step's result MUST be posted to the incident timeline as a finding,
  attributed to the workflow/stage/step, distinguishable from a human- or agent-originated finding.
- **FR-007**: A query step's failure MUST be recorded on the timeline and MUST NOT block the
  incident's lifecycle from advancing or block any other configured step from running.
- **FR-008**: When an incident transitions into a stage with a configured action step matching its
  trigger source, the system MUST create a human-approval-gated proposal using the platform's
  existing approval-gate mechanism — it MUST NOT execute the action unattended under any
  configuration.
- **FR-009**: An action step's proposal MUST remain pending indefinitely until a human approves or
  it is otherwise explicitly resolved — it MUST NOT auto-expire into execution.
- **FR-010**: An action step configured against an integration capability the org has not actually
  connected MUST be shown as unavailable in the configuration surface, not offered as functional.
- **FR-011**: The Landfall stage MUST support an enable-able step that triggers the platform's
  existing postmortem-drafting mechanism, and MUST NOT duplicate or reimplement that mechanism.
- **FR-012**: The Landfall stage MUST support an enable-able step that triggers the platform's
  existing org-memory extraction/corroboration pipeline promptly, and MUST NOT create a second,
  parallel path that writes org memory outside that pipeline's corroboration/quarantine rules.
- **FR-013**: This feature MUST NOT implement a Jira or Monday.com integration adapter — action
  steps are defined generically against any integration exposing a ticketing-shaped capability,
  and ship with zero built-in ticketing adapters. (Tracked separately: monday.com epics 3169243970
  Jira, 3169245654 Monday.com.)
- **FR-014**: An org with no workflow configuration saved MUST see identical incident behavior to
  today — this feature MUST be additive/opt-in, never a default-on behavior change.
- **FR-015**: A dedicated "Workflows" destination MUST exist in org settings, alongside the
  existing settings sections, for managing this configuration.

### Key Entities

- **Lifecycle stage**: One of four fixed values (Triggered, Converge, Mitigate, Landfall) an
  incident occupies over time, event-sourced and independent of `status`.
- **Workflow configuration**: Tenant-level settings — for each stage, an ordered list of steps
  (query or action), each naming an integration/capability and an optional trigger-source scope.
- **Workflow step run**: A record of one configured step actually executing for one incident —
  what ran, when, its outcome (finding posted / proposal created / failed), linking back to both
  the configuration that produced it and the incident timeline entry it produced.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can go from "no workflow configured" to "a working Converge-stage query step
  for a connected integration" in under 2 minutes through the settings screen.
- **SC-002**: 100% of configured query steps for a reached, matching stage produce a timeline entry
  (finding or recorded failure) — none silently no-op.
- **SC-003**: 0% of configured action steps ever write to an external system without a recorded
  human approval — verified by an automated test asserting no action-step code path can reach a
  write adapter without passing through the existing approval-gate check.
- **SC-004**: An org that never configures workflows sees 0 behavior change versus pre-feature
  incident handling.

## Assumptions

- **Read-capable vs action-capable integration classification**: reuses the existing `Capability`
  model (`telemetry`/`cloud`/`source-control` → queryable; anything with a write-capable adapter →
  action-capable) rather than inventing a new taxonomy — consistent with this session's separate
  integrations-nav-docs feature, which already established this same capability-shape grouping in
  the app UI.
- **Stage transitions are driven by existing signals, not reinvented**: "Triggered" begins at
  `incident.triggered` (already exists); "Landfall" is reached at the incident's existing terminal
  `status.changed` (resolved/closed) transition. "Converge" and "Mitigate" need an explicit
  transition trigger — the natural, minimal-new-surface choice is a human/agent-driven stage
  advance action (a lightweight state machine control, analogous to the existing Resolve/Reopen
  human controls from the war-room-review-fixes feature), not an attempt to auto-infer stage from
  agent activity. This is a scope decision recorded here, to be validated in planning against what
  a minimal, real state-machine control looks like.
- **No new approval mechanism**: action steps reuse the existing `libs/remediation`
  propose→approve→execute event-sourced pattern (feature 007) rather than building a parallel one.
- **No new agent-read mechanism**: query steps invoke the existing signals/plugin query surface
  (the same mechanism the investigator agent itself uses via `ctx.scope.capabilities`) rather than
  a new query pipeline.
- **Builder UI is a structured form, not a visual workflow builder**: four fixed stages with a
  bounded step list per stage does not need a drag-and-drop DAG editor — buy/build discipline
  (constitution Principle I) argues against building UI infrastructure a simple settings form
  already covers.
- **Jira/Monday.com connectors are explicitly out of scope**: see Scoping Note above.
