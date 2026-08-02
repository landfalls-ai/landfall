# Specification Quality Checklist: Scale Hardening — Rolled-Up Projections

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-02
**Feature**: [spec.md](../spec.md) — GitHub issue #122

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) in spec.md — table shapes, cursor
      encoding and query plans live in data-model.md / contracts, where they belong
- [x] Focused on user value and business needs (dashboard that opens at the same speed after a year;
      paging that never skips or repeats)
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain — six ambiguities resolved as informed decisions in the
      Clarifications section, each with its rejected alternative recorded in research.md
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (SC-001 says "touches 0 timeline event rows", not "run
      `ALTER TABLE … RENAME`" — the technique is in research §5 and tasks T018)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified — including the ones that only appear at scale (concurrent appends,
      late-arriving exclusion markers, a cursor held across a long gap)
- [x] Scope is clearly bounded, with the excluded neighbours **named** rather than left silent (spec
      §"Out of scope": the append-side refold, unbounded timeline reads, SQL aggregation, metrics
      time-range filtering, pagination elsewhere)
- [x] Dependencies and assumptions identified — notably the "exactly one consumer of the listing
      endpoint" assumption, which is load-bearing for the response-shape change and is re-verified at
      implementation time (T001) rather than trusted

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification
- [x] Every success criterion (SC-001…SC-010) maps to at least one task (tasks.md coverage table)
- [x] The issue's own acceptance checklist is fully covered:
      - *Metrics served from a rolled-up projection, not a full fold* → FR-001/FR-004, T015, SC-001
      - *Projection rebuildable from the timeline (replay-safe)* → FR-009…FR-014, T024/T026, SC-004
      - *Incident listing paginated, with a stable cursor* → FR-015…FR-022, T029–T032, SC-006
      - *Benchmark showing constant-ish read cost as event count grows* → discharged **structurally**
        (T018/SC-001: the read answers correctly with the events table renamed away) plus recorded
        timings (T042/quickstart §5). Deliberately **not** a timing assertion in CI — see Notes.

## Notes

- **One deliberate reading of intent over literal wording.** The issue asks for "a benchmark showing
  constant-ish read cost as event count grows". A wall-clock benchmark in CI would be flaky on shared
  runners and would prove a correlation rather than the claim. The claim is structural — *the metrics
  read does not read the event table* — so that is what is asserted, and the timings are recorded
  alongside as evidence. This is a stronger test than the one asked for, not a weaker one, but it is a
  reading of intent and is flagged as such.
- **Principle IV is the principle most at risk here** (a derived store that could drift into being a
  second source of truth). It is pinned by three mechanisms rather than by intent: `last_seq` on every
  row, a rebuild-equivalence test, and a consistency check. If a reviewer reads only one part of this
  spec, it should be US3.
- **One user-visible behaviour change** is accepted deliberately and recorded in the spec's Assumptions:
  the incident listing's ordering moves from creation-time descending to incident-number descending.
  They agree in practice, and only the latter is a total order — which a stable cursor requires.
- **The UI change is inside the feature, not a follow-up** (FR-023/SC-009). Shipping pagination without
  a way to reach page two would be a data-hiding regression dressed as an optimisation.
- No escalation to `state.json.blockedOn` was required: none of the six clarifications is a high-impact
  design fork without a reasonable default.
