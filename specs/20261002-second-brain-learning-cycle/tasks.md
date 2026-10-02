# Tasks: second brain learning

Two tracks run in parallel from the same contract (`contracts/rest.md`).

## Track B (backend), branch `20261002-second-brain-learning-cycle`

- [ ] B1 `libs/contracts/src/dto/learning.ts`; `memory.learned` in `SERVER_ONLY_EVENT_TYPES`; `beliefs` on `related.suggested`
- [ ] B2 `libs/org-memory`: `learning.ts` (validate, fallback, writes, maturity, timings) + types, state machine, ports, in-memory store; `learning.spec.ts`
- [ ] B3 `libs/diagnosis-agent/src/learning.mjs` + export + `learning.test.mjs`
- [ ] B4 `libs/architecture-map`: origin `incident`, `observeFromIncident`, `listEvidence` (port + in-memory if any)
- [ ] B5 Migration `0070_second_brain_learning` + Prisma models
- [ ] B6 Postgres stores: memory (corroborate, supersede, link, listLinks, listEvents, withdrawEvidence, recordCitationOutcome), architecture (`observeFromIncident`, `listEvidence`), reviews, improvements
- [ ] B7 `OrgLearningService` + rewire `OrgMemoryExtractionService`; demo and practice skip; proposal guard; config
- [ ] B8 Downgrade service: all refs, withdraw evidence
- [ ] B9 Controllers: entry detail, retire, learning review, picture, why, improvements; list fields
- [ ] B10 Offer at room open (`related.suggested.beliefs`), citation outcomes, Beacon port fields
- [ ] B11 context-frame delta, product analytics mapping, local harness check
- [ ] B12 Tests: new and rewritten suites listed in plan.md; typecheck and unit suites green

## Track U (interface), branch `20261002-second-brain-learning-ui`

- [x] U1 API clients (`learning.ts`, memory and architecture additions) + Edge allowlist rows
- [x] U2 `BeliefWhyPanel` replacing the entry detail; maturity styling in the list and the map
- [x] U3 `ArchitecturePicture` + `ArchitectureWhyPanel`
- [x] U4 `ImprovementsList`
- [x] U5 View toggle Map, List, Architecture, Improvements; `mindmap.ts` uses real links
- [x] U6 `LearnedCard` in the room; `MemoryProposalCard` read-only
- [x] U7 `LearningReviewSection` on the postmortem page
- [x] U8 Tests: component tests, mindmap tests, allowlist spec, e2e for the second brain page

## Integration

- [ ] I1 Merge track U into track B; typecheck across the workspace
- [ ] I2 Local run: resolve two incidents, check corroboration, the why panel and the Architecture view
- [ ] I3 PR, verify locally, merge; deploy after 2026-10-04
