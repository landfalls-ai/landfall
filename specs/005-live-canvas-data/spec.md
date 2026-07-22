# Feature Specification: Live Canvas Data

**Feature Branch**: `005-live-canvas-data`
**Created**: 2026-07-23
**Status**: Draft
**Input**: User description: "Close the 004↔003 loop so the war-room canvas shows REAL, EXECUTED, live-refreshing data instead of representative series. When the Diagnosis Agent calls add_widget, the widget is realized through the feature-003 dashboard engine (codegen → validate → sign → sandbox-execute against feature-002 credential-proxied plugins), the executed output appears on the canvas, failed widgets self-debug or surface their error, and the canvas refreshes live. Every widget lifecycle step is event-sourced with actor + provenance."

## Clarifications

### Session 2026-07-23

- Q: Default live-refresh cadence for rendered widgets? → A: **15 seconds**, per-incident configurable;
  chosen as a responsive-but-cheap default for an active room (fast enough to feel live, slow enough to
  avoid hammering the credential-proxied sources). (Refines FR-007, SC-005.)
- Q: Self-debug/repair attempt limit for a non-rendering widget? → A: **Reuse feature-003's existing
  bounded limit as-is** (do not redefine here); this feature only guarantees the loop is *invoked* on
  the live path. (Refines FR-005, US2.)
- Q: What counts as a "relevant new incident event" that triggers an off-interval refresh? → A: A new
  timeline event that changes the incident's active time window or adds/updates a data source the widget
  depends on; unrelated events (e.g. chat) do NOT force a refresh. (Refines FR-007.)
- Q: When resolution returns no data vs. errors, how is the widget shown? → A: **No data** → an empty
  but valid rendered widget (labeled "no data for window"); **error/unresolvable** → the failed state of
  US2/FR-006. The two are visually distinct and neither fabricates values. (Refines FR-006, US2 AS3.)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Agent-requested widget renders REAL executed data (Priority: P1)

During an incident, a war-room participant watches the Diagnosis Agent investigate. When the agent
decides a chart or stat is worth showing, it requests a widget. Instead of a hand-authored placeholder
series, the participant sees a widget whose numbers are the **actual values** the engine resolved from
the connected telemetry sources for this incident — the same numbers the agent reasoned over.

**Why this priority**: This is the core promise of the feature and the whole product's credibility
bet: the canvas must show *real* incident data, not a representative mock. Without this the room's
dashboard is theater. It is the minimum viable slice — one agent, one widget, genuinely live.

**Independent Test**: Run the canonical CloudFront-5xx scenario end to end. Trigger the agent, let it
request one metric widget, and assert that the widget's rendered values equal the values returned by
the read-only telemetry plugin for that query and window (not a fixed placeholder), and that the
widget only becomes visible after it has been validated and executed.

**Acceptance Scenarios**:

1. **Given** an open incident with the agent investigating, **When** the agent requests a metric
   widget for a query it just ran, **Then** the widget that appears on the canvas displays the executed
   result of that query (values sourced from the read-only telemetry plugin), not a placeholder series.
2. **Given** a requested widget, **When** it has been requested but not yet validated and executed,
   **Then** it does not appear on the canvas as if it held real data (it may show a pending/loading
   state), and it only renders values once execution succeeds.
3. **Given** a widget whose underlying query returns data, **When** the participant inspects the
   widget's evidence, **Then** they can trace it back to the specific query and window that produced it.

---

### User Story 2 - Failed widgets self-correct or surface an honest error (Priority: P2)

When the agent's requested widget cannot be produced — the generated code fails validation, fails to
execute, or the data cannot be resolved — the system must attempt to fix it automatically a bounded
number of times, and if it still cannot render, show the widget in a clearly failed state with the
reason. It must never fill the gap with fabricated or placeholder numbers presented as real.

**Why this priority**: Trust. A dashboard that silently shows fake data when the real path breaks is
worse than one that admits failure. This makes the "real data or honest failure" guarantee hold under
adverse conditions. It builds directly on US1 and is independently testable.

**Independent Test**: Inject a widget request that produces non-rendering code (or an unresolvable
query), and assert the system retries up to the bounded limit, then surfaces a failed widget carrying
the error, with no fabricated values shown and no crash of the room.

**Acceptance Scenarios**:

1. **Given** a requested widget whose first generated version fails to render, **When** the engine's
   self-debug attempts run, **Then** a corrected version that renders is produced within the bounded
   attempt limit and shows real executed data.
2. **Given** a requested widget that still cannot be produced after the bounded attempts, **When** the
   attempts are exhausted, **Then** the widget is shown as failed with a human-readable error and no
   fabricated data, and the rest of the canvas remains functional.
3. **Given** a widget whose data source is temporarily unavailable, **When** resolution fails, **Then**
   the widget surfaces a data-unavailable state rather than stale-but-unlabeled or invented values.

---

### User Story 3 - The canvas stays live as the incident evolves (Priority: P3)

An incident is not a snapshot. As new telemetry arrives and the situation changes, the widgets on the
canvas update on their own so the room always reflects current reality, without a participant manually
re-running anything. Each refresh is a real re-resolution of the data through the same guarded path.

**Why this priority**: Delivers the "situation room" feel and keeps decisions grounded in current
data, but the room is already valuable with US1+US2 at a point-in-time; live refresh is the enhancement
that makes it a *live* canvas. Independently testable on top of US1.

**Independent Test**: With a widget rendered from real data, advance the scenario so the underlying
series changes, wait one refresh interval, and assert the widget's displayed values update to the new
resolved values through the same read-only path — and that a viewer only ever sees data they are
permitted to see.

**Acceptance Scenarios**:

1. **Given** a rendered widget, **When** the refresh interval elapses (or a relevant new incident event
   arrives), **Then** the widget re-resolves its data and updates its displayed values without manual
   action.
2. **Given** the underlying data has not changed, **When** a refresh occurs, **Then** the widget shows
   the same values (no spurious churn) and the refresh does not degrade room responsiveness.
3. **Given** two viewers with different data-access permissions, **When** the same widget refreshes,
   **Then** each viewer only sees data permitted for them (no widening of scope on refresh).

---

### Edge Cases

- **A widget requests data outside the incident's scope.** The request must be denied by the data
  boundary; the widget fails closed (no data), never widening scope to satisfy the request.
- **Telemetry content tries to steer the widget** (untrusted data contains instructions). Data is
  treated strictly as data; it cannot cause a wider query, a different source, or any write.
- **The generated widget code attempts a disallowed import or a write.** Rejected at validation; the
  widget never executes.
- **A refresh overlaps a still-running refresh.** Refreshes for the same widget do not stack up or race
  to inconsistent state; the latest resolved result wins and is applied atomically.
- **Execution exceeds its time or memory bound.** The execution is stopped and the widget is marked
  failed with a timeout/limit reason, not left hanging.
- **The agent requests many widgets rapidly.** The system remains responsive; widget production is
  ordered/queued so the timeline and canvas stay consistent.
- **A viewer opens the room after several widgets already exist.** They see the current executed state
  of every widget (reconstructed from the incident timeline), not a blank canvas.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: When the Diagnosis Agent requests a widget, the system MUST realize it by generating
  widget code, validating it against the allowed-capability boundary and the widget data contract,
  signing it into the widget registry, and executing it in the isolated server-side sandbox — the same
  validated build+execute pipeline used by the dashboard engine — before it is shown as holding data.
- **FR-002**: Widget data MUST be resolved on demand at execution time through the read-only,
  credential-proxied telemetry access layer; widgets MUST NOT hold pre-baked or hand-authored data
  values in place of executed results.
- **FR-003**: The values displayed on the canvas for a widget MUST be the executed output of that
  widget (conforming to the typed widget data contract), and MUST equal the data returned by the
  underlying read-only query for the widget's scope and window.
- **FR-004**: A requested widget that has not yet been validated and executed MUST NOT be presented as
  containing real data; it MUST show a pending/loading state until execution succeeds or fails.
- **FR-005**: When a widget fails to validate, execute, or render, the system MUST invoke the engine's
  bounded self-debug/repair loop; upon success it renders real executed data.
- **FR-006**: When self-debug attempts are exhausted without a rendering widget, the system MUST surface
  the widget in a failed state carrying a human-readable error, MUST NOT display fabricated or
  placeholder values as if real, and MUST keep the rest of the room functional.
- **FR-007**: The canvas MUST refresh live: each rendered widget MUST re-resolve its data on a
  configurable interval and/or in response to relevant new incident events, through the same read-only
  guarded path, and update its displayed values without manual participant action.
- **FR-008**: Every widget lifecycle transition — requested, code-generated, validated, signed,
  executed, rendered, refreshed, failed — MUST be appended to the incident timeline as an event with
  the acting party (agent identity) and provenance (the query/window/source that produced the data).
- **FR-009**: The current state of the canvas (all widgets and their latest executed results) MUST be
  reconstructable from the incident timeline, so a participant joining late sees the same live canvas.
- **FR-010**: Data read by widgets MUST be treated as untrusted and read-only; nothing the agent
  requests nor anything a widget or the telemetry content emits may widen the data scope, change the
  data source, or reach any state-changing/write path.
- **FR-011**: Data access on every resolution and every refresh MUST be enforced per viewer, so a
  viewer only ever receives data they are permitted to see, including on live refresh.
- **FR-012**: Widget execution MUST be bounded in time and memory; exceeding a bound MUST stop execution
  and mark the widget failed with the reason, never hang the room.
- **FR-013**: The whole loop MUST be exercisable deterministically by the canonical CloudFront-5xx
  scenario, serving as an automated eval/regression that asserts real (not representative) data end to
  end.
- **FR-014**: Concurrent or overlapping refreshes of the same widget MUST resolve to a single
  consistent latest result applied atomically (no stacking, no torn state).

### Key Entities *(include if feature involves data)*

- **Widget (canvas item)**: An agent-requested visualization. Attributes: identity, kind
  (chart/stat/table/…), title, its source query/window (provenance), lifecycle status
  (pending/validated/executed/rendered/refreshing/failed), last executed result, last-refreshed time,
  and last error (if failed). Belongs to exactly one incident.
- **Widget Data Result**: The typed, contract-conforming output of executing a widget (e.g., a series
  or scalar values) plus the provenance of what produced it and when. Never hand-authored.
- **Widget Lifecycle Event**: A timeline entry recording one transition of a widget (with actor +
  provenance), the source of truth from which canvas state is projected.
- **Data Resolution Request**: An on-demand, scope-bounded, per-viewer-enforced read against the
  telemetry access layer that produces a Widget Data Result; read-only by construction.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In the canonical scenario, 100% of widgets that appear on the canvas as holding data
  display values equal to the executed result of their underlying read-only query — 0% show
  hand-authored/representative series.
- **SC-002**: 100% of widget requests that ultimately render pass through validate + execute first; no
  widget is ever shown as holding real data without having been validated and executed.
- **SC-003**: For widgets whose first generated version fails, the bounded self-debug loop yields a
  rendering widget in the large majority of cases; when it cannot, 100% of those are shown as an honest
  failed state and 0% display fabricated values as real.
- **SC-004**: A participant who joins after widgets exist sees the identical current canvas state as
  existing participants (reconstructed from the timeline) within a few seconds of joining.
- **SC-005**: Rendered widgets reflect changes in underlying data within one configured refresh
  interval, without any manual action, and refresh does not perceptibly degrade room responsiveness.
- **SC-006**: 100% of widget lifecycle transitions are present on the incident timeline with actor and
  data provenance, such that any displayed number can be traced to the query/window/source that
  produced it.
- **SC-007**: Zero data-scope escapes: no widget request or telemetry content can cause a read outside
  the incident's permitted scope or reach any write path, verified by the security regression.

## Assumptions

- Features 002 (read-only credential-proxied telemetry plugins + canonical CloudFront-5xx scenario),
  003 (dashboard engine: codegen → validate → sign → sandboxed execute + self-debug + typed widget data
  contracts), and 004 (Diagnosis Agent with its add_widget request) are implemented and available to
  build on; this feature wires them together rather than reinventing them.
- The dashboard engine's existing self-debug loop and its bounded attempt limit are reused as-is; this
  feature does not redefine the repair strategy, only ensures it is invoked on the live path.
- The incident timeline (event-sourced) from feature 001/002 is the system of record for canvas state;
  no new parallel store of canvas state is introduced.
- A default refresh interval is chosen as a reasonable operational default and is configurable; exact
  cadence is an operational detail, not a scope decision.
- Per-viewer data-access enforcement reuses the existing authorization/credential-proxy boundary; this
  feature does not introduce a new permission model.
- Scope is strictly the single Diagnosis Agent's canvas. Multi-participant presence and multiple edge
  agents (006), remediation execution (007), the scribe/postmortem (008), and the comms mirror (009)
  are explicitly out of scope.
