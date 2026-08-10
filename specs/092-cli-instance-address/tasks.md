# Tasks: One coherent Landfall address for the shipped CLI

**Input**: Design documents from `/specs/092-cli-instance-address/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Test tasks ARE included. The CLI repo already runs `node --test`, and contract
§7 makes one test structurally load-bearing: SC-004 (exactly one notion of "where Landfall
is", currently four) cannot be held by review, because four separate features each added a
private default in good faith. That guard is a requirement, not a nicety.

**Organization**: Grouped by user story so each is independently implementable and
testable. Two repositories are involved; every task names which.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1 through US5, mapping to spec.md
- **[CLI]** / **[MONO]**: which repository. `[CLI]` is `landfalls-ai/landfall-cli`; `[MONO]` is this monorepo
- **[OPERATOR]**: requires a human with credentials or judgement; cannot be automated

## Path Conventions

- `[CLI]` paths are relative to the `landfall-cli` repository root
- `[MONO]` paths are relative to this monorepo root

---

## Phase 1: Setup

**Purpose**: working copies and a reproduced baseline, so "fixed" is provable against a
known "broken".

- [ ] T001 [OPERATOR] Clone `landfalls-ai/landfall-cli` and confirm write access; the fix spans two repositories and the CLI one is public
- [ ] T002 Reproduce the defect on a clean machine and capture the output: `landfall login` with no Landfall environment variables set must print a `localhost:5173` address and fail in the browser. This is the "before" that SC-001 is measured against
- [ ] T003 [P] Record the current values for the two counted success criteria: addresses that resolve (expect 2 of 4, SC-003) and distinct notions of "where Landfall is" (expect 4, SC-004), so the improvement is measured rather than asserted

---

## Phase 2: Foundational (BLOCKING: infrastructure must exist first)

**Purpose**: the hostnames must resolve and serve before any CLI change can be tested
against them, and before Caddy can obtain a certificate at all.

xsucceed until the hostname already resolves to the instance. DNS precedes Caddy. Applying
Caddy first burns Let's Encrypt rate limits on guaranteed failures.

> **Standing warning from `CLAUDE.md`**: an untargeted `terraform apply` in `envs/dev` can
> trigger a local Docker build and ECR push the moment `app_source_revision` has drifted.
> Every apply below is `-target`ed, and the plan is read before applying.

- [x] T004 [MONO] Add `app.landfalls.ai` to `additional_aliases` on `module "static_site_web"` in `deploy/aws/envs/dev/main.tf`; the module already threads this through ACM SANs, CloudFront aliases and a Route53 record per alias, proven by `www.landfalls.ai` on marketing
- [x] T005 [P] [MONO] Add `docs.landfalls.ai` to `additional_aliases` on `module "static_site_docs"` in `deploy/aws/envs/dev/main.tf`
- [x] T006 [MONO] [OPERATOR] Run `terraform plan -target=module.static_site_web -target=module.static_site_docs` in `deploy/aws/envs/dev`; confirm the plan shows only certificate revalidation and alias additions, then apply
- [x] T007 [OPERATOR] Wait for CloudFront propagation (5 to 15 minutes) and verify: `dig +short app.landfalls.ai` and `docs.landfalls.ai` both resolve, and both serve 200 over HTTPS. A 5xx immediately after apply is expected, not a failure
- [x] T008 [MONO] Add an `api.landfalls.ai` A record pointing at the app instance's Elastic IP, reusing `module "dns/record"` in `deploy/aws/envs/dev/main.tf` exactly as `dns_record_api` already does for `api-dev`
- [x] T009 [MONO] [OPERATOR] Apply the A record with `-target`, then verify `dig +short api.landfalls.ai` resolves **before** touching Caddy. This verification is the gate T010 depends on
- [x] T010 [MONO] Change `deploy/aws/modules/app_instance/templates/Caddyfile.tftpl` so the API site block serves more than one hostname, and thread the additional name through `modules/app_instance/main.tf` and its `variables.tf` alongside the existing `api_domain`
- [x] T011 [MONO] [OPERATOR] Roll the Caddy config to the instance and confirm it obtains a certificate for the new name. **Done, and it needed a step this task did not anticipate**: `terraform apply` updated the Caddyfile SSM parameter and the compose redeploy recreated core-api, but left Caddy `Up 3 days`, still serving the pre-092 config from memory. Compose does not recreate a service whose own definition is unchanged, and `caddy reload` is unavailable because the Caddyfile sets `admin off`. Fixed with `docker compose up -d --force-recreate caddy`; the certificate issued within 15 seconds afterwards. **Any future change to the Caddyfile needs this same force-recreate**, or it silently does nothing
- [x] T012 [OPERATOR] Verify no regression on the existing hostnames (FR-015): `dev.landfalls.ai`, `api-dev.landfalls.ai` and `docs-dev.landfalls.ai` all still resolve and serve

**Checkpoint**: all three new hostnames live, all three old ones intact. The CLI work can now be tested against something real.

---

## Phase 3: User Story 1 (P1): A new customer signs in successfully

**Goal**: a clean machine goes from install to signed in with zero configuration.

**Independent test**: on a machine with no Landfall environment variables and no local stack, install and run the sign-in command. Success is a completed sign-in (SC-001, SC-002).

- [ ] T013 [CLI] [US1] Create `src/instance.mjs` with the Instance entity and the built-in `hosted` default (`app.`/`api.`/`docs.landfalls.ai`) per data-model.md, exporting a single resolver that returns all three addresses or fails, never partially resolves
- [ ] T014 [CLI] [US1] Implement the three-level precedence in `src/instance.mjs` exactly as contracts/cli-instance-interface.md §1 defines: per-endpoint env var, then nomination, then built-in default. Per-endpoint env vars stay **highest** so existing local development is unaffected
- [ ] T015 [CLI] [US1] Implement URL validation in `src/instance.mjs`: absolute `http`/`https` only, trailing slash stripped on the way in, and plain `http` refused for a non-loopback host while accepted silently for loopback
- [ ] T016 [P] [CLI] [US1] Write `test/instance.test.mjs` covering precedence order, validation, and that a partial nomination is completed from the level below rather than left undefined
- [ ] T017 [CLI] [US1] Change `src/auth.mjs` to take the web address from `src/instance.mjs`, deleting its own `http://localhost:5173` default at line 40
- [ ] T018 [CLI] [US1] Record the resolved instance into `credentials.json` on successful sign-in, per data-model.md, keeping mode `0600`
- [ ] T019 [CLI] [US1] Verify the "after": on a clean machine the sign-in command prints an `https://app.landfalls.ai` address and completes (SC-001), in under 3 minutes (SC-002)

**Checkpoint**: the reported defect is fixed. This alone is a shippable MVP.

---

## Phase 4: User Story 2 (P2): Every command agrees on where Landfall is

**Goal**: no command silently targets a different address than the session was made against.

**Independent test**: after signing in, exercise every command that contacts Landfall and confirm each resolves to the same instance (SC-003, SC-004).

- [ ] T020 [CLI] [US2] Change `bin/landfall.mjs` to resolve the API address through `src/instance.mjs`, deleting both inline `http://localhost:3001` defaults at lines 80 and 117
- [ ] T021 [P] [CLI] [US2] Change `src/hooks/declare.mjs` to resolve through `src/instance.mjs`, deleting its `DEFAULT_BASE_URL` at line 16
- [ ] T022 [P] [CLI] [US2] Change `src/connect/commands.mjs` to resolve through `src/instance.mjs`, deleting its `DEFAULT_API = 'https://api.landfalls.ai'` at line 30
- [ ] T023 [P] [CLI] [US2] Change `src/connect/aws.mjs` and `src/connect/commands.mjs` so every `https://docs.landfalls.ai` link in a failure message comes from the resolved instance rather than a literal
- [ ] T024 [CLI] [US2] Write `test/no-hardcoded-address.test.mjs`: the structural guard from contracts §7, asserting no file outside `src/instance.mjs` contains a hardcoded Landfall or localhost default. Model it on the repo's existing `test/no-monorepo-coupling.test.mjs`
- [ ] T025 [CLI] [US2] Verify `landfall connect aws` reaches a real API for the first time; it has never worked for anyone, because it targeted a host that did not exist (research R1)
- [ ] T026 [US2] Re-measure the two counted criteria against T003's baseline: every address the CLI can print or contact now resolves (SC-003: 100%, was 50%) and exactly one notion remains (SC-004: 1, was 4)

**Checkpoint**: the fix is complete rather than partial; no failure has merely moved later in the journey.

---

## Phase 5: User Story 3 (P3): A developer or self-hoster points the CLI elsewhere

**Goal**: the capability today's broken defaults provide by accident survives the fix.

**Independent test**: nominate a non-default instance, complete a sign-in and a follow-up command against it, then reset (SC-006).

- [ ] T027 [CLI] [US3] Implement nomination persistence in `src/instance.mjs`: read and write `config.json` in the existing config directory, honouring `XDG_CONFIG_HOME`, kept separate from `credentials.json` so sign-out does not discard the choice
- [ ] T028 [CLI] [US3] Treat a malformed or unreadable `config.json` as absent and say so, rather than failing every command until someone finds and deletes it
- [ ] T029 [CLI] [US3] Add `--url` and `LANDFALL_URL` for a single invocation or shell, per contracts §2
- [ ] T030 [CLI] [US3] Add the `landfall instance` command with `set` and `reset`, where bare `landfall instance` prints the resolved instance **and which precedence level supplied it** (contracts §2; the level is what makes an unexpected address actionable)
- [ ] T031 [P] [CLI] [US3] Extend `test/instance.test.mjs` for persistence across invocations, reset returning to the default, and a malformed config file degrading safely
- [ ] T032 [CLI] [US3] Verify local development is untouched: `LANDFALL_WEB_URL` and `LANDFALL_BASE_URL` still win over everything and still work exactly as before

**Checkpoint**: the fix serves customers without trading away the developers it used to serve.

---

## Phase 6: User Story 4 (P3): A wrong or unreachable address explains itself

**Goal**: failure is actionable in the terminal, never a bare browser error page.

**Independent test**: point the CLI at an unreachable address and confirm the message names the address, the reason and the fix, with exit code 2 (SC-005).

- [ ] T033 [CLI] [US4] Implement the reachability preflight in `src/instance.mjs`, bounded to roughly 3 seconds so it never dominates the 3-minute budget, using Node built-ins only
- [ ] T034 [CLI] [US4] Implement the failure classification from contracts §4 and research R4: DNS failure or refused connection fails hard; **timeout warns and proceeds**, because a strict check would turn a slow link into "the product is broken"
- [ ] T035 [CLI] [US4] Special-case a loopback address with nothing listening, naming it as the local-development default and pointing at `--url`. This is the exact case the operator hit
- [ ] T036 [CLI] [US4] Distinguish "reached but not a Landfall deployment" from "unreachable"; they have different corrections
- [ ] T037 [CLI] [US4] Wire the preflight into `src/auth.mjs` so it runs **before** the browser opens, and return exit code 2 on an unreachable instance per contracts §3
- [ ] T038 [CLI] [US4] Implement the session/instance mismatch message (FR-014): a stored credential whose recorded instance differs from the resolved one, including a pre-existing credential with no recorded instance, prompts an explicit fresh sign-in rather than being presented to a host that never issued it
- [ ] T039 [P] [CLI] [US4] Write tests asserting every failure message contains all three required elements from contracts §5: what was tried, why it failed, and a runnable command that fixes it
- [ ] T040 [CLI] [US4] Verify no browser opens on an address already known to be unreachable, which is the reported defect

**Checkpoint**: the dead end that made this bug unresolvable for the operator is gone.

---

## Phase 7: User Story 5 (P4): Published instructions match what ships

**Goal**: the guide a reader follows is accurate.

**Independent test**: follow the published guide verbatim on a clean machine; no command fails, no version mismatches (SC-007).

- [x] T041 [MONO] [US5] Fix the stale version reference in `apps/docs/src/pages/GettingStarted.tsx`. **Done**: it instructed `#v0.1.1` while the tap shipped `v0.2.0`. Replaced with a `<tag>` placeholder plus a link to the releases page, which is drift-proof; a literal version goes stale on every release and nothing fails when it does
- [x] T042 [MONO] [US5] **BLOCKED ON THE RELEASE (T049), by FR-011.** Document instance nomination in `apps/docs/src/pages/GettingStarted.tsx` (FR-012): the `--url` flag, the `landfall instance` command, and the per-endpoint variables for local development. Cannot ship first: this docs site deploys on every merge to `dev`, so publishing it now would instruct readers to run commands their installed CLI does not have, which is precisely what FR-011 ("documentation MUST match the artifact the installer delivers") forbids. Land it with, or after, the release
- [x] T043 [MONO] [US5] **BLOCKED ON DNS (T007).** Move the docs canonical and social-card metadata in `apps/docs/index.html` from `docs-dev.landfalls.ai` onto `docs.landfalls.ai`. Cannot ship first: pointing a canonical and an `og:image` at a hostname that does not resolve is the exact defect fixed earlier today (a link preview could fetch no image at all). The in-file comment recording *why* it points at the dev host must be updated, not silently deleted (research R8)
- [x] T044 [P] [MONO] [US5] `deploy/aws/README.md:183` already refers to `https://docs.landfalls.ai/integrations/aws`. **Verified: no change needed**; it becomes correct the moment T007 lands
- [x] T045 [MONO] [US5] Follow the published guide verbatim on a clean machine (SC-007). Partially done: `nx typecheck` and `nx build docs` are green and the stale version is confirmed absent from the built output. The clean-machine walkthrough belongs with the release

---

## Phase 8: Release (OPERATOR-GATED, and last)

**Purpose**: deliver the fix to customers. A merged, unreleased fix satisfies nothing; every
customer still installs the broken version (FR-013).

**Q2 is RESOLVED as PROMOTE** (2026-08-10): today's environment **is** production. The two
hardening tasks below are therefore **mandatory, not conditional**: a budget breaker that
stops this instance is now a production outage mechanism, and unattended deploy-on-merge is
now production change velocity.

**Promote renames nothing.** The Terraform directory stays `envs/dev` and resources keep
their `landfall-dev-*` names; renaming buckets and repositories is destructive and delivers
nothing a customer can see. See spec.md's "What promote does NOT mean".

- [x] T046 [OPERATOR] Resolve spec Q2. **Done 2026-08-10: PROMOTE.** Recorded in `spec.md` with its consequences and two named follow-ups (`envs/prod` is now a decoy and should be repurposed or deleted; the autonomous pipeline eventually needs a non-production target)
- [x] T047 [OPERATOR] FR-016 (**mandatory**) **DONE 2026-08-10.**: ensure the budget circuit breaker cannot silently take production offline. `module "budget_action"` in `deploy/aws/envs/dev/main.tf` currently **stops the instance** at 100% of the shared budget. **Resolved by switching the budget action's `approval_model` from AUTOMATIC to MANUAL for this environment.** Raising the ceiling was considered and rejected: it moves the cliff without removing it, whereas FR-016 requires the breaker not be ABLE to stop production silently. MANUAL keeps the threshold, the alert and the prepared stop action, and removes only the part that acts without a human
- [x] T048 [OPERATOR] FR-017 (**mandatory**) **DONE 2026-08-10.**: **Recorded in `specs/OPEN-WORK.md`** as an accepted risk, with the four mitigations actually in place (verify gates every PR, independent review before shepherding, a post-deploy health check that fails loudly, and revert being a commit rather than a restore) and the structural fix that would retire it: a separate non-production environment for the pipeline to target
- [ ] T049 [CLI] [OPERATOR] Bump `version` in `package.json` and execute `RELEASING.md` in full: tag, push, compute the tarball checksum, update `url` and `sha256` in `landfalls-ai/homebrew-landfall`'s `Formula/landfall.rb`, push
- [ ] T050 [OPERATOR] Verify delivery end to end: `brew update && brew upgrade landfall`, confirm the version, then run the **entire** quickstart on a genuinely clean machine. This is the only check that proves a customer is actually fixed
- [ ] T051 [MONO] Record the outcome in `specs/OPEN-WORK.md` and update this feature's status, including anything the release surfaced that `RELEASING.md` did not cover; that file states it is the whole process, not a summary
- [ ] T052 [MONO] Record Q2's two follow-ups in `specs/OPEN-WORK.md` so promoting this environment does not leave them silent: `envs/prod` now describes an environment that will never be applied as written and should be repurposed or deleted rather than left as a decoy, and the autonomous pipeline eventually needs a non-production environment to deploy to (FR-017 is the interim mitigation, not the fix)

---

## Dependencies

```text
Phase 1 (Setup)
      │
      ▼
Phase 2 (Foundational: infrastructure)     ← BLOCKS everything; DNS before Caddy
      │
      ├─────────────┬─────────────┬─────────────┐
      ▼             ▼             ▼             ▼
   US1 (P1)      US3 (P3)      US4 (P3)      US5 (P4)
   sign-in       nomination    failures      docs
      │             │             │             │
      ▼             │             │             │
   US2 (P2)  ◄──────┘             │             │
   consistency                    │             │
      │                           │             │
      └─────────────┬─────────────┴─────────────┘
                    ▼
            Phase 8 (Release)   ← gated on Q2 + FR-016 + FR-017
```

**Hard dependencies**
- Phase 2 blocks every user story: there is nothing real to point the CLI at until the hostnames serve
- **T009 (DNS resolves) blocks T010 (Caddy)**: HTTP-01 cannot issue a certificate for a name that does not resolve
- US2 depends on US1: `src/instance.mjs` must exist before other files can delete their private defaults and import it
- US3, US4, US5 are independent of each other and can proceed in parallel once US1 lands
- Phase 8 depends on everything, and on Q2 being answered

**Parallel opportunities**
- T004 and T005 (different modules, same file, coordinate the edit)
- T021, T022, T023 (three different files, once T020 establishes the pattern)
- T043 and T044 (different files)
- US3, US4 and US5 as whole phases, once US1 is complete

---

## Implementation Strategy

**MVP is Phase 2 plus US1.** That is: make the hostnames real, then make sign-in use them.
At that point the reported defect is fixed and a customer can onboard. Everything after is
completeness, not viability.

**Recommended increments**

1. **Increment 1 (MVP)**: Phase 1 + Phase 2 + US1. The bug is fixed. Independently releasable.
2. **Increment 2**: US2. The fix is complete rather than partial, and `connect aws` works for the first time.
3. **Increment 3**: US3 + US4 in parallel. Self-hosting preserved; failures become actionable.
4. **Increment 4**: US5 + Phase 8. Documentation true, and the fix actually delivered.

**Do not defer Phase 8.** It is the step that distinguishes a fixed repository from a fixed
product. Every prior increment is invisible to customers until it runs.
