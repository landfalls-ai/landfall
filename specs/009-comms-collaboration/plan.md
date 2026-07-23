# Implementation Plan: Comms Collaboration

**Branch**: `009-comms-collaboration` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)

## Summary
Draft stakeholder status updates + milestone mirror messages from incident state, and send them only
through a **draft → human approval (version-bound) → send-at-most-once** gate — reusing feature 007's
proven approval machinery. Outbound is the ONLY egress, so it is approval-gated + audited; the only
registered adapter is **dry-run/simulation** (no real Slack/Teams). Inbound replies may surface as
read-only timeline context. Pure-TS **`libs/comms`** (formatters + send-gate + simulation adapter,
jest-tested = the gate) + thin core-api **`CommsModule`** + a web **Comms** panel.

## Constitution Check
- **I** no new infra (projection + a port). **PASS.**
- **II** outbound segregated + credential-proxied + tenant/incident-scoped; untrusted content is data. **PASS.**
- **III** stateless projection. **PASS.**
- **IV** draft/approval/send/failure event-sourced + reconstructable. **PASS.**
- **V** nothing auto-publishes: human approval required before any send; agent cannot approve. **PASS.**
- **VI** libs/comms + core-api CommsModule + web. **PASS.**
- **VII** send-gate + formatters have a jest spec incl. no-send-without-approval, at-most-once, version
  binding, no-adapter, simulation-only. **PASS.**

**No violations.** Guardrail: real channel credentials are a human-gated step — the loop stays on the
simulation adapter (STOP + blockedOn if a step required real egress creds).

## Project Structure
```text
libs/comms/                        # NEW pure-TS lib (gate-testable)
├── src/{index,types,format,gate,adapter,simulation-adapter}.ts
├── test/comms.spec.ts
└── project.json · package.json · tsconfig(.lib|.spec).json · jest.config.ts
apps/core-api/src/comms/           # NEW CommsModule
├── comms.controller.ts            # draft (status/milestone) · approve · send · inbound
├── comms.service.ts               # project draft; gated send via simulation adapter; event-source
└── comms.module.ts
apps/core-api/src/app.module.ts    # register CommsModule
apps/web/src/warroom/WarRoom.tsx   # a Comms panel (draft + approve&send, simulated)
tsconfig.base.json                 # add @landfall/comms path
```
**Structure Decision**: pure-TS lib (formatters + gate = value + gate) + thin Nest module + minimal web;
the send-gate mirrors 007 so both egress paths share one proven pattern.

## Complexity Tracking
> No Constitution Check violations — section intentionally empty.
