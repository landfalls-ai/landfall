# Tasks: Scribe Consolidation (008)

**Feature**: `008-scribe-consolidation` | MVP = Phase 1 + 2 + US1. Gate = the pure buildPostmortem spec.

## Phase 1: Setup
- [x] T001 Scaffold `libs/scribe` (configs mirror `libs/remediation`); add `@landfall/scribe` to `tsconfig.base.json`.

## Phase 2: Foundational
- [x] T002 `libs/scribe/src/types.ts` — `PostmortemDraft`, participant/remediation/timeline entry types, event shape.
- [x] T003 `libs/scribe/src/postmortem.ts` — `buildPostmortem(incidentId, events)` folding findings/
      hypotheses (root cause) / agent.widget.* (widgets) / edge.* (participants + trails) / remediation.*
      (ledger) into the draft; `draftedEvent(author, at, summary)`. Barrel `index.ts`.

## Phase 3: User Story 1 — Consolidated draft (P1) 🎯 MVP
- [x] T004 [US1] `apps/core-api/src/scribe/scribe.service.ts` — `getDraft` (read timeline → buildPostmortem)
      + `saveDraft` (append `scribe.postmortem.drafted`). `scribe.controller.ts` (GET/POST postmortem) +
      `scribe.module.ts` (imports IncidentsModule) + register in `app.module.ts`.
- [x] T005 [P] [US1] `libs/scribe/test/postmortem.spec.ts` — populated timeline → root cause + widgets +
      remediation ledger (failed shown as failed); empty timeline → no fabrication; determinism.

## Phase 4: User Story 2 — Per-participant narration (P2)
- [x] T006 [US2] In the spec: two members → one section each, own contributions, no cross-leakage.

## Phase 5: User Story 3 — Save a snapshot (P3)
- [x] T007 [US3] Web: a **Postmortem** panel that fetches `GET postmortem` + renders the draft, with a
      **Save draft** button → `POST postmortem`.

## Phase 6: Polish
- [ ] T008 [P] Docs: note the scribe is read-only (draft) and external publish is 009.

## Dependencies & MVP
- Setup (T001) → Foundational (T002–T003) → US1 (T004–T005) = MVP.
- Gate: `pnpm nx run-many -t typecheck` + `pnpm nx run scribe:test`.
- Deferred (tracked): booted-Nest integration test (standing gap), LLM prose-polish pass.
