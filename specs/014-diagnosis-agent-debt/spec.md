# Feature Specification: Diagnosis-Agent Debt

**Branch**: `014-diagnosis-agent-debt` | **Created**: 2026-07-23 | **Status**: In progress (inc 1 shipped)
**Input**: Finish feature 004's deferred tasks — the diagnosis agent shipped as a live demo without its
full test suite + some wiring.

## User Scenarios
### US1 — Trustworthy agent contracts (P1) — DONE
Agent tool inputs / widget request / `agent.*` events are schema-validated at the boundary.
**Acceptance**: Zod schemas in `@landfall/contracts`; contracts has a real jest gate (7 tests).
### US2 — Autonomous start (P2)
The agent starts on incident-opened (not only a manual button), propose-only, scope from connected plugins.
### US3 — Full agent test suite (P2)
codegen-adapter, hypothesis (confidence+evidence), ZERO external write assertion, injection eval variant
+ regression. (Scope/provenance/injection guards already done via node --test in a prior PR.)
### US4 — Operator visibility (P3)
Web trust-score badge + agent chat/hypothesis rendering; cassette recording; agent-run observability.

## Requirements
- FR-001 (done): agent contracts schemas + a contracts gate. FR-002: auto-start on incident-opened.
- FR-003: codegen-adapter/hypothesis/zero-write tests. FR-004: injection eval variant + regression.
- FR-005: web trust-score + chat. FR-006: cassette + observability. FR-007: wire the 013 planner→render.
- Guardrails: propose-only, capability-scoped, RAW never normalized, sandbox intact; ESM lib → node --test.

## Success Criteria
- SC-001 (met): agent I/O schema-validated in the gate. SC-002: agent auto-starts within the incident flow.
- SC-003: 0 external writes across the agent suite. SC-004: injection regression fails loudly on any escape.

## Status
inc 1 (agent contracts schemas + contracts jest gate) — MERGED PR #53. Increments 2+ open (see tasks).
