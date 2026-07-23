# Implementation Plan: Scribe Consolidation

**Branch**: `008-scribe-consolidation` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)

## Summary
Turn the consolidated incident timeline into a **postmortem draft** — summary, ranked root cause (004),
chronological key events, built widgets (005), per-participant sections (006 actor model), and the
remediation ledger (007) — as a **pure projection**, read-only, reconstructable. A human can save a
draft snapshot (`scribe.postmortem.drafted`). No external publish (that's 009).

Approach mirrors 006/007: a pure-TS lib **`libs/scribe`** with `buildPostmortem(events)` (jest-testable,
the gate) + a thin core-api **`ScribeModule`** (GET draft / POST save) over `IncidentsService`, and a
minimal web **Postmortem** panel.

## Constitution Check
- **I** no new infra (pure projection over the timeline). **PASS.**
- **II** read-only; tenant/incident-scoped via existing guards; untrusted content is data. **PASS.**
- **III** stateless projection. **PASS.**
- **IV** draft is a fold of the event log; a saved snapshot is itself an event. **PASS.**
- **V** read-only, propose/draft-only — no action, no publish. **PASS.**
- **VI** `libs/scribe` + core-api `ScribeModule` + web. **PASS.**
- **VII** `buildPostmortem` has a jest spec incl. no-fabrication + no-leakage + failed-remediation-shown.
  **PASS.**

**No violations.** Also the right moment to close the **standing integration-test gap** — but that
remains a follow-up; the gate here stays unit + typecheck.

## Project Structure
```text
libs/scribe/                       # NEW pure-TS lib (gate-testable)
├── src/{index,types,postmortem}.ts
├── test/postmortem.spec.ts
└── project.json · package.json · tsconfig(.lib|.spec).json · jest.config.ts
apps/core-api/src/scribe/          # NEW ScribeModule
├── scribe.controller.ts           # GET postmortem · POST postmortem (save snapshot)
├── scribe.service.ts              # project draft from the timeline; append scribe.postmortem.drafted
└── scribe.module.ts               # imports IncidentsModule
apps/core-api/src/app.module.ts    # register ScribeModule
apps/web/src/warroom/WarRoom.tsx   # a Postmortem panel (fetch + render the draft)
tsconfig.base.json                 # add @landfall/scribe path
```
**Structure Decision**: pure-TS projection lib (the value + the gate) + thin Nest module + minimal web.

## Complexity Tracking
> No Constitution Check violations — section intentionally empty.
