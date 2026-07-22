# Implementation Plan: Remediation Execution

**Branch**: `007-remediation-execution` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)

## Summary

A single, **approval-gated executor** for remediation, usable from **both** the war room and a
participant's edge agent — both paths funnel through the same gate + write-adapter boundary + audit.
Flow: **propose → dry-run preview → explicit human approval (bound to the proposal version) → execute
at-most-once via a write-adapter port → record result**, all event-sourced on the shared timeline with
the 006 actor model (proposer / approver / executor). **No real production writes**: the only registered
adapter is a **dry-run/simulation adapter** (LocalStack harness); write tools are segregated from read
and never under agent control.

Approach: a pure-TS lib **`libs/remediation`** holds the **state machine + the execution guard**
(`canExecute` = requires a human approval bound to the current proposal version, at-most-once) + event
builders + the `WriteAdapter` port + a deterministic `SimulationWriteAdapter` — all jest-testable (the
gate). A core-api **`RemediationModule`** exposes propose/approve/execute, enforces the guard, calls the
registered adapter, and event-sources every transition via `IncidentsService`. The web wires the
existing proposal card's **Approve** button to the approve→execute flow.

## Constitution Check

- **I — Buy/adopt**: no new infra; reuses timeline, authz, the 002 simulation harness. **PASS.**
- **II — Security & isolation**: write adapter is read/write-separated, credential-proxied,
  tenant/incident-scoped; untrusted content cannot remove the gate, widen scope, or pick an adapter.
  **PASS.**
- **III — Scale/stateless**: executor is stateless; state is a timeline projection. **PASS.**
- **IV — Event-sourced + provenance**: proposed/approved/executing/executed/failed are timeline events
  with actor + provenance; reconstructable. **PASS.**
- **V — Human-in-the-loop (CRITICAL here)**: execution REQUIRES an explicit human approval event;
  agents may only propose; approver actorType MUST be human; default is dry-run. **PASS — this feature
  is the enforcement of V, not an exception to it.**
- **VI — Monorepo/NestJS**: `libs/remediation` + core-api `RemediationModule` + web. **PASS.**
- **VII — Spec-driven + tests as gates**: the guard + state machine + simulation adapter have a jest
  spec incl. the no-execute-without-approval, agent-cannot-approve, at-most-once, version-binding, and
  no-adapter regressions. **PASS.**

**No violations.** Guardrail for the autopilot: if any step required weakening the gate, the credential
proxy, tenant isolation, the sandbox, OR wiring real production write credentials → STOP + `blockedOn`.
This plan stays entirely within dry-run/simulation, so it proceeds.

## Project Structure

```text
libs/remediation/                         # NEW pure-TS lib (gate-testable)
├── src/{index,types,state-machine,guard,events,adapter,simulation-adapter}.ts
├── test/remediation.spec.ts
└── project.json · package.json · tsconfig(.lib|.spec).json · jest.config.ts
apps/core-api/src/remediation/            # NEW RemediationModule
├── remediation.controller.ts            # propose / approve / execute / list (per contract)
├── remediation.service.ts               # enforce guard → call adapter → event-source
└── remediation.module.ts                # imports IncidentsModule; registers SimulationWriteAdapter
apps/core-api/src/app.module.ts           # register RemediationModule
apps/web/src/warroom/WarRoom.tsx          # wire Approve → approve+execute; show executed/failed result
tsconfig.base.json                        # add @landfall/remediation path
```

**Structure Decision**: pure-TS state-machine/guard lib (the safety-critical core, exhaustively
unit-tested) + a thin NestJS module that composes it with the timeline + a dry-run adapter. Real write
adapters are a later, creds-gated increment behind the same `WriteAdapter` port.

## Complexity Tracking
> No Constitution Check violations — section intentionally empty.
