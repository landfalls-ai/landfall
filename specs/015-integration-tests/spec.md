# Feature Specification: Integration Tests (005–014)

**Branch**: `015-integration-tests` | **Created**: 2026-07-23 | **Status**: In progress
**Input**: Close the standing gap — the merge gate has been unit + typecheck only; the HTTP wiring of
features 005–014 was never run against a booted stack. Add booted-Nest (Testcontainers) integration
tests, and fold in the 014 items that need a live stack (auto-start on incident-opened, injection eval,
observability).

## User Scenarios
### US1 — Edge consolidation end-to-end (P1)
Boot the stack; a member joins with two edge agents, each contributes; assert presence + "who's doing
what" summary + the shared timeline attribute both (humanActorId + agentInstanceId); an unknown instance
is rejected. (edge-consolidation.integration-spec.ts.)
### US2 — Remediation + comms + scribe flows (P2)
Integration coverage for the approval-gated remediation (propose→approve→execute via the LocalStack
adapter), comms draft→approve→send (simulated), and the postmortem projection.
### US3 — Auto-start the diagnosis agent on incident-opened (P2, folded from 014 T018)
When a trigger opens an incident, the agent run starts automatically (propose-only); assert via a booted
integration test.

## Requirements
- FR-001: booted-Nest integration tests (Testcontainers: Postgres/NATS/OpenFGA/MailHog + LocalStack)
  covering the edge/*, remediation, comms, and scribe flows.
- FR-002: fix any correctness bugs surfaced (e.g. the stale `@situ/*` imports in an integration spec).
- FR-003: auto-start the diagnosis run on incident-opened (folded 014 T018) + assert it.
- FR-004: run via `core-api:test:integration` (NOT the unit merge gate); CI hosts them.

## Success Criteria
- SC-001: edge consolidation integration test passes on a booted stack.
- SC-002: 0 stale `@situ/*` references remain in integration specs.
- SC-003: remediation/comms/scribe flows have at least one booted integration assertion each.

## Assumptions
- Integration tests run under `core-api:test:integration` (Testcontainers) — they do NOT gate merges
  (the green gate stays unit + typecheck); CI/local runs them. Docker required.
- Folds in the 014 live-stack items (auto-start, injection eval variant, observability); 014's
  unit-testable debt (contracts, guards, zero-write, codegen, planner-wire) is already done.
