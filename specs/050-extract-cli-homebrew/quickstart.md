# Quickstart: Extract Landfall CLI to a Public Repo + Homebrew Tap

## Prerequisite check (verified 2026-08-03, during planning)

- The `landfalls-ai` GitHub organization **already exists** (created 2026-08-03) — no manual
  org-creation step is needed.
- The implementer's `gh` CLI is authenticated as `pickjonathan`, who is an **admin** of
  `landfalls-ai` — repo creation can go through `gh repo create landfalls-ai/<name> --public`
  directly; no manual GitHub web UI step is required for that either.
- Neither `landfall-cli` nor `homebrew-landfall` exists yet under the org (0 repos currently).

Given this, the only genuinely human-gated steps left are the ones listed below under
"Confirm before executing" — everything else is scriptable.

## Runbook (implementation order)

1. **Extract the code** (research.md R1): try `git subtree split -P libs/edge-bridge -b
   landfall-cli-export` from a scratch clone; if unavailable/messy, fall back to a plain
   `cp -R libs/edge-bridge/{bin,src,test} <new-checkout>/` clean copy.
2. **Create `landfalls-ai/landfall-cli`** (public), push the extracted tree with a fresh
   `package.json` (`name: "landfall-cli"`, `bin: {"landfall": "./bin/landfall.mjs"}`), an adapted
   `README.md`, a new `RELEASING.md` (research.md R3), and a minimal `.github/workflows/test.yml`
   running `node --test 'test/**/*.test.mjs'`.
3. **Verify FR-004 in total isolation**: clone `landfall-cli` fresh (nowhere near the monorepo
   checkout) and run its test suite there — this is the actual verification SC-002/SC-005 require,
   not an assumption.
4. **Cut the first release**: tag `v0.1.0`, push the tag (research.md R3 steps 1-3).
5. **Create `landfalls-ai/homebrew-landfall`** (public), add `Formula/landfall.rb` pointing at
   `v0.1.0` with its computed sha256 (research.md R2/R3).
6. **Verify User Story 1 for real**: on a machine (or a scratch container) with no monorepo
   checkout, `brew tap landfalls-ai/landfall && brew install landfall`, then join a real war room
   via a share link.
7. **Fix the core-api coupling** (research.md R4): add the pinned git devDependency to
   `apps/core-api/package.json`, update `edge-live-investigation.integration-spec.ts`'s
   `LANDFALL_BIN` resolution, run that integration test and confirm it still passes against the
   *external* binary.
8. **Update monorepo docs**: `EDGE_AGENT_INTEGRATION.md`, `README.md`, `demos/CTF-GAME.md`
   (research.md R5) — point at the public artifact.
9. **Delete `libs/edge-bridge`** from the monorepo (only after steps 3, 6, and 7 all pass).

## Confirm before executing (hard-to-reverse / externally visible)

Per this session's own operating rules, each of these gets an explicit go-ahead before it happens,
not a silent assumption of consent from "kick off the spec":

- Creating the two public repositories under `landfalls-ai` (step 2, step 5).
- Pushing code to them / making the first commit public.
- Tagging and pushing the first real release (step 4).
- Deleting `libs/edge-bridge` from this monorepo (step 9) — irreversible in the sense that it
  removes the fallback of "just run it from here" if anything about the new repos turns out wrong.

## Validating this feature (for whoever implements/reviews it)

- SC-001 (5-minute install-to-join): time steps 6 end-to-end on a genuinely clean machine.
- SC-002/SC-005 (zero monorepo coupling): step 3's isolated clone-and-test run is the actual proof;
  a CI check in `landfall-cli` that greps for any `../` path escaping the repo root, or any
  reference to `libs/`/`apps/`, catches regressions going forward.
- SC-003 (repeatable release): follow `RELEASING.md` verbatim for a *second* release and confirm
  no step required knowledge that wasn't written down.
- SC-004 (no stale doc references): `grep -rn "libs/edge-bridge" --include=*.md .` outside
  historical `specs/*/` should return nothing once step 8 is done.
