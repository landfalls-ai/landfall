# Senior Design Review — 20260831-declare-incident-opened-event

Constitution v1.3.0 mandatory gate: a more capable model (Opus) reviewed `spec.md`+`plan.md`+
`research.md`+`tasks.md` as first drafted, verifying every reuse/mechanism claim against the live
source rather than only checking internal consistency.

**Verdict on the first draft**: NOT ready — 5 must-fix, 7 should-fix, 4 nits. The core diagnosis
(manual-declare path writes zero timeline events; both folds therefore read `status`/`severity`
as `null` forever) was correct and independently re-verified. The design mechanism (append inside
`create()`'s existing transaction via `appendEventInTx`) was confirmed sound and implementable.
The errors were in the caller inventory and downstream blast radius, not the core idea.

## Must-fix (all addressed)

1. **Missed caller**: `SelfMonService.reconcile()` calls `IncidentsService.create()` **directly**
   (not through `TriggersService.ingest()` as first drafted) and hardcodes its own four appends
   starting at seq 0. Left unfixed, this feature would have broken Landfall's own self-monitoring
   alert pipeline on its first append after shipping. → research.md R3 corrected; plan.md/spec.md
   updated to name four opt-out callers, not three; tasks.md T005/T012 add its dedicated
   non-regression test and opt-out.
2. **Task contradicted the chosen design**: an early task asserted `source`-keyed opt-out
   behavior the plan had already rejected in favor of an explicit `opts` flag. → tasks.md rewritten
   so every foundational test/task is stated in terms of the actual `opts.appendOpeningEvent`
   design.
3. **Unaccounted ~10-file test migration**: the existing integration suite hardcodes
   `expectedSeq: 0` for the first post-create append across ~10 files, all of which would return
   409 after this fix; one of them tests a "event-less incident" fixture that the fix makes
   impossible to construct via the public API. → research.md R6 (full inventory); tasks.md Phase 3
   (T017-T028) added; spec.md FR-009 added to name this as an accepted, tracked contract change
   rather than an undiscovered regression.
4. **Overclaimed "breaking change is pure upside" framing**: the spec implied a direct API client
   would see no downside. → spec.md's Edge Cases + new FR-009 now name the sequence-0 assumption
   change explicitly as an accepted contract change.
5. **SC-002 promised a `bySeverity` fix that FR-003 forbids** (severity is never fabricated, so
   `bySeverity` stays incomplete for untriaged hand-declared incidents by design). → spec.md
   User Story 1 narrative, its first acceptance scenario, and SC-002 all corrected to scope the
   claim to `byStatus` only, with an explicit note on why `bySeverity` is unchanged.

## Should-fix (all addressed)

- `create()`'s own response would return stale `status: null` immediately after append
  (self-inconsistent with a follow-up `GET`) → research.md R4a; tasks.md T003/T010.
- research.md incorrectly attributed live realtime fan-out to the outbox enqueue inside
  `appendEventInTx`; the real publish call lives in `appendInternal`, which this design does not
  go through → research.md R4 corrected, with a note on the (harmless) implication and on
  `ConflictException` translation likewise not applying at this call site.
- `IncidentsService` is never unit-instantiated anywhere in the codebase; tasks.md originally
  labeled new coverage as unit tests → retargeted to the existing integration-test convention.
- Two task-cited test file paths didn't exist; correct file names substituted (research.md R6,
  tasks.md T004/T005).
- Two task-cited assertions guessed at the wrong existing spec file for `byStatus`/projection
  coverage; corrected to the files that actually contain it (research.md R6, tasks.md T029).
- An existing mock-based unit test asserts `create()`'s exact call arguments and would break once
  a 5th argument is added → tasks.md T006 updates it explicitly.
- FR-008's default-on-for-unknown-callers property is exactly what makes a missed caller a silent
  production break rather than a compile error → spec.md FR-008 strengthened to require an
  enumerable/structural check (tasks.md T008), not documentation alone.

## Nits (addressed where cheap)

- Corrected the doc-comment attribution and location claims (research.md R1) and flagged the
  now-inaccurate "empty ordered timeline" comments as needing an update (tasks.md T015).
- Corrected `INCIDENT_EVENT_TYPES`'s actual location and `AppendEventSchema`'s actual
  (type-agnostic) shape in plan.md's contracts discussion.
- Minor line-number references and a file-path nit — no material effect, left as-is per the
  review's own assessment that these were harmless.
- GitHub issue-history citations (#2107/#2101/#2104/#2038) confirmed to be background/citation
  only — no functional requirement depends on GitHub state.

## Outcome

All 5 must-fix and all 7 should-fix findings were fixed in `spec.md`/`plan.md`/`research.md`/
`tasks.md` before proceeding. No finding was deferred. Ready for implementation.
