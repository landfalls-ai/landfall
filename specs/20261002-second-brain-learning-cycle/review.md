# Review round, 2026-10-02

Two inputs: a live local run on an isolated database with a real model
(`qwen3-coder:30b`, two incidents), and an independent code review of the
backend track. Each finding is one line, followed by how it was resolved.

Commits on `20261002-second-brain-learning-cycle`:

- `794b71fe` the pure core (`libs/org-memory`, `libs/architecture-map`, `libs/contracts`, `libs/config`, `libs/diagnosis-agent`)
- `6cc5ac5a` the stores (`postgres-memory-store.ts`, the Zep store, the architecture map store and service)
- `a180956c` the services (`org-learning.service.ts`, the downgrade detector, the extraction reactor, the recovery sweep, the room-open offer, the diagnosis citation)
- the commit that adds this file: the contract additions and the integration expectations

## Found in the live run

| # | Finding | Resolution |
|---|---------|------------|
| L1 | Two different lessons of one draft (same lens, same subject, primary findings 3 and 5) became one entry: the second revised the first. | A lesson merges only with an entry that existed before the pass. "Written from this finding" now means the entry's primary claim (`sourceClaimRefs` holds primary claims only; cited findings are evidence). Test with exactly that shape in `libs/org-memory/test/learning.spec.ts` and `org-learning.service.spec.ts`. `794b71fe` |
| L2 | Lessons whose findings carry no `resource` were filed under `other:incident-<id>`, which no later incident can corroborate. | `resolveSubject`: the model's subject is accepted when its normalized key matches a subject the cited claims derive, an element validated in the same draft, or a known element; otherwise the primary claim's subject. Elements are now validated before lessons. `794b71fe` |
| L3 | Nothing connected incident B's lessons to incident A's: the model gave no `relatesTo`. | `libs/org-memory/src/similarity.ts` (`relateDraft`) and `OrgLearningService.relate`: a lesson with no relation is compared with active lessons on the same subject by cosine distance over `title + statement` embeddings (`ORG_LEARNING_MERGE_DISTANCE`, default 0.25), or by token overlap (Jaccard 0.6) when there is no embedding. A match is `confirms` with a reason naming the automatic match and the distance. Near-identical lessons within one draft fold into the first. `794b71fe`, `a180956c` |
| L4 | Advice-style, topic-like lessons; the wrong lens; invented element titles. | System prompt rewritten in `learning.mjs` (present-tense falsifiable statement with the example, advice in recommendations, title is the claim and at most 90 characters, the four lenses defined, "set relatesTo instead of writing a new lesson"). The host sets title = key for a new incident-derived element. `794b71fe` |

## Blocking

| # | Finding | Resolution |
|---|---------|------------|
| R1 | `refines` rewrote any machine-written belief, including an established belief on another subject. | In place only for a same-subject seedling or the incident's own lesson, never a belief a person touched, one already reworded in this pass, or one offered to this incident; otherwise a new lesson linked to it. `withdrawEvidence` restores the `previous` text when the refining finding is withdrawn (`previousTextFor`), unless a person corrected it since. `794b71fe`, `6cc5ac5a` |
| R2 | On a second close, a belief the incident had only corroborated was revised with that incident's wording. | An entry is reworded only when every incident supporting it is this one; otherwise the lesson reads as corroborated and nothing is written. `794b71fe` |
| R3 | Admission was sampled once, before a model call of up to two minutes; and a withdrawal during a reopen was never acted on. | The timeline is re-read and admission re-projected just before the writes. Every pass starts with `OrgMemoryDowngradeService.checkIncident` for this incident, open or closed. `a180956c` |

## Should fix

| # | Finding | Resolution |
|---|---------|------------|
| R4 | A failed or interrupted pass was never retried. | `OrgLearningRecoverySweep` (`ScheduledJob`, `ownedBy: 'sweeps'`, every ten minutes, registered in the module and in `jobs/no-cron-outside-registry.spec.ts`): resumes closes with a `started` marker older than six minutes and no `completed`, and drafts never applied; bounded to the last 24 hours and ten incidents per organization per tick. `a180956c` |
| R5 | The completion marker was stamped with whatever close was latest when the pass ended. | The marker carries the close that was learned and how the pass ended; the timeline is read again afterwards and a newer close gets its own pass (at most three in one call). `a180956c` |
| R6 | No optimistic concurrency on `revision`; `revise` lacked the `humanCorrected` guard. | `PostgresMemoryStore.mutate`: the event and the projection in one transaction, the update guarded on the revision read, rolled back and planned again when stale. A learned `revise` carries the `humanCorrected: false` guard as `supersede` does. `6cc5ac5a` |
| R7 | A belief confirmed itself: the incident it was offered to counted as a new supporting incident. | The pass hands the incident's citations to the merge rules; a cited belief gets the outcome `corroborated` in the review and its use is recorded as helped, with no write, no new supporting incident and no maturity change. The test in `org-learning.service.spec.ts` asserts that. `794b71fe`, `a180956c` |
| R8 | Zero lessons from the model triggered the fallback, which wrote every finding as `established`. | The fallback runs only when the call failed or timed out, the answer was not a draft, or validation dropped every lesson it wrote. A deliberate empty answer keeps the model's narrative and writes no lesson. Fallback lessons start `unconfirmed`. `a180956c` |
| R9 | Incident-origin sources counted as attestation, so a resource dropped by a superseding document survived forever. | `decideDeletion`, `applyDeletionPass` and `deleteSource` leave incident sources out of the attestation count. `794b71fe`, `6cc5ac5a` |
| R10 | Synthetic rooms were recognised three different ways, and two paths recorded uses in them. | One predicate, `isSyntheticRoom` (`demo.marked` with `synthetic: true`, or a seq-0 `incident.triggered` that says so); the dead `practice.marked` branch is gone. The room-open offer shows no beliefs and records no citation in such a room, and Beacon's memory query records none. A structural spec holds the three callers to the one predicate. `794b71fe`, `a180956c` |

## Minor

| Finding | Resolution |
|---------|------------|
| A gate read failure was treated as gate off. | `projectAdmission(..., 'throw')` in the pass: it fails and is retried. The detector's bus path keeps `gate-off`, which can only remove less. `a180956c` |
| Element `key` was neither clipped nor name-filtered. | Clipped to 120 characters and run through the participant-name filter. `794b71fe` |
| The participant-name filter dropped lessons for common words and service names. | It matches a full display name of two or more tokens, or a single-token name only when that name is not an element or subject key and not a role word. First-name-only matching is gone. `794b71fe` |
| The retired-belief skip did not hold when the lens changed or rule 3 would create. | The skip sits inside `create()`: a retired belief written from this finding is not learned again through any lens or rule. `794b71fe` |
| A `superseded` event was appended even when the guard rejected the update. | The event and the update are one transaction; a refused supersede leaves no history row. `6cc5ac5a` |
| A superseded target was never reinstated when the contradicting claim was withdrawn. | New event `memory.entry.reinstated` and `MemoryStore.reinstate`; the detector calls it when the superseding finding is lost. `794b71fe`, `6cc5ac5a`, `a180956c` |
| The downgrade detector projected admission without `policy` and `gateEnabledAt`. | Both read admission through `admission-view.ts`. `a180956c` |
| After a crash retry, architecture `isNew` was wrong. | Creations are stamped with the close; a row created by this close is still new on the retry, and not on a later close. `6cc5ac5a` |
| `getPicture` loaded every evidence row. | `ArchitectureMapStore.evidenceCounts`, a grouped count. `6cc5ac5a` |
| `GET learning` gave one answer for four different empties. | Optional `reason: 'demo' or 'disabled' or 'before-feature' or 'nothing-admitted'` beside `status: 'empty'`; the status enum is unchanged. In `contracts/rest.md`. `794b71fe`, `a180956c` |
| The ellipsis character in clipped text. | Three plain dots in `org-learning.service.ts`, `learning.ts` and the belief summary clip. `794b71fe`, `a180956c` |

## Decisions worth knowing

- **R7 is strict.** A belief offered at room open, or retrieved by Beacon, is never corroborated by that incident. Its maturity then advances through helpful uses only. An incident that would have found the same thing unprompted is indistinguishable from one that was led there, and the review asked for the conservative reading.
- **L3 embeds candidates on the fly** with the store's own `EMBEDDING_PROVIDER` (at most 40 same-subject entries, a five-second budget) rather than reading the stored vector column. When the embedder gives nothing for either side, the wording fallback decides.
- **The recovery sweep does not cover a close whose bus event never reached the reactor.** There is no marker to find. `spec.md` already defers that catch-up.
- **The Zep store cannot restore a refined wording** (it keeps no history); it does reinstate.
- **For the interface:** two additive things. `memory.entry.reinstated` is a new history type (the row's `summary` reads "Back in force: ..."; the label map falls back to "Changed" until it gains an entry), and `GET learning` may carry `reason` when `status` is `empty`.

## Verification

Run on 2026-10-02, unit suites only. The Testcontainers integration suites were not run; two of their expectations were updated to match R8 (a lesson from one incident is `unconfirmed`).

- Typecheck: `pnpm nx affected -t typecheck --base=fa2fffe2`, 19 projects.
- `pnpm exec jest --config apps/core-api/jest.config.ts --runInBand`: 312 suites, 3320 tests.
- `contracts` 299, `org-memory` 206, `architecture-map` 37, `config` 51, `context-frame` 189, `product-analytics` 199, `observability` 53.
- `diagnosis-agent:test` 161, `diagnosis-agent:test:local-harness` 41.
- Lint: `core-api`, `org-memory`, `architecture-map`, `contracts`, `config`, `diagnosis-agent`.
