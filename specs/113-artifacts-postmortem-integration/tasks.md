# Tasks: Artifacts Considered in the Postmortem Summary

**Input**: Design documents from `specs/113-artifacts-postmortem-integration/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all present)

**Tests**: Included — spec.md's own Acceptance Scenarios and Success Criteria are
directly testable as unit cases with zero I/O (`buildPostmortem()` is pure), and
quickstart.md already enumerates the exact 7 cases to write.

**Organization**: Single user story (US1, P1) — the whole feature is one
independently-shippable increment. No Setup or Foundational phase is needed:
zero new dependency, zero new project scaffolding, zero shared infrastructure
beyond what `libs/scribe` already has.

## Phase 1: User Story 1 - An incident's shared files appear in its postmortem (Priority: P1) 🎯 MVP

**Goal**: `buildPostmortem()` folds `artifact.shared` events into the returned
draft — a listing (filename/who/when), correct participant-contribution
attribution, dedup, and zero regression when no artifacts exist.

**Independent Test**: Share an artifact in an incident, resolve it, generate its
postmortem, confirm the artifact appears with correct attribution and
contribution count — fully testable via `buildPostmortem()` alone, no other
feature involved.

### Implementation for User Story 1

- [x] T001 [US1] Add `import { projectArtifacts } from '@landfall/artifacts';` and `import type { ArtifactView } from '@landfall/artifacts';` to `libs/scribe/src/postmortem.ts` (alongside the existing `@landfall/vetting` import line)
- [x] T002 [US1] Add `artifacts: ArtifactView[]` field to `PostmortemDraft` in `libs/scribe/src/types.ts`, with the doc comment recorded in data-model.md (always-present, not optional — contrast with `voice?`/`onCall?`/`wrongContext?`)
- [x] T003 [US1] Add `case 'artifact.shared':` to `buildPostmortem()`'s main switch in `libs/scribe/src/postmortem.ts`, mirroring the existing `edge.*` case exactly (participant key `${humanActorId}::${agentInstanceId}`, `contributions += 1`, `items.push('shared artifact: ' + filename)`, push a `TimelineEntry` with `kind: 'artifact-shared'`) — per plan.md's Design detail section
- [x] T004 [US1] After the existing `consideredNotAdmitted` block in `buildPostmortem()`, add `const artifacts = projectArtifacts(events);` and include `artifacts` unconditionally in the returned `PostmortemDraft` (not gated behind a boolean flag, unlike `voice`/`onCall`/`wrongContext`)

### Tests for User Story 1 (quickstart.md cases 1-7)

- [x] T005 [P] [US1] Test: single member-uploaded artifact appears in `draft.artifacts` with correct filename/displayName/sharedAt, in `libs/scribe/src/postmortem.spec.ts`
- [x] T006 [P] [US1] Test: an edge-agent's `edge.finding` and `artifact.shared` sharing the same `humanActorId`+`agentInstanceId` land in the SAME `ParticipantSection` (one entry, not two), with `contributions` counting both, in `libs/scribe/src/postmortem.spec.ts`
- [x] T007 [P] [US1] Test: two `artifact.shared` events with identical `sha256` collapse to `draft.artifacts.length === 1`, in `libs/scribe/src/postmortem.spec.ts`
- [x] T008 [P] [US1] Test: an event list with zero `artifact.shared` events produces a `draft` byte-for-byte identical to a pre-change snapshot except `artifacts: []` (a full object diff, not a spot check), in `libs/scribe/src/postmortem.spec.ts`
- [x] T009 [P] [US1] Test: a participant whose only event is `artifact.shared` has `contributions === 1` and `items` containing the `shared artifact: <filename>` label, in `libs/scribe/src/postmortem.spec.ts`
- [x] T010 [P] [US1] Test: an `artifact.shared` event with no `humanActorId` in its payload does not throw, still appears in `draft.artifacts` (via `projectArtifacts`'s own honest-placeholder fallback), and contributes to no `ParticipantSection`, in `libs/scribe/src/postmortem.spec.ts`
- [x] T011 [P] [US1] Test: an `artifact.shared` event with `kind: 'guest'` results in `ParticipantSection.kind === 'guest'` (not defaulted to `'member'`), in `libs/scribe/src/postmortem.spec.ts`

**Checkpoint**: User Story 1 complete — the entire feature is shippable at this point.

## Phase 2: Polish & Cross-Cutting Concerns

- [x] T012 Run the full existing `libs/scribe` test suite (`pnpm nx test scribe`) before and after T001-T011 and diff the two runs — every pre-existing test (voice, on-call, vetting, remediation, widgets) must remain green and assertion-identical (SC-004's regression bar)
- [x] T013 Update `CLAUDE.md`'s active-plan pointer to record this feature's implementation status, following the same narrative-with-verification-evidence convention used for specs 112/113/114's own entries

## Dependencies & Execution Order

- T001 → T002 → T003, T004 are strictly sequential within `postmortem.ts`/`types.ts` (each depends on the previous existing in the same two files) — not parallelizable against each other.
- T005-T011 (tests) are mutually parallelizable `[P]` once T001-T004 land (different `it(...)` blocks in the same spec file — safe to write concurrently, sequenced only by the file's own structure).
- T012-T013 depend on T001-T011 all being complete.

## Parallel Example

```
# After T001-T004 are done, T005-T011 can be authored together:
Task: "Test: single member-uploaded artifact appears... T005"
Task: "Test: edge-agent artifact attributed to same identity... T006"
Task: "Test: identical bytes collapse to one entry... T007"
Task: "Test: zero-artifact incident unaffected... T008"
Task: "Test: contribution accounting includes artifact shares... T009"
Task: "Test: malformed uploader degrades honestly... T010"
Task: "Test: guest uploader attributed correctly... T011"
```

## Implementation Strategy

**MVP = the whole feature** (T001-T011): this is a single, small, independently
shippable increment — there is no meaningful smaller slice, and no second user
story to sequence after it. T012-T013 are the regression/documentation close-out.
