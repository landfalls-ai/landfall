# Implementation Plan: the second brain learns by itself and explains itself

**Branch**: `20261002-second-brain-learning-cycle` | **Date**: 2026-10-02 | **Spec**: [spec.md](./spec.md)
**Contract**: [contracts/rest.md](./contracts/rest.md) | **Research**: [research.md](./research.md)

## Summary

On every close of an incident a learning pass runs in the background and writes straight into the
organization memory: lessons through four lenses, architecture assumptions, improvements and a stored
learning review. A model drafts; the host validates every item against admitted findings and copies the
quotes itself; a deterministic fallback covers no model. Lessons corroborate, refine, contest and
supersede each other without a gate, and maturity is derived. The second brain page gains a "why" panel,
an Architecture view and an Improvements view; the room gets an informational card; the postmortem gets
the review.

## Technical Context

**Language/Version**: TypeScript on Node 20 (NestJS), one ESM `.mjs` module in `libs/diagnosis-agent`,
React 18.
**Primary Dependencies**: existing only (Prisma, Zod, the diagnosis engine's model seam, pgvector).
**Storage**: Postgres. Migration `0070_second_brain_learning` (the Demo sandbox takes 0069): columns on
`org_memory_entries`, `org_memory_citations`, `architecture_sources`; new tenant tables
`org_memory_links`, `incident_learning_reviews`, `improvements`, `architecture_evidence`.
**Testing**: Jest unit (pure learning functions, services with the engine loader mocked), node test for
the `.mjs` schema, React tests, Testcontainers integration (fallback path only, the engine cannot load
under Jest), local harness for the model path.
**Target Platform**: the learning pass runs where the resolution reactor runs today (role `reactors`,
the `background-worker` process); routes in `core-api`.
**Constraints**: production's model is Bedrock; local is Ollama. The model call is single turn with a
120 s timeout. Claims are untrusted text.
**Scale/Scope**: at most 60 claims and 80 timeline rows into the model; at most 8 lessons, 12 elements,
12 relationships, 6 recommendations out.

## Findings from the source that shaped the design (2026-10-02)

1. `buildMemoryWrites`/`applyWrite` have no production caller; accepted proposals use `createManual`
   with a null claim ref (`memory-proposal.service.ts:184`, `postgres-memory-store.ts:424`).
2. `buildMemoryWrites` cannot carry model-written lessons: it matches by claim ref then by subject alone;
   `contentDiffers` is true for any two different summaries; a conflict sets status `conflicted`, which
   removes the entry from retrieval; revise overwrites text. So a new `buildLearningWrites` is added and
   the old function is left unchanged.
3. Corroboration count already exists as `sourceIncidentIds.length`.
4. The downgrade service reads only the first event per entry and downgrades the whole entry; it must
   check all refs and withdraw evidence when other incidents still support the lesson.
5. No demo guard exists in `apps/core-api/src/org-memory/`; the predicate to copy is
   `libs/org-metrics/src/exclusion.ts:27`. The Demo sandbox will add `practice.marked`; skip both.
6. `upsertElement` is unsafe for an autonomous observer (raises conflicts, flips status, overwrites
   text). A new `observeFromIncident` only adds evidence and `lastObservedAt` to existing elements.
7. `ROOM_EVENT_TYPES` is pinned at twelve by a test; `memory.learned` goes to `SERVER_ONLY_EVENT_TYPES`.
8. Jest cannot import the engine (`esm-loader.ts`); specs mock `../diagnosis/esm-loader`.
9. `org-memory.integration-spec.ts` still asserts direct writes after close and is stale.
10. Time to detect is not measurable from any trigger payload.
11. Beacon is already forced to query memory; `related.suggested` on `agent.run.started` is the
    precedent for offering at open.
12. The Edge allowlist spec calls every export in `libs/org-ui/src/api/*.ts`.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infrastructure. The model seam, pgvector retrieval and the job and reactor patterns are reused. |
| II. Security & tenant isolation | PASS | RLS block of `0068_war_room_context` on all four new tables; routes behind the memory controllers' guards; claims are passed to the model as one untrusted-data block; quotes are host-copied. |
| III. Stateless & N-up safe | PASS | The pass keeps the existing started/completed markers per `closeSeq`; every write is idempotent on a unique key. |
| IV. Event-sourced truth & provenance | PASS | Lessons change only through `OrgMemoryEvent`; four new event types; every belief stores evidence refs; `memory.learned` is a timeline event. |
| V. Suggest only, one approval | PASS | Improvements are tracked, never executed. Operator decision 2026-10-02 removes the accept step for memory; that step was a product rule of feature 20260921, not the constitution's comms gate. |
| VI. Monorepo & NestJS | PASS | `libs/org-memory`, `libs/diagnosis-agent`, `libs/architecture-map`, `libs/contracts`, `apps/core-api`, `libs/org-ui`, `libs/warroom-ui`. |
| VII. Spec-driven, test-backed | PLANNED | See Tests. |

**Mandatory senior design review**: the design was produced by an architect pass that read every named
file in the live source (the findings above are its output). An independent review of the implemented
branch then found three blocking and eight further defects; each is recorded with its resolution in
`review.md`, and the live run that followed is in `verification/README.md`.

## Design

### Libraries

- `libs/contracts/src/dto/learning.ts` (new): Zod schemas for the model draft, the stored review, the
  `memory.learned` payload and an improvement, matching `contracts/rest.md`. `'memory.learned'` joins
  `SERVER_ONLY_EVENT_TYPES`. `RelatedSuggestedPayloadSchema` gains optional `beliefs`.
- `libs/org-memory/src/learning.ts` (new, pure): `validateLearningDraft`, `buildDeterministicDraft`,
  `buildLearningWrites`, `deriveMaturity`, `computeLearningTimings`.
- `libs/org-memory` types, state machine, ports, in-memory store: `MemoryWrite` gains optional
  `learned: { lens, reasoning, evidence[] }` and kinds `corroborate`, `supersede`; event types
  `memory.entry.corroborated`, `.superseded`, `.linked`, `.evidence_withdrawn`; `MemoryStore` gains
  `link`, `listLinks`, `listEvents`, `withdrawEvidence`, `recordCitationOutcome`.
- `libs/diagnosis-agent/src/learning.mjs` (new): `synthesizeLearningReview(model, input, { cancelSignal })`,
  the same single-turn structured-output shape as `extractArchitecture`; exported from `index.mjs` and
  typed in core-api's `esm-loader.ts`.
- `libs/architecture-map`: origin `'incident'`; the store port gains `observeFromIncident`, `listEvidence`.
- `libs/context-frame` delta: `memory.learned` is a known routine type. Product analytics mapping.

### Merge rules (`buildLearningWrites`; never emits `conflict`)

- Same claim, lens and subject seen again: no-op or revise.
- `confirms` on the same subject, or same subject and lens with no content difference: `corroborate`
  (text untouched; incident and evidence unioned).
- `refines`: `revise`, previous text kept in the event payload.
- `contradicts` or `replaces`: a new entry plus a link; the target is superseded only if it is a
  seedling and not human-touched, otherwise it stays active and reads as contested.
- Human-authored or corrected entries are never rewritten.
- Every event stores the primary claim as `source_claim_ref`, so the downgrade service can find it.

### core-api

- Migration `0070_second_brain_learning` and Prisma models:
  - `org_memory_entries` + `kind` (default `fact`), `lens`, `reasoning`, `evidence` jsonb,
    `human_corrected`, `superseded_by`.
  - `org_memory_citations` + `outcome`, `outcome_at`, `offered_via` (default `query`).
  - `architecture_sources` + `incident_id` (unique per tenant and incident where origin is `incident`).
  - `org_memory_links`, `incident_learning_reviews` (unique per tenant, incident, close seq),
    `improvements` (unique per tenant, source incident, dedupe key), `architecture_evidence` (unique
    per tenant, target, incident, seq).
- `OrgMemoryExtractionService` stays the trigger; its `extract()` body becomes
  `OrgLearningService.run(slug, tenantId, incidentId, closeSeq)`; `appendProposal` goes.
- `OrgLearningService` (new), in order: skip demo and practice rooms; project claims; build the input
  (`findRelevant` supplies known beliefs, the map supplies known elements); draft with the model or the
  fallback; validate; apply belief writes behind the admission guard; write links;
  `observeFromIncident`; upsert improvements; upsert the review; set citation outcomes; append
  `memory.learned` once per close.
- `MemoryProposalService` stays for history with one guard against double writes.
- Downgrade service: check all refs; `withdrawEvidence` when other incidents still support.
- `RelatedIncidentsService` adds up to three `beliefs` to `related.suggested` and records citations
  with `offered_via = 'room-open'`. The Beacon memory port response gains maturity, corroborations,
  contested.
- Controllers per `contracts/rest.md`.
- Config: `ORG_LEARNING_ENABLED`, `ORG_LEARNING_USE_MODEL`, `ORG_LEARNING_MODEL_TIMEOUT_MS`.

### Interface

- `libs/org-ui/src/api/learning.ts` (new) and additions to the memory and architecture clients; one
  Edge proxy allowlist row per new function.
- `GrandboPage`: the view toggle becomes Map, List, Architecture, Improvements.
- `BeliefWhyPanel` (replaces the entry detail): maturity, lens, reasoning, evidence quotes linking to
  the incident, history, links, uses with outcomes, correct and retire.
- `ArchitecturePicture` + `ArchitectureWhyPanel`: nodes and edges, assumed drawn dashed, known solid,
  a legend, selection opens the why panel.
- `ImprovementsList`.
- `mindmap.ts`: real links replace the relatedness heuristic; maturity styling.
- `LearningReviewSection` on the postmortem page.
- Room: `LearnedCard` for `memory.learned` (no buttons); `MemoryProposalCard` read-only.

### Tests

- New: `learning.spec.ts` (validation drops, merge matrix, maturity, timings, fallback);
  `learning.test.mjs`; `org-learning.service.spec.ts` (engine loader mocked: model path, fallback, demo
  skip, idempotent re-run); store specs for corroborate, supersede, withdraw; `observeFromIncident`
  spec proving a human-corrected element is untouched; controller specs; UI tests.
- Rewritten or adjusted: `org-memory-extraction.service.spec.ts`, `memory-proposal.service.spec.ts`,
  `org-memory-summary.controller.spec.ts`, the org-memory conformance and state machine specs,
  `MemoryProposalCard.test.tsx`, chat stream and message renderer tests, `GrandboPage.test.tsx`,
  `mindmap.test.ts`, the Edge proxy allowlist spec, the context-frame delta spec, product analytics
  ownership, the local harness memory check, the stale integration expectations.

## Risks

- Contradiction contests rather than hides: reusing `conflicted` would put a human gate back.
- Duplicate elements where auto-mapped keys are provider-namespaced; title matching reduces it.
- A close while the worker is down is not learned until the deferred catch-up sweep exists.
- Lesson wording is model text; host-made quotes and seq validation bound the damage.
- The `.mjs` schema and the contracts schema must stay in step; a shared fixture test covers this.

## Correction 2026-10-20 (issue #2410)

FR-002 says the pass reads only claims admitted to the main context, plus the timeline. The first build
kept that for the claims but not for the timeline. A staged finding is not shown to anyone as a claim
until it is admitted, yet its source row stays on the timeline: the gated `edge.finding` row an edge
agent appends, or Beacon's `agent.hypothesis.raised` row. The model was shown those rows as
"Finding: ..." and the validator then copied a row's text into `evidence[].quote`, so words nobody
admitted could end up in the stored review.

The pass now closes this in three layers.

- The timeline the model sees is `agentVisible(timeline, undefined, gateOptions)`, the same call every
  other model reader makes. `projectAdmission` returns those options (`agentVisibleOptions`), built from
  the same gate and the same instant as the projection.
- A row that only an unadmitted claim rests on is also left out (`withheldSourceSeqs`): any row cited by
  the provenance of a staged, withdrawn or quarantined claim, unless an admitted claim cites it too. This
  covers rows that carry no gated flag, such as Beacon hypotheses and chat messages.
- `validateLearningDraft` takes `withheldStatements` and drops, and counts, any item whose model-written
  text or evidence quote repeats one (`withheldMatcher`: folded for case and whitespace, substring match
  from 24 folded characters, exact match below that, ignored when an admitted statement contains the same
  words). The host applies the same matcher to timeline rows and remediations before the model sees them,
  so a chat message that repeats a staged finding word for word is withheld too.

The deterministic fallback is built from admitted claims only and needed no change.

Verified live the same day: the collab harness persona plays with `--end=resolve` against a core-api from
this branch, gate on, the model `qwen3-coder:30b` drafting the review (`learning: status complete,
generated by model`); `learning-pass-wrote` passed, the review holding the admitted findings and none of the
staged ones. Unit coverage: `org-learning.service.spec.ts` (72 tests, 9 new in the #2410 block) and
`libs/org-memory/test/learning.spec.ts` (77 tests, 10 new); each layer has a test that fails when that layer
alone is removed.

## Project Structure

```text
libs/contracts/src/dto/learning.ts
libs/org-memory/src/learning.ts (+ types, state-machine, ports, in-memory store)
libs/diagnosis-agent/src/learning.mjs
libs/architecture-map/src (origin 'incident', observeFromIncident, listEvidence)
libs/persistence/prisma/migrations/0070_second_brain_learning/
apps/core-api/src/org-memory/org-learning.service.ts (+ store, controllers, downgrade, proposal guard)
apps/core-api/src/architecture-map (picture and why routes, store additions)
apps/core-api/src/improvements/
libs/org-ui/src/features/grandbo/ (BeliefWhyPanel, ArchitecturePicture, ArchitectureWhyPanel,
  ImprovementsList), libs/org-ui/src/api/learning.ts
libs/warroom-ui/src/warroom/cards/LearnedCard.tsx
apps/edge/src/daemon/ipc/proxy-allowlist.ts
```
