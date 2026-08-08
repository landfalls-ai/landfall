# Phase 0 Research: On-call room surface — now / next / handoff warning

No `NEEDS CLARIFICATION` markers exist in this feature's Technical Context —
every open question below was resolved from an existing, already-shipped
precedent in this repository rather than left ambiguous.

## R1: New timeline event types vs. reusing `oncall.resolved`

**Decision**: Add two new event types, `oncall.schedule.resolved` and
`oncall.handoff.occurred`, rather than overloading the existing
`oncall.resolved` event.

**Rationale**: `oncall.resolved` (feature 028) has a fixed, already-consumed
shape keyed to a `readOnCall` query (`escalationPolicyIds`/`serviceIds` →
flat responder list). A schedule resolution is a structurally different
query (`scheduleIds` + a time window → per-schedule current/next shift with
boundaries) and a different consumer (`roster.ts`'s `rosterHistory()` already
has callers — `getRoster()`, `pageResponders()` — that assume the flat-roster
shape; silently widening its payload risks a consumer misreading a schedule
payload as a roster). A handoff is an even more different kind of fact — a
point-in-time occurrence, not a resolution snapshot — and per spec FR-004/
FR-009 needs its own idempotency key and provenance shape. Two new,
narrowly-scoped event types keep every existing `oncall.*` consumer
untouched (mirrors this repo's consistent "new event type over overloaded
payload" convention — see feature 048's `voice.segment` + `utteranceId`
addition vs. feature 051's brand-new `voice.recording_expired` for the
comparable "is this really new" judgment call).

**Alternatives considered**:
- *Add optional fields to `oncall.resolved`*: rejected — conflates two
  different queries/shapes in one event type, and `roster.ts`'s fold would
  need a branch to distinguish "this resolution has schedule data" from a
  plain roster read, adding a distinction that a second event type expresses
  for free at the type level.
- *One combined `oncall.schedule.handoff` event for both resolution and
  handoff*: rejected — a resolution can happen many times with no handoff
  ever occurring (repeated room views), while a handoff is a discrete
  boundary-crossing fact; conflating them would make "was there ever a
  handoff" a query over resolution payloads instead of a direct filter over
  one event type, the same anti-pattern `roster.ts`'s header already warns
  against ("latest wins... every earlier resolution is retained... NEVER a
  fabricated responder").

## R2: Handoff detection — stateless sweep vs. in-memory timer

**Decision**: A periodic, idempotent sweep (NestJS interval provider) that,
on each tick, re-derives from the timeline + the latest schedule resolution
whether a warned boundary has been crossed for each open incident with a
linked schedule, and appends `oncall.handoff.occurred` exactly once per
boundary.

**Rationale**: Landfall runs multiple stateless replicas (Principle III); an
in-memory `setTimeout`/timer keyed to one incident would not survive a
restart or be visible to a different replica, and two replicas each running
their own timer for the same incident would race to append duplicate
handoff events — the exact bug class `libs/edge-consolidation`/`libs/oncall`
already design around. Sibling story #210 (escalation timer) already
committed to the same sweep pattern for a structurally identical problem
("has an unanswered page's timeout window elapsed") and its own spec
explicitly documents deriving state "from the timeline on sweep — no
in-memory-only state" as a hard constraint. Reusing that same shape here
keeps the mental model — and, if useful later, potentially the underlying
scheduling primitive — consistent across both features.

**Alternatives considered**:
- *Compute the handoff warning/occurrence purely client-side (web) from the
  already-resolved schedule's `endsAt` timestamp*: rejected for the
  **occurrence** half — a client-side countdown can show the warning
  (Story 2 Scenario 1/2 are legitimately just "is `now` within
  `endsAt - window`?", computed at render time, no server sweep needed for
  the warning banner itself) but CANNOT be the source of the durable
  `oncall.handoff.occurred` timeline event (spec FR-004), because no client
  is guaranteed to be watching at the exact crossing moment and a browser
  tab is not a reliable, auditable actor for an event-sourced fact. The plan
  therefore uses the client-computed countdown for the live warning
  countdown display, but the server-side sweep is what appends the durable
  event — the two are complementary, not alternatives to each other.
- *A Redis-backed distributed timer/lock*: rejected — no new infrastructure
  needed when the timeline itself already gives every replica the same
  answer; adding a distributed timer store for one feature would be exactly
  the kind of infra-plumbing Principle I asks to avoid building.

## R3: Room widget shape — reuse an existing body type vs. a new one

**Decision**: Add a new, small `OnCallBody` render function
(`apps/web/src/widgets/bodies.tsx`) and a matching `w-oncall` widget-plan
composer (`libs/dashboard-engine/src/widget-plan/oncall-widget.ts`), rather
than reusing `StatBody` or `TableBody`.

**Rationale**: The existing body types don't fit the required shape without
distortion. `StatBody` renders one numeric value + trend — on-call needs two
named people plus an optional warning banner, not a number. `TableBody`
could technically show "Current / Next" as two rows, but it has no concept
of a banner/alert state for the handoff warning (spec FR-003's "primary
hands off in NN minutes" is a distinct visual treatment, not a table cell),
and would need ad hoc styling hacks to carry initials-as-avatar formatting
consistent with feature-024's identity display elsewhere in the room. This
mirrors the precedent already set by `error-budget-widget.ts`'s own header
comment: it composes existing `stat` widgets because a burn-rate number
*does* fit that shape; on-call names + a conditional warning banner do not,
so a purpose-built small component is the honest right-sized choice, not
over-engineering — it is the same amount of new code a forced-fit into
`TableBody` would have needed anyway, just legible instead of hacky.

**Alternatives considered**:
- *Reuse `TableBody` with a synthetic "warning" row*: rejected — see above;
  produces an unstyled, easily-missed warning inline with the rest of a
  table's copy, undermining spec FR-003's intent that the warning be
  visible.
- *A dedicated side-menu panel (feature 031's left-edge collapsible menu)
  instead of a canvas widget*: rejected — the on-call surface is
  incident-scoped, ephemeral, generated content exactly like every other
  canvas widget (`w-status`, `w-remediation`, `w-error-budget`); the side
  menu (031) is reserved for stable, always-present chrome (nav, profile),
  not per-incident agent-surfaced facts. A canvas widget is also what lets
  this reuse the entire existing generic widget host with zero new
  layout/collapse/persist code.

## R4: Building against story #212 before it has merged

**Decision**: Treat `PagerDutyIntegrationAdapter.readSchedules()` (story
#212, `specs/058-pd-schedules-escalation/`, branch
`058-pd-schedules-escalation`, not yet merged to `dev`) as a fixed, already-
designed interface to code and test against, using the exact input/output
shapes recorded in that spec's `data-model.md` (`ScheduleQuery` →
`ScheduleReadResult`). This feature's tasks that call `readSchedules()`
directly are `[BLOCKED]` on #212 landing first (mirrored explicitly in
tasks.md); every other task (the pure folds, the widget composer, the brief
fields, the sweep's boundary-decision logic) takes an already-resolved
`ScheduleResolution` as input and has zero dependency on #212's landing
order, so the majority of this feature's tasks can proceed in parallel with
#212's own implementation.

**Rationale**: This is the same shape of dependency sibling story #210
already recorded against the same story #212 (see #210's own spec-drafted
comment: "4 of 31 tasks... are `[BLOCKED]`" on #211/#212) — a proven,
low-risk pattern in this pipeline rather than a novel risk. Re-specifying
`readSchedules()` here would duplicate #212's already-completed design work
and risk drifting from it.

**Alternatives considered**:
- *Block this entire story on #212 merging first*: rejected — most of this
  feature's value (the pure fold, the widget, the brief fields, the sweep's
  decision logic) is independently testable against a fixture/mock
  `ScheduleReadResult` today, exactly as #212's own plan.md anticipates
  ("every test injects a fake client"); blocking unnecessarily slows
  delivery of testable, mergeable slices.
