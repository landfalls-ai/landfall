# Quickstart: Artifacts Considered in the Postmortem Summary

## Automated verification (`libs/scribe/src/postmortem.spec.ts`)

Add these cases to the existing spec file, following its existing style (feed a
synthetic `ScribeEvent[]` into `buildPostmortem()`, assert on the returned
`PostmortemDraft`):

1. **Single member-uploaded artifact appears in the draft** (SC-001, Scenario 1)
   — one `artifact.shared` event with `kind: 'member'`; assert
   `draft.artifacts` has length 1 with the right `filename`/`sharer.displayName`/
   `sharedAt`.

2. **Edge-agent-uploaded artifact is attributed to the same agent identity used
   elsewhere** (SC-002, Scenario 2) — an `edge.finding` and an `artifact.shared`
   sharing the same `humanActorId`+`agentInstanceId`; assert both land in the
   SAME `ParticipantSection` (one entry in `draft.participants`, not two), and
   that entry's `contributions` counts both.

3. **Identical bytes shared twice collapse to one entry** (SC-003, Scenario 3) —
   two `artifact.shared` events with the same `sha256` in their payload; assert
   `draft.artifacts.length === 1`.

4. **Zero-artifact incident is byte-for-byte unaffected** (SC-004, Scenario 4) —
   an event list with no `artifact.shared` events (reuse an existing fixture from
   the current spec file); assert `draft.artifacts` is `[]` and every other field
   of the returned draft is identical to the pre-change snapshot (a literal
   before/after diff of the whole object, not just a spot check — this is what
   proves the regression bar, not merely a plausible-looking assertion).

5. **Contribution accounting includes artifact shares** (SC-005, Scenario 5) —
   a participant whose ONLY event is `artifact.shared`; assert their
   `ParticipantSection.contributions === 1` and `items` contains the
   `shared artifact: <filename>` label.

6. **Malformed/unidentifiable uploader degrades honestly** (Edge Case 2) — an
   `artifact.shared` event with no `humanActorId` in its payload; assert
   `buildPostmortem()` does not throw, and the artifact still appears in
   `draft.artifacts` (via `projectArtifacts`'s own honest-placeholder fallback)
   even though it contributes to no `ParticipantSection`.

7. **Guest uploader attributed correctly** (Edge Case 1) — an `artifact.shared`
   event with `kind: 'guest'`; assert the resulting `ParticipantSection.kind`
   is `'guest'`, not defaulted to `'member'` or omitted.

Run: `pnpm nx test scribe` (unit only — `buildPostmortem()` has zero I/O, so no
Testcontainers integration spec is needed for this feature; SC-001 through
SC-005 are each provable as a pure function test).

## Manual verification (optional, live)

1. In a live war room, upload an artifact (`upload_artifact` via an edge agent,
   or the web UI's own share action).
2. Resolve the incident and generate its postmortem draft (whatever surface
   already calls `buildPostmortem()` — unchanged by this feature).
3. Confirm the artifact's filename, uploader, and timestamp appear in the
   draft's `artifacts` array, and that the uploader's `ParticipantSection`
   contribution count increased by one.

## Regression check

Run the full existing `libs/scribe` suite (`pnpm nx test scribe`) before and
after the change and diff the two runs — every existing test (voice, on-call,
vetting, remediation, widgets) must remain green and byte-identical in its
assertions, since this feature touches only the `default:` case's dead branch
and adds one new field. This is the same "unmodified pre-existing suite passes"
discipline used throughout this codebase's own feature history (e.g. feature
046 SC-010, feature 048 SC-005).
