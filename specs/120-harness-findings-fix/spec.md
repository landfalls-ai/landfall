# Feature Specification: Local Investigation Harness — Findings Fix Pass

**Feature Branch**: `20260821-harness-findings-fix`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "A follow-up to feature 119 (Local Investigation & Validation Harness) addressing the honest gaps its own first live run recorded rather than left open: (1) the harness currently has no guard against a second concurrent invocation, and a real live run showed two concurrent invocations starving one shared local Ollama instance. (2) The org-memory citation carry-forward check was never observed reaching a real pass in a clean, uncontended run. (3) Three of the six registered scenarios still carry only guessed expected-widget-kind values, never corrected against real observed agent behavior. (4) No clean, single-invocation, full end-to-end run covering all six scenarios has ever completed. Fix, verify, and record honestly, not just document."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The harness refuses to run twice at once (Priority: P1)

An engineer who forgets a harness run is already going (or starts one from a second
terminal by mistake) wants to be told immediately, clearly, that another run is already
using the local model — not to watch both runs silently degrade each other's results for
ten-plus minutes before finding out.

**Why this priority**: This is the direct root cause behind three of feature 119's own
recorded honest gaps (an unfinished investigation, a failed chat-reply check, an
unverified org-memory citation) — fixing it is the precondition for every other story in
this pass actually being measurable.

**Independent Test**: Start one harness run, then attempt to start a second while the
first is still going; confirm the second refuses immediately with a clear reason, and the
first is unaffected.

**Acceptance Scenarios**:

1. **Given** a harness run is already in progress, **When** an engineer starts a second
   run, **Then** the second refuses immediately with a message naming the already-running
   invocation, rather than starting and silently competing for the same local model.
2. **Given** no harness run is in progress, **When** an engineer starts one, **Then** it
   starts normally with no false "already running" refusal.
3. **Given** a harness run crashed or was killed without cleaning up after itself,
   **When** an engineer starts a new run, **Then** the new run is not permanently blocked
   by a stale lock from the dead run.

---

### User Story 2 - Org-memory citation carry-forward gets a real, clean verification (Priority: P1)

An engineer wants to know, for real, whether org memory captured from one investigation
is actually cited by a later related one — this was never observed to a real pass or fail
before now, only asserted as "the mechanism should work" from reading source.

**Why this priority**: This is feature 119's own most consequential unverified claim — a
whole user story (US5) whose real-world outcome was unknown going into this pass.

**Independent Test**: With Story 1's concurrency guard in place, run the org-memory
sequence alone (no competing run) and observe its real, final pass/fail result.

**Acceptance Scenarios**:

1. **Given** the concurrency guard prevents interference, **When** the org-memory
   sequence runs to completion, **Then** its real result (pass or fail, with evidence) is
   recorded — not re-asserted from source reading alone.
2. **Given** the clean run reveals a real defect (not environmental contention),
   **When** the engineer reviews the result, **Then** that defect is fixed and the
   sequence re-run to confirm the fix, not just documented as a known gap.

---

### User Story 3 - Every scenario's expected widgets match real observed behavior (Priority: P2)

An engineer wants every registered scenario's "what widgets should this produce" data to
reflect what the local model actually built when it ran, not an untested guess — the same
correction already applied to one scenario (`db-pool-exhaustion`) after its first live
run, now extended to the rest.

**Why this priority**: An unverified guess makes the dashboard-widget check unreliable for
3 of 6 scenarios — a real regression there could pass or fail for the wrong reason.
Independent of Stories 1/2's concurrency and org-memory work.

**Independent Test**: Run each of the three not-yet-corrected scenarios once, observe its
real widget output, and update that scenario's expectation to match.

**Acceptance Scenarios**:

1. **Given** a scenario whose expected widgets were only ever guessed, **When** it is run
   once cleanly, **Then** its expectation is corrected to the real observed widget kinds.
2. **Given** all three scenarios have been corrected, **When** each is run again, **Then**
   its dashboard-widgets check passes against the now-real expectation.

---

### User Story 4 - One clean full run covers all six scenarios (Priority: P2)

An engineer wants to know the harness actually completes a full pass across every
registered scenario without interference, at least once — the closest thing this feature
has to a real acceptance run, never yet completed end to end.

**Why this priority**: Depends on Stories 1-3 (the concurrency guard, and corrected
expectations) to be meaningful rather than repeat the same contention/guesswork issues.

**Independent Test**: Trigger the harness's own full rotation (no `--scenario` filter)
once, uninterrupted, and record the real per-scenario outcome.

**Acceptance Scenarios**:

1. **Given** the concurrency guard and corrected expectations are in place, **When** a
   full rotation runs, **Then** each scenario's real result is recorded, and any further
   real defect it surfaces is fixed (not merely logged) before this pass is considered
   done.

---

### Edge Cases

- What happens if the concurrency guard itself is left stale after a crash (Story 1,
  Scenario 3)? A new run must not be permanently blocked — the guard must recognize a
  dead prior run and proceed, not require manual cleanup every time.
- What happens if the org-memory clean run (Story 2) still fails for a reason that turns
  out to be environmental (e.g. a still-cold local model) rather than a real defect? That
  distinction must be recorded honestly, the same way feature 119's own gaps were —
  neither claimed as a pass nor left unexplained.
- What happens if correcting one scenario's expected widgets (Story 3) reveals the
  scenario's own fault data doesn't actually exercise the root cause it claims to? That's
  a real defect in the scenario itself, not just its expectation, and must be fixed, not
  papered over by lowering the expectation to match wrong behavior.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The harness MUST detect that another invocation is already running against
  the same local environment and refuse to start a second one, with a message identifying
  the conflict.
- **FR-002**: The concurrency guard MUST NOT permanently block new runs after a prior run
  ended abnormally (crash/kill) without releasing it.
- **FR-003**: The org-memory citation sequence MUST be run to completion at least once
  with no concurrent interference, and its real result (not an assumption) recorded.
- **FR-004**: If that clean run surfaces a real defect (not environmental contention), it
  MUST be fixed and the sequence re-run to confirm the fix before this pass is done.
- **FR-005**: Each of the three scenarios whose expected-widget data was only ever guessed
  (`queue-backlog`, `cache-stampede`, `adversarial-misleading`) MUST be run at least once
  cleanly, and its expectation corrected to match real observed output.
- **FR-006**: A full, uninterrupted run covering all six registered scenarios MUST
  complete at least once, with each scenario's real outcome recorded.
- **FR-007**: Any further real defect either the org-memory clean run or the full run
  surfaces MUST be fixed within this pass, not only documented as a new gap — this pass
  exists specifically to close out feature 119's recorded gaps, not add new ones without
  attempting them.

### Key Entities

- **Concurrency guard**: A marker of "a harness run is currently using the local
  environment," checked before a new run starts and cleared when a run ends (including
  abnormally).
- **Clean run**: A harness invocation with no other invocation running concurrently
  against the same local environment — the precondition every other story in this pass
  depends on being meaningful.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Starting a second harness run while one is already in progress is refused
  within seconds, with a clear reason, in 100% of attempts.
- **SC-002**: A crashed/killed prior run never blocks a subsequent run from starting.
- **SC-003**: The org-memory citation carry-forward story has a real, recorded pass/fail
  outcome from a clean run — not an unverified assumption — by the end of this pass.
- **SC-004**: All six registered scenarios have expected-widget data corrected from real
  observed behavior, not a guess, by the end of this pass.
- **SC-005**: A full six-scenario run has completed at least once with every scenario's
  real outcome recorded.

## Assumptions

- This pass reuses feature 119's existing harness, checks, and scenarios — it does not
  add new scenarios or new checks, only fixes the four recorded gaps.
- "Fixed" for a real defect found during this pass means: fixed and re-verified with
  another clean run showing the fix worked, not just a code change.
- Given the local model's own real, variable per-investigation duration (observed 381s-
  600s+ for one scenario alone), a clean run covering all six scenarios plus the
  org-memory sequence's own extra investigations may take on the order of an hour of
  real wall-clock time — this is expected and not itself treated as a defect.
- This remains internal engineering/validation tooling — the same Constitution Check
  disposition as feature 119 applies (Principle III N/A, no new integration).
