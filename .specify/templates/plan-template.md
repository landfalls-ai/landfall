# Implementation Plan: [FEATURE]

**Branch**: `[###-feature-name]` | **Date**: [DATE] | **Spec**: [link]
**Input**: Feature specification from `/specs/[###-feature-name]/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

[Extract from feature spec: primary requirement + technical approach from research]

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: [e.g., Python 3.11, Swift 5.9, Rust 1.75 or NEEDS CLARIFICATION]  
**Primary Dependencies**: [e.g., FastAPI, UIKit, LLVM or NEEDS CLARIFICATION]  
**Storage**: [if applicable, e.g., PostgreSQL, CoreData, files or N/A]  
**Testing**: [e.g., pytest, XCTest, cargo test or NEEDS CLARIFICATION]  
**Target Platform**: [e.g., Linux server, iOS 15+, WASM or NEEDS CLARIFICATION]
**Project Type**: [e.g., library/cli/web-service/mobile-app/compiler/desktop-app or NEEDS CLARIFICATION]  
**Performance Goals**: [domain-specific, e.g., 1000 req/s, 10k lines/sec, 60 fps or NEEDS CLARIFICATION]  
**Constraints**: [domain-specific, e.g., <200ms p95, <100MB memory, offline-capable or NEEDS CLARIFICATION]  
**Scale/Scope**: [domain-specific, e.g., 10k users, 1M LOC, 50 screens or NEEDS CLARIFICATION]

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Read `.specify/memory/constitution.md` and fill every row. **Evidence must cite the live source**
(a file, a symbol, a migration, a research decision) — not a restatement of the principle. A row
that cannot cite anything is a FAIL, not a PASS. Anything short of PASS needs a Complexity
Tracking entry below.

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | | *What OSS/provider was adopted; what new plumbing is being built and why `research.md` rejected the alternatives.* |
| II. Security & tenant isolation | | *Guards + default-deny on every new route; RLS on every new table; secrets via `SecretsBackend`; what stops cross-tenant read.* |
| III. Stateless & N-up safe | | *Every new background path is role-gated (`BACKGROUND_ROLES`) and claims work under a lock or queue. The single-instance production deviation does NOT excuse in-process state.* |
| IV. Event-sourced truth & provenance | | *What timeline events are appended; which tables are rebuildable projections; how each agent claim carries provenance.* |
| V. Suggest only, one approval | | *No approve/execute surface anywhere (`propose_action` only). Any outbound message goes through the existing comms gate, not a parallel sender.* |
| VI. Monorepo & NestJS | | *New code lands in `apps/`/`libs/`. Anything outside the monorepo must fit the narrow distribution exception, cited.* |
| VII. Spec-driven, test-backed | | *Contracts in `contracts/`; unit + integration coverage; deterministic fixtures for agentic behavior.* |

**Integration Definition of Done** — fill only if this feature adds or materially changes an
externally-facing integration (telemetry source, cloud account, comms/paging, auth, source
control). All five are required for Done; mark PLANNED at gate time and PASS at implementation.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | | *Page, route, `nav.ts` entry, `DocsIndex` card.* |
| 2. Dynamic agent access via the signal catalog | | *`SourcePlugin` registration. No hardcoded per-provider agent tool.* |
| 3. Can open an incident from its own signal | | *Trigger route, `TriggerSource` widened, own "Triggering Integrations" subsection.* |
| 4. Shared "Integrations Architecture" page updated | | *Updated, not forked.* |
| 5. Locally runnable with no real credentials | | *Mock/replay source, seeded from a read-only real capture where one is possible.* |

**Post-design re-check (after Phase 1)**: [unchanged | what moved, and why]

**Mandatory senior design review** (constitution v1.3.0): this plan MUST be reviewed by a more
capable model than its author before `/speckit.tasks`, explicitly checking every reuse and
mechanism claim above against the live source. Record the outcome here or in `research.md`:
[not yet run | run <date>, N findings, all fixed / deferred with reason]

## Project Structure

### Documentation (this feature)

```text
specs/[###-feature]/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)
<!--
  ACTION REQUIRED: Replace the placeholder tree below with the concrete layout
  for this feature. Delete unused options and expand the chosen structure with
  real paths (e.g., apps/admin, packages/something). The delivered plan must
  not include Option labels.
-->

```text
# [REMOVE IF UNUSED] Option 1: Single project (DEFAULT)
src/
├── models/
├── services/
├── cli/
└── lib/

tests/
├── contract/
├── integration/
└── unit/

# [REMOVE IF UNUSED] Option 2: Web application (when "frontend" + "backend" detected)
backend/
├── src/
│   ├── models/
│   ├── services/
│   └── api/
└── tests/

frontend/
├── src/
│   ├── components/
│   ├── pages/
│   └── services/
└── tests/

# [REMOVE IF UNUSED] Option 3: Mobile + API (when "iOS/Android" detected)
api/
└── [same as backend above]

ios/ or android/
└── [platform-specific structure: feature modules, UI flows, platform tests]
```

**Structure Decision**: [Document the selected structure and reference the real
directories captured above]

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| [e.g., 4th project] | [current need] | [why 3 projects insufficient] |
| [e.g., Repository pattern] | [specific problem] | [why direct DB access insufficient] |
