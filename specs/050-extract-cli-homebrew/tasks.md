---

description: "Task list for Extract Landfall CLI to a Public Repo + Homebrew Tap"
---

# Tasks: Extract Landfall CLI to a Public Repo + Homebrew Tap

**Input**: Design documents from `/specs/050-extract-cli-homebrew/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/homebrew-formula.md, quickstart.md

**Tests**: Verification-as-tasks, not unit tests — this feature relocates working code and stands
up real external infrastructure (two GitHub repos, a Homebrew tap); "tests" here are the
acceptance-scenario checks from spec.md plus the structural "no monorepo coupling" check
(FR-004/SC-002/SC-005), executed for real rather than mocked.

**⚠️ [CONFIRM] marker**: tasks tagged `[CONFIRM]` take a real, hard-to-reverse, externally-visible
action (creating a public repo, pushing the first commit, tagging a release, deleting
`libs/edge-bridge`) — per quickstart.md, get explicit go-ahead before executing each one, even
though this plan already authorizes the feature as a whole.

**Organization**: Tasks are grouped by user story (spec.md priorities P1/P2/P3) so each story is
independently verifiable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files/repos, no unmet dependency)
- **[Story]**: US1 / US2 / US3, per spec.md
- File paths are exact; a bare repo name (e.g. `landfall-cli/`) means a path inside that new repo

---

## Phase 1: Setup

- [X] T001 Re-verify prerequisites before starting: `gh api orgs/landfalls-ai` (org exists,
      confirmed 2026-08-03 during planning), `gh api user/memberships/orgs/landfalls-ai` (admin
      access, confirmed), `gh api orgs/landfalls-ai/repos` (neither `landfall-cli` nor
      `homebrew-landfall` exists yet, confirmed) — re-check in case time has passed since planning.

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story can be verified until `landfall-cli` exists, is proven isolated,
and has a first release — every story needs at least that much to test against.

- [X] T002 Extract `libs/edge-bridge`'s `bin/`, `src/`, `test/` into a local staging checkout:
      attempt `git subtree split -P libs/edge-bridge -b landfall-cli-export` first (research.md
      R1); if unavailable or the resulting history is unusable, fall back to a clean `cp -R` copy
      with no history. Record which approach was actually used.
- [X] T003 **[CONFIRM]** Create the public repo `landfalls-ai/landfall-cli` (`gh repo create
      landfalls-ai/landfall-cli --public`) and push the extracted tree as its initial commit(s).
- [X] T004 [P] Write `landfall-cli/package.json` (`name: "landfall-cli"`, `type: "module"`,
      `bin: {"landfall": "./bin/landfall.mjs"}`, dependency on `socket.io-client` only — unchanged
      from `libs/edge-bridge/package.json`).
- [X] T005 [P] Adapt `landfall-cli/README.md` from `libs/edge-bridge/README.md`: drop the
      monorepo-checkout-specific "auto-registered per harness from this checkout" framing (already
      superseded by feature 049's `landfall install`), keep the rest (the live-investigation loop,
      guarantees, direct-CLI reference) as-is.
- [X] T006 [P] Write `landfall-cli/RELEASING.md` — the manual tag → checksum → Formula-bump
      runbook (research.md R3).
- [X] T007 [P] Write `landfall-cli/.github/workflows/test.yml` — minimal CI: `node --test
      'test/**/*.test.mjs'` on push/PR, no Nx/monorepo tooling.
- [X] T008 Add a structural "no monorepo coupling" check inside `landfall-cli` (a CI/test step
      that fails if any file references a `libs/`, `apps/`, or `../`-escaping monorepo path) —
      turns the data-model.md invariant into something that catches a *future* regression, not
      just today's one-time verification.
- [X] T009 Verify FR-004/SC-002/SC-005 for real: clone `landfall-cli` into a directory with no
      relationship to the monorepo checkout and run its full test suite there. Record the result
      in the PR/commit description — this is the actual proof, not an assumption.
- [X] T010 **[CONFIRM]** Tag and push `landfall-cli`'s first release, `v0.1.0`.

**Checkpoint**: `landfall-cli` exists publicly, is verified independent, and has a taggable
release — every user story below can now be verified.

---

## Phase 3: User Story 1 - Install the CLI without the private monorepo (Priority: P1) 🎯 MVP

**Goal**: `brew tap landfalls-ai/landfall && brew install landfall` works end to end for someone
with no access to the private monorepo.

**Independent Test**: per spec.md — install on a clean machine, then join a war room via share link.

- [X] T011 [P] [US1] Write `homebrew-landfall/Formula/landfall.rb` (research.md R2) pointing at
      `landfall-cli`'s `v0.1.0` tarball with its computed `sha256`.
- [X] T012 [P] [US1] Write `homebrew-landfall/README.md` documenting the tap/install commands.
- [X] T013 [US1] **[CONFIRM]** Create the public repo `landfalls-ai/homebrew-landfall` and push
      the Formula + README.
- [X] T014 [US1] Verify Acceptance Scenario 1: on a machine/container with no monorepo checkout,
      `brew tap landfalls-ai/landfall && brew install landfall` succeeds and `landfall` resolves
      on PATH.
- [X] T015 [US1] Verify Acceptance Scenario 2: run `landfall install` from the brew-installed
      binary; confirm feature 049's harness detection/registration behaves identically to running
      it from inside the monorepo.
- [X] T016 [US1] Verify Acceptance Scenario 3: using a real war-room share link, run `landfall
      serve --link <url>` from the brew-installed binary and confirm it joins as an investigator.

**Checkpoint**: User Story 1 fully functional and independently verified — this is the MVP.

---

## Phase 4: User Story 2 - Publish a new CLI version (Priority: P2)

**Goal**: a maintainer can ship a `landfall-cli` change to existing Homebrew installs via the
documented runbook, with no improvised steps.

**Independent Test**: per spec.md — cut a new release, update the Formula, `brew upgrade` picks it up.

- [X] T017 [US2] Make one small, real change in `landfall-cli` (e.g. a README correction or a
      genuine patch fix) — something legitimate to release, not a no-op.
- [X] T018 [US2] Follow `RELEASING.md` verbatim to cut `v0.1.1`: tag, push, compute the new
      tarball's `sha256`.
- [X] T019 [US2] Bump `homebrew-landfall/Formula/landfall.rb` to `v0.1.1` (new `url` + `sha256`),
      commit, push.
- [X] T020 [US2] Verify the acceptance scenario: on a machine that already has `v0.1.0` installed,
      `brew upgrade landfall` resolves to `v0.1.1`.
- [X] T021 [US2] Record in `RELEASING.md` any step from T018-T020 that had to be improvised or
      wasn't already written down — closing the loop on SC-003 ("no undocumented manual steps").

**Checkpoint**: User Stories 1 and 2 both independently verified — the distribution channel is
provably alive, not a one-time snapshot.

---

## Phase 5: User Story 3 - Monorepo teammates aren't stranded (Priority: P3)

**Goal**: the hidden `apps/core-api` coupling (research.md R4) is fixed, monorepo docs point at
the public artifact, and nobody following them hits a silently broken relative path.

**Independent Test**: per spec.md — follow the updated in-repo instructions and end up with a
working CLI.

- [X] T022 [P] [US3] Add `"landfall-cli": "github:landfalls-ai/landfall-cli#v0.1.1"` to `apps/core-api/package.json`'s `devDependencies`.
- [X] T023 [US3] Update `apps/core-api/test/integration/edge-live-investigation.integration-spec.ts`'s
      `LANDFALL_BIN` constant to resolve `node_modules/landfall-cli/bin/landfall.mjs` instead of
      the old `resolve(REPO_ROOT, 'libs', 'edge-bridge', 'bin', 'landfall.mjs')` path.
- [X] T024 [US3] Run that integration test and confirm it still passes, now driving the
      externally-sourced binary instead of the in-monorepo one.
- [X] T025 [P] [US3] Update `EDGE_AGENT_INTEGRATION.md` to point at `landfall-cli`/Homebrew
      instead of the old relative path (research.md R5).
- [X] T026 [P] [US3] Update root `README.md`'s architecture/libs inventory line (~line 93) to
      remove or relabel `edge-bridge` now that it isn't a monorepo library.
- [X] T027 [P] [US3] Update `demos/CTF-GAME.md`'s `claude mcp add` snippet to reference the
      installed `landfall` binary instead of the monorepo-relative path.
- [X] T028 [US3] Verify the acceptance scenarios: a teammate following the updated docs ends up
      with a working `landfall` CLI equivalent to what feature 049 provided.

**Checkpoint**: all three user stories independently verified.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T029 **[CONFIRM]** Delete `libs/edge-bridge` from the monorepo — only after T009 (isolation
      verified), T014-T016 (US1 verified), T020 (US2 verified), and T024 (core-api fix verified)
      all pass. This is quickstart.md's explicit ordering; deleting earlier removes the fallback
      of "just run it from here" before its replacement is proven.
- [X] T030 Confirm no further `CLAUDE.md` changes are needed beyond the Active-plan pointer
      already updated during planning (research.md R5's scoping: historical entries are not rewritten).
- [X] T031 Run `grep -rn "libs/edge-bridge" --include=*.md .` outside historical `specs/*/` and
      confirm zero results (SC-004).
- [X] T032 Final full verification pass: re-run US1/US2/US3's Independent Tests once more now
      that `libs/edge-bridge` is actually gone, confirming nothing silently regressed.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup; blocks every user story — none of US1/US2/US3 can
  be verified without a published, isolation-proven `landfall-cli` release to point at.
- **User Stories (Phase 3-5)**: US1 depends only on Foundational. US2 depends on US1's Formula/tap
  already existing (it upgrades the same installation US1 created). US3's doc/coupling fixes are
  independent of US1/US2 but its *verification* (T028) is more convincing once US1 has already
  proven the artifact installable.
- **Polish (Phase 6)**: depends on all three user stories passing — T029's deletion explicitly
  gates on T009/T014-16/T020/T024.

### Parallel Opportunities

- T004-T007 (Foundational: package.json, README, RELEASING.md, CI workflow) — four distinct new
  files in the same new repo, no cross-dependency.
- T011-T012 (US1: Formula + tap README) — distinct files.
- T022, T025, T026, T027 (US3: devDependency + three doc files) — four distinct files, no
  cross-dependency (T023's test-file edit depends on T022's devDependency existing first, so it
  is not marked [P] with them).

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (Setup) → Phase 2 (Foundational, through T010's first release) → Phase 3 (US1).
2. Stop and validate: a real `brew install` on a genuinely clean machine, joining a real war room.
3. Do **not** run Phase 6's deletion (T029) yet — `libs/edge-bridge` stays as the safety net until
   US2 and US3 are also verified.

### Incremental Delivery

1. Setup + Foundational → `landfall-cli` live, isolated, released.
2. US1 → validate real `brew install` → this is the MVP (public distribution exists).
3. US2 → validate a real second release reaches an existing install → the channel is provably alive.
4. US3 → fix the core-api coupling, repoint monorepo docs → nothing is silently stranded.
5. Polish (T029-T032) → delete the old path only now that all three stories are proven, confirm
   zero stale references, re-verify everything once more post-deletion.

## Notes

- [P] tasks touch different files/repos and have no unmet dependency within their phase.
- `[CONFIRM]` tasks are the actual go/no-go points of this feature — everything else is either
  writing a file or verifying something already written.
- Avoid: deleting `libs/edge-bridge` before every story that depends on its replacement has been
  independently verified (T029's explicit ordering exists precisely to prevent this).
