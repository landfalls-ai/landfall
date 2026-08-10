# Tasks: One-Command AWS Onboarding from the landfall CLI

**Input**: Design documents from `/specs/081-cli-connect-aws/`
**Prerequisites**: plan.md, spec.md, research.md (R1–R7), data-model.md, contracts/README.md

**Tests**: INCLUDED (constitution VII; SC-007 enumerates the failure-mode matrix). Tests first
where they can fail meaningfully against absent behavior.

**Organization**: by user story; cross-repo tasks are marked **[CLI-REPO]** (implemented in the
`landfalls-ai/landfall-cli` clone, shipped as that repo's own PR). **OPERATOR** tasks may trail.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [x] T001 Confirm working clone of `landfalls-ai/landfall-cli` in the scratchpad (`git pull`, `npm ci` if needed) and that `node --test` passes clean pre-change (its own baseline)

## Phase 2: Foundational

*(none — both repos' scaffolding already exists; stories are independent)*

## Phase 3: User Story 1 — The platform tells the CLI its principal (Priority: P1)

**Goal**: `GET /o/:slug/integrations/aws/onboarding-info` — admin-gated, read-only, secretless,
derived + cached, honest not-available path.

- [x] T002 [P] [US1] Unit spec `apps/core-api/src/integrations/aws-onboarding-info.spec.ts` (write FIRST): assumed-role ARN → role-principal mapping (incl. pass-through for a non-assumed-role ARN), in-process caching (one STS send across repeated calls), credential-chain failure → `{available:false, reason}` (never a throw), response never contains a secret key
- [x] T003 [US1] Implement `awsOnboardingInfo()` in `apps/core-api/src/integrations/integrations.service.ts` (STS client from `libs/integrations`' existing dep, injectable factory for tests; cache; ARN mapping per data-model.md) and `GET aws/onboarding-info` in `integrations.controller.ts` under the controller's existing admin gate — contracts §1
- [x] T004 [US1] Extend `apps/core-api/test/integration/integrations.integration-spec.ts`: admin gets the info shape (or honest `available:false` in the containerized env), non-admin refused identically to sibling admin routes, response body has no secret-shaped keys

**Checkpoint**: monorepo slice mergeable alone (FR-015)

## Phase 4: User Story 2 — `landfall connect aws` end to end (Priority: P1) 🎯 MVP

**Goal**: the one-command flow with every SC-007 failure mode enumerated and tested.

- [x] T005 [P] [US2] [CLI-REPO] Tests FIRST in `test/connect.test.mjs` (injected fetch/spawn/prompt): no-session stop; `--org` mismatch guard; 404-info degrade; `available:false` degrade; missing `aws` binary (ENOENT) actionable message; preflight identity failure; checksum mismatch ⇒ zero spawns (SC-004); deploy failure surfaces the tool's stderr + resume line; RoleArn extraction; collision refusal naming the existing connection; happy path registers + health-checks + echoes account; external id never appears in any log/echo output (assert on captured output); member-id validation; terraform snippet content + ARN shape re-prompt
- [x] T006 [US2] [CLI-REPO] Implement `src/connect/aws.mjs`: template pin `{tag:'v0.1.0', sha256:'c075540b168619f61416d6a5474d222474b38e5040158c2625fc5afcba784ae7'}`, fetch+verify, `aws` invocations (`--version`, `sts get-caller-identity`, `cloudformation deploy`, `describe-stacks` RoleArn) via injectable spawn (argv arrays, shell:false), ARN/account-id validators, terraform snippet + member-instruction renderers — research R3/R4
- [x] T007 [US2] [CLI-REPO] Implement `src/connect/commands.mjs`: the flow orchestration per contracts §2 (session → org echo/guard → info fetch → preflight → external id → create → collision check → register → health check → account report; failure prose per FR-011/FR-014; region resolution order per spec edge case)
- [x] T008 [US2] [CLI-REPO] Wire dispatch + usage/help text in `bin/landfall.mjs` (the install/hooks voice); ensure `node --test` green incl. the repo's own no-monorepo-coupling and help tests
- [x] T009 [US2] [CLI-REPO] Open the `landfall-cli` PR (branch `connect-aws`, PR body maps FRs→tests, notes zero new deps per SC-003)

**Checkpoint**: MVP demonstrable against any deployment carrying US1

## Phase 5: User Story 3 — `--terraform` variant (Priority: P2)

- [x] T010 [US3] [CLI-REPO] Covered by T005/T006/T007's terraform cases — verify the variant end-to-end in `node --test` output and `--help` documents it (folded into the same CLI PR)

## Phase 6: User Story 4 — Multi-account declaration (Priority: P2)

- [x] T011 [US4] [CLI-REPO] Covered by T005/T007's member cases — verify `--management --member` validation, registration config (memberRoleName default `landfall-readonly`), and the printed per-member instruction (folded into the same CLI PR)

## Phase 7: User Story 5 — Docs lead with the command (Priority: P3, AFTER the CLI release)

- [x] T012 **OPERATOR** CLI release per `RELEASING.md` — DONE 2026-08-10: v0.2.0 tagged, tap formula bumped (sha256 edcb8f04…), brew-verified 0.1.1→0.2.0 with `connect aws` in the shipped help
- [x] T013 [US5] Update `apps/docs/src/pages/integrations/Aws.tsx`: happy path = `brew install landfall && landfall login && landfall connect aws`; current inline commands demoted to "Manual alternative"; own monorepo PR (FR-016, constitution v1.1.0)
- [ ] T014 **OPERATOR** End-to-end on dev + scratch account per quickstart.md (SC-001/SC-002); comment results on #1168 and close it

## Phase 8: Polish

- [x] T015 Monorepo verify gate green (affected lint/typecheck/test) + extended integration spec green; CLI `node --test` green; update #1168 with the PR links and rollout state

## Dependencies & Execution Order

T001 → {US1: T002→T003→T004} ∥ {US2: T005→T006/T007→T008→T009} → T010/T011 (same CLI PR) →
T012 (operator) → T013 → T014 (operator) → T015. US1 and US2 are independent until the live
end-to-end; the CLI degrades against platforms without US1 (FR-015).

## Implementation Strategy

Monorepo slice merges first on its own PR (this repo's pipeline). The CLI work happens in the
scratchpad clone and ships as a `landfall-cli` PR — merged there per that repo's own checks; the
release tag is the one operator gate. Docs land only after the release exists (an honest FR-016
rather than documentation of vaporware).
