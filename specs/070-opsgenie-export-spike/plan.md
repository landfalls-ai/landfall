# Implementation Plan: Opsgenie Export Importer Spike

**Branch**: `070-opsgenie-export-spike` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/070-opsgenie-export-spike/spec.md`

## Summary

A documentation-only research spike: capture representative Opsgenie export-shape fixtures (users, schedules, routing rules, escalation policies) built from Opsgenie's public API documentation — no live account is available (spec.md Clarifications) — cross-check them against this repo's already-shipped Opsgenie webhook integration for consistency, produce a concept-by-concept mapping table to Landfall's existing/planned data model (naming "no home yet" honestly where nothing corresponds), and derive a reasoned, mapping-table-traceable effort estimate for a real importer, checked against the 2027-04-05 Opsgenie shutdown deadline. No production code, API endpoint, or schema change of any kind (FR-009) — the entire deliverable is three kinds of markdown/JSON artifact living inside this spec's own directory.

## Technical Context

**Language/Version**: N/A — no code is produced by this spike. Fixture files use plain JSON to mirror Opsgenie's own REST response shape; the mapping table and effort estimate are Markdown.
**Primary Dependencies**: None — no library, SDK, or new dependency of any kind (this is documentation work, not implementation).
**Storage**: N/A — no database, no schema change. The spike reads (does not modify) `libs/persistence/prisma/schema.prisma` as reference material for the mapping table.
**Testing**: N/A in the conventional sense — there is no code to unit-test. "Testability" here means each acceptance scenario in spec.md is checkable by inspecting the produced artifacts (does the fixture exist, does the mapping table have a row per concept, does the estimate cite its sources) — a manual/checklist verification, captured in this spike's own quickstart.md.
**Target Platform**: N/A — no deployable artifact; the outputs are static files in the repo.
**Project Type**: Research/documentation spike — no `apps/` or `libs/` change.
**Performance Goals**: N/A.
**Constraints**: Time-boxed per the story's own framing; no live Opsgenie account available (spec.md Assumptions) — fixtures are documentation-derived and explicitly flagged as such, never presented as a literal account export.
**Scale/Scope**: Four Opsgenie concept areas (users, schedules, routing rules, escalation policies) and their sub-concepts (e.g. rotation layers, overrides within schedules) — bounded by what those four documented resources contain, not an exhaustive audit of Opsgenie's entire API surface.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: Not applicable in the usual sense — nothing is built. The spike's own conclusion (US3's effort estimate) is itself an input to a future buy/adopt-vs-build decision (sibling story #232), not a violation of the principle. PASS.
- **II. Security & Multi-Tenant Isolation**: No code, no data path, no credential of any kind is introduced — fixtures are synthetic/documentation-derived, never real customer data (there is no real account to draw from). PASS.
- **III. Built for Scale & Statelessness**: N/A — no service, no runtime component. PASS (vacuously).
- **IV. Event-Sourced Truth & Immutable Auditability**: N/A — no timeline event, no audit entry, no incident-adjacent state. PASS (vacuously).
- **V. Human-in-the-Loop**: N/A — no state-changing action against any system. PASS (vacuously).
- **VI. Monorepo & Framework Discipline**: The spike's artifacts live inside `specs/070-opsgenie-export-spike/`, not inside `apps/` or `libs/` — it introduces no service, no module, nothing the framework-discipline principle governs. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan follows spec → (clarify, resolved inline) → plan → tasks; every FR in spec.md is independently checkable against the produced artifacts, which quickstart.md will enumerate as a manual verification checklist. PASS.

No violations — Complexity Tracking table is empty.

## Project Structure

### Documentation (this feature)

```text
specs/070-opsgenie-export-spike/
├── plan.md              # This file
├── research.md          # Phase 0 output — how the fixtures were derived
├── data-model.md         # Phase 1 output — the mapping table's underlying concept model
├── quickstart.md         # Phase 1 output — manual verification checklist
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

(No `contracts/` — this spike exposes no API, so there is no interface contract to document.)

### Deliverable artifacts (this feature's actual output)

```text
specs/070-opsgenie-export-spike/
├── fixtures/
│   ├── users.json               # NEW — representative Opsgenie user export shape
│   ├── schedules.json           # NEW — representative schedule/rotation/override shape
│   ├── routing-rules.json       # NEW — representative routing-rule shape
│   └── escalation-policies.json # NEW — representative escalation-policy shape
├── mapping-table.md             # NEW — Opsgenie concept → Landfall concept (or "no home yet")
└── effort-estimate.md           # NEW — sizing per mapping area, cited to mapping-table.md, checked against 2027-04-05
```

**Structure Decision**: Every deliverable lives inside this spec's own directory rather than anywhere in `apps/` or `libs/` — there is no production code path for a documentation spike to extend, and containing the output here keeps FR-009 ("no new production code path, API endpoint, or database schema change") true by construction rather than by discipline alone.

## Complexity Tracking

*(empty — no Constitution Check violations)*
