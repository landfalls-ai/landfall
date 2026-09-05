# Tasks: Integration-Aware Investigation over Real Multi-Account AWS

**Input**: Design documents from `/specs/079-integration-aware-aws/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/README.md, quickstart.md

**Tests**: INCLUDED — the constitution (VII) and the spec's success criteria explicitly require
test-backed delivery (SC-002 "verified by an automated test", SC-006 the eval run as proof).
Guard/scope tests are written FIRST and must fail against the current flat-union behavior.

**Organization**: grouped by user story; each story is an independently testable increment.
Tasks marked **OPERATOR** need a human (AWS credentials / landfall-org admin / `landfalls-ai`
admin) and may remain unchecked at merge — the runbook tracks them (plan.md, quickstart.md).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependency on an incomplete task)
- **[Story]**: US1–US6 from spec.md

## Phase 1: Setup

**Purpose**: record the pre-change baseline the invariance proofs compare against

- [x] T001 Record the pre-change baseline: run `node --test libs/diagnosis-agent/test/*.test.mjs` and `node libs/diagnosis-agent/eval.mjs` on a clean checkout; save the eval output digest to `specs/079-integration-aware-aws/baseline-eval.txt` (SC-006's "before" half)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: additive shared types + the pre-tenant resolution fix every live verification path needs

**⚠️ CRITICAL**: US1 and US2 both consume these; complete before story work

- [x] T002 [P] Add optional `accountId` to `TenantContext` in `libs/signals/src/model/raw.ts` (doc comment: member-account addressing under a management connection; absent ⇒ the connection's own account) — data-model.md §3
- [x] T003 [P] Add optional `connectionId`, `label`, `accountId` to `ConnectedPlugin` in `libs/signals/src/registry/registry.ts` (additive; `source`/`operations` semantics unchanged so `.some(p => p.source === s)` consumers compile untouched) — data-model.md §1
- [x] T004 [P] Fix pre-tenant slug resolution (research R9): replace the bare `organization.findUnique({where:{slug}})` in `apps/core-api/src/signals/signals.service.ts` (`resolveTenantId`, ~line 169) with `resolveTenantIdBySlug` from `@landfall/persistence`; keep the `NotFoundException` on miss
- [x] T005 [P] Unit spec for T004 in `apps/core-api/src/signals/signals.service.spec.ts` (or extend the existing signals unit spec): resolver function used, 404 on unknown slug preserved

**Checkpoint**: types + resolution fix in place — US1 and US2 can proceed in parallel

---

## Phase 3: User Story 1 — The investigation understands every connected integration (Priority: P1) 🎯 MVP

**Goal**: per-source capability catalog on the run scope; pairing-enforcing guards (strictly
tighter); grouped prompt with descriptor docs; provider-neutral agent guidance; full denial
payloads. Closes #1156's root cause.

**Independent Test**: the #1156 repro (spec US1) — Coralogix-connected org, incident, "investigate
Coralogix error logs" → successful `coralogix` read, zero vocabulary denials; plus the recorded
eval byte-identical.

### Tests for User Story 1 (write FIRST — must fail against the flat-union guards)

- [x] T006 [P] [US1] Extend `libs/diagnosis-agent/test/guards.test.mjs`: with a two-source `capabilities` scope — (a) cross-pairing `inScope('coralogix','listMetrics',…)` is REFUSED (fails today: flat union allows it), (b) `inScope('coralogix','query','coralogix/query')` passes, (c) `canDiscover` enforces the same pairing, (d) unknown source / unknown operation / out-of-scope resource all still refused, (e) empty-capabilities scope refuses everything
- [x] T007 [P] [US1] Extend `libs/diagnosis-agent/test/tools.test.mjs`: (a) `query_metric` forwards optional `connection`/`account` to the data port, (b) the `denied` narration carries `{source, operation, resource}`, (c) `query_metric`'s `operation` description contains no provider-specific example (grep-style assertion), (d) discovery tools narrate + refuse per the pairing guard
- [x] T008 [P] [US1] Create/extend `apps/core-api/src/diagnosis/live-data.spec.ts`: `buildLiveScope` returns one capability per `ConnectedPlugin` entry with `OperationDescriptor`s carried **verbatim** (description + params); CloudWatch scenario-bootstrap operations still appended only when cloudwatch is connected; org with zero plugins → empty capabilities (run starts, honest empty scope); a fake never-seen source appears with no code change (spec FR-008a's structural proof)

### Implementation for User Story 1

- [x] T009 [US1] Reshape the guards in `libs/diagnosis-agent/src/guards.mjs`: `inScope`/`canDiscover` derive from `ctx.scope.capabilities` (∃ capability: source matches ∧ operation ∈ its descriptors; resource check unchanged against `scope.resources`); `isScopedResource` untouched — data-model.md §2
- [x] T010 [US1] Reshape `SCENARIO.ctx.scope` in `libs/diagnosis-agent/src/scenario.mjs` to the `capabilities` shape with the identical effective CloudWatch vocabulary (guard verdicts provably unchanged; T001's baseline is the reference)
- [x] T011 [US1] Rewrite `buildLiveScope` in `apps/core-api/src/diagnosis/live-data.ts` to return `{ capabilities }` (descriptors verbatim from `listPlugins`; CloudWatch bootstrap operations kept as descriptor entries); `deriveLiveResources`/`opening-context.ts` resource derivation UNCHANGED (research R3); update `apps/core-api/src/diagnosis/esm-loader.ts` scenario typing
- [x] T012 [US1] Update scope assembly + denial persistence in `apps/core-api/src/diagnosis/diagnosis.service.ts`: build `ctx.scope = { capabilities, resources }`; the `denied` branch enqueues `{denied: true, source: e.source, operation: e.operation, resource: e.resource}` (contracts §5); `deniedResources` bookkeeping unchanged
- [x] T013 [US1] Grouped capability rendering in `libs/diagnosis-agent/src/runner.mjs` `buildOpeningPrompt`: per-capability lines (source, connection label, each operation + description + params doc), resources line unchanged, narrative framing unchanged (contracts §6); fixture branch (`!ctx.narrative`) keeps its sentence with the scope line rendered from the reshaped scenario scope
- [x] T014 [US1] Provider-neutral agent guidance: `libs/diagnosis-agent/src/tools.mjs` — add optional `connection`/`account` inputs to `query_metric` (forwarded to the port as `connectionId`/`accountId`) and to the discover tools' port calls; strip CloudWatch-specific example text from tool descriptions; `libs/diagnosis-agent/src/system-prompt.mjs` — remove hardcoded provider vocabulary ("5xx rate, latency, host count" stays only as a chart-vs-stat illustration if provider-neutralized) (FR-004)
- [x] T015 [US1] Pass connection/account through the live ports in `apps/core-api/src/diagnosis/live-data.ts` `buildLiveDataPorts`: `query`/`discover` forward `i.connectionId`/`i.accountId` on the `TenantContext` handed to `signals.invoke` (canonical-key branch unchanged — its callers never name a connection)
- [x] T016 [US1] Prove SC-006: `node libs/diagnosis-agent/eval.mjs` output digest matches `baseline-eval.txt`; all `node --test` suites green; commit the comparison note in the PR description
- [x] T017 [US1] Integration spec (Testcontainers) `apps/core-api/test/integration/diagnosis-integration-aware.integration-spec.ts`: org with Coralogix (mock endpoint) + CloudWatch (LocalStack) configured → diagnosis run completes a `coralogix`/`query` read (no `denied`, no unknown-operation), timeline denial events (force one) carry the full triple, Coralogix-only org's prompt context contains nothing CloudWatch-shaped (US1 acceptance 1–4)

**Checkpoint**: #1156 root cause fixed and proven; MVP shippable

---

## Phase 4: User Story 2 — An organization connects multiple AWS accounts (Priority: P2)

**Goal**: per-(source, connection) capability listing (fixes the verified 2-connection collapse),
management-account connections with declared members, per-account addressing end-to-end.

**Independent Test**: two named AWS connections on one org → both listed as distinct targets,
invoke works against each, unnamed reads still `ambiguous`.

### Tests for User Story 2 (write FIRST)

- [x] T018 [P] [US2] Unit spec `apps/core-api/src/signals/tenant-plugin-registry.spec.ts` (extend): two configured AWS connections → TWO `ConnectedPlugin` entries with distinct `connectionId` (fails today: `ambiguous` → zero); one healthy + one invalid-config → exactly the healthy one listed; N=1 unchanged
- [x] T019 [P] [US2] Unit spec for `readAwsConnection` in `libs/integrations/test/aws-adapter.spec.ts` (extend): `memberAccounts` requires `authMode:'role'` + `memberRoleName`; 12-digit accountId enforced; derived member ARN shape-checked; list cap enforced; config without member fields validates byte-identically to today
- [x] T020 [P] [US2] Unit spec `apps/core-api/src/signals/tenant-credential-resolver.spec.ts` (extend): cache key includes `accountId`; `unknown-account` refusal for an accountId not in the declared member list (same envelope family as `unknown-connection`); named-connection resolution unchanged

### Implementation for User Story 2

- [x] T021 [US2] Member-account config + chained assumption in `libs/integrations/src/aws-adapter.ts`: validate `memberRoleName`/`memberAccounts` (cap: 24) in `readAwsConnection`; extend `resolveCredentials` to accept an optional member target and chain STS (base/instance creds → connection `roleArn` → `arn:aws:iam::<accountId>:role/<memberRoleName>`) — data-model.md §4
- [x] T022 [US2] Per-(connection, account) resolution in `apps/core-api/src/signals/tenant-credential-resolver.ts`: `resolve(tenantId, source, connectionId?, accountId?)`; cache key gains the account dimension; `unknown-account` refusal; widen the `configuredSources` listing cache to per-connection rows (`connectionsFor` reuse)
- [x] T023 [US2] Per-connection enumeration in `apps/core-api/src/signals/tenant-plugin-registry.ts` `listFor`: enumerate configured connections per source, resolve each BY NAME, emit one entry per (connection [, member account]) with `connectionId`/`label`/`accountId`; skip failing connections individually (FR-014); `invoke` passes `ctx.accountId` through to the resolver
- [x] T024 [US2] Account addressing on the invoke surface in `apps/core-api/src/signals/signals.controller.ts`: accept optional `accountId` in the body beside `connectionId`, ride both on the ctx (contracts §2); never in `params`
- [x] T025 [US2] Integration spec (Testcontainers) `apps/core-api/test/integration/signals-multi-connection.integration-spec.ts`: configure TWO named AWS connections (both → LocalStack, distinct labels) → `GET /o/:slug/plugins` returns two cloudwatch entries (SC-002's automated half); invoke against each succeeds; invoke naming neither → `ambiguous` envelope; invoke with unknown `accountId` → `unknown-account`
- [x] T026 [US2] Assert US1×US2 composition in `apps/core-api/src/diagnosis/live-data.spec.ts` (extend): with two connections, `buildLiveScope` emits two cloudwatch capabilities with distinct `connectionId` and NO code change to the scope builder (the per-connection listing flows through)

**Checkpoint**: multi-account works end-to-end locally; US1 and US2 independently green

---

## Phase 5: User Story 3 — Landfall's real AWS account onboarded (Priority: P2)

**Goal**: Terraform read-only role per environment + operator runbook; landfall org swapped to
the real account with zero stored keys.

**Independent Test**: quickstart.md runbook steps 1–4 on dev (operator).

- [x] T027 [P] [US3] Terraform role in `deploy/aws/modules/app_instance/iam.tf`: `aws_iam_role.telemetry_readonly` (`landfall-${var.environment}-telemetry-readonly`, managed `ReadOnlyAccess` attached, trust = this module's `aws_iam_role.instance` ARN only) + `aws_iam_role_policy.assume_telemetry_readonly` on the instance role (`sts:AssumeRole`, resource = the new role's ARN only) + output in `deploy/aws/modules/app_instance/outputs.tf` — contracts §8, FR-016/017/021
- [x] T028 [P] [US3] Surface `telemetry_readonly_role_arn` as a root output in `deploy/aws/envs/dev/outputs.tf` and `deploy/aws/envs/prod/outputs.tf` (prod stays written-but-unapplied)
- [x] T029 [US3] Internal runbook `docs/integrations/aws-landfall-org-onboarding.md`: the full narrative of quickstart.md's operator section — targeted-apply commands with the `git fetch` staleness guard, SSM verification, the API-only connection swap (create `landfall-aws` role-mode connection → health-check → delete `default`), verification, rollback (FR-019/023)
- [x] T030 [US3] **OPERATOR** Apply the dev role (`terraform plan/apply -target=…` per the runbook), verify assumption from the instance via SSM, record the role ARN in the runbook's filled-in section
- [x] T031 [US3] **OPERATOR** Execute the landfall-org swap per the runbook: create named `landfall-aws` connection (`authMode:'role'`, real ARN, no endpoint), health-check green against the REAL account, delete the `default` starter-sandbox connection, confirm `GET /o/landfall/plugins` shows exactly the named connection; confirm a NEW org still gets the sandbox seed (FR-020 spot check)

**Checkpoint**: real telemetry reachable from the landfall org (pending operator steps)

---

## Phase 6: User Story 4 — Customer docs + public onboarding module (Priority: P3)

**Goal**: docs-site AWS guide whose happy path is a public, tagged IaC module.

**Independent Test**: a reader with an AWS account completes onboarding from the guide alone;
Terraform and CloudFormation variants produce identical roles.

- [x] T032 [P] [US4] Author the public module content under `specs/079-integration-aware-aws/module-src/` first (reviewable in this PR): `terraform/{main,variables,outputs}.tf` (inputs `landfall_principal_arn`, `external_id`, `role_name` default `landfall-readonly`; ReadOnlyAccess + pinned trust + required `sts:ExternalId` condition; output `role_arn`) and `cloudformation/landfall-readonly-role.yaml` (same parameters/resources) and `README.md` — contracts §7
- [x] T033 [US4] **OPERATOR** Create public repo `landfalls-ai/landfall-aws-onboarding` (`gh repo create --public`), push the module-src content, tag `v0.1.0` (release process mirrors the 050 runbook: tag → README install snippet)
- [x] T034 [P] [US4] Customer guide `apps/docs/src/pages/integrations/Aws.tsx` (Coralogix-page precedent): what the agent does with the connection, role-vs-keys, the module happy path (Terraform + CloudFormation quick-create) linking the `v0.1.0` tag, manual role creation appendix, external-id explanation, multi-account + management-account setup (`memberRoleName`/`memberAccounts`), troubleshooting (health-check failures)
- [x] T035 [US4] Register the guide: route `/integrations/aws` in `apps/docs/src/App.tsx` + card in `apps/docs/src/pages/DocsIndex.tsx` (FR-022)
- [x] T036 [US4] **OPERATOR** Scratch-account verification: apply both module variants with the same inputs, diff trust JSON + attached policies (must be identical), wizard-connect the produced role → healthy (SC-007's live half)

**Checkpoint**: self-service onboarding path published

---

## Phase 7: User Story 5 — A real alert becomes a real investigation (Priority: P3)

**Goal**: end-to-end proof on dev. All tasks **OPERATOR** (need T031 done).

- [x] T037 [US5] **OPERATOR** Trigger an incident on the landfall org (self-monitoring alert or manual trigger), let the investigation run; verify from `GET /o/landfall/incidents/:id/events`: reads address the org's real connections, real data returned, zero vocabulary-caused denials (SC-001/SC-004 live halves)
- [x] T038 [US5] **OPERATOR** Close issue #1156 with the verification evidence (timeline excerpts before/after); file the remaining bare-slug-read sweep as its own follow-up issue if not already split

**Checkpoint**: feature demonstrably real end-to-end

---

## Phase 8: User Story 6 + Polish — Knowledge sync & cross-cutting (Priority: P4)

**Goal**: no stale guidance survives; final gates green.

- [x] T039 [P] [US6] Update `deploy/aws/README.md` (new role + runbook pointer) and sweep repo living docs for superseded descriptions — flat operation scope, sandbox-only AWS, single-connection listing (`EDGE_AGENT_INTEGRATION.md`, `docs/strategy/PRODUCT_PLAN.md` integration sections, `docs/`); historical `specs/NNN-*` left as written (FR-026, SC-009)
- [x] T040 [P] [US6] Update `CLAUDE.md`'s SPECKIT block post-implementation: shipped posture (capability catalog, per-connection listing, management accounts, real-account onboarding), operator-step status, superseded 053-R4 note (FR-026)
- [x] T041 [US6] Modest `apps/marketing` integration mention: AWS-account connection + agent investigation, existing design system and copy voice, no new visual language (FR-027)
- [x] T042 Full verification gate: `pnpm nx run-many -t lint,typecheck,test,build` (affected) green + `pnpm nx run core-api:test:integration` green + `node --test libs/diagnosis-agent/test/*.test.mjs` + eval digest still matches `baseline-eval.txt` (which stays checked in as the recorded SC-006 evidence); final walkthrough of quickstart.md's local section

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (T001)**: first — the baseline must predate any guard change
- **Phase 2 (T002–T005)**: blocks US1 and US2; all four parallelizable
- **US1 (T006–T017)**: after Phase 2. Independent of US2 (works with today's single-connection listing)
- **US2 (T018–T026)**: after Phase 2. Independent of US1 except T026 (needs T011)
- **US3 (T027–T031)**: T027–T029 independent of everything (Terraform + docs files); T030–T031 operator, after merge is fine; T031 benefits from US2's listing but does not require it (single named connection)
- **US4 (T032–T036)**: T032 anytime; T033 operator; T034–T035 after T033's tag exists (or link a placeholder tag, fixed in T036's pass); T036 operator
- **US5 (T037–T038)**: after T031 + US1 deployed
- **Phase 8 (T039–T042)**: last; T039/T040/T041 parallelizable

### Story completion order

US1 (MVP) → US2 → US3(code) ∥ US4(code) → merge → operator: T030, T031, T033, T036, T037, T038 → US6/polish (can merge with code if operator steps tracked as unchecked runbook items)

### Within stories

Tests (T006–T008, T018–T020) FIRST and failing → implementation → integration spec → checkpoint.

## Parallel Examples

```text
# Phase 2 (all four at once — different files):
T002 libs/signals/src/model/raw.ts
T003 libs/signals/src/registry/registry.ts
T004 apps/core-api/src/signals/signals.service.ts
T005 apps/core-api/src/signals/signals.service.spec.ts

# US1 test-first wave:
T006 guards.test.mjs | T007 tools.test.mjs | T008 live-data.spec.ts

# US3/US4 code wave (while US1/US2 in review):
T027 iam.tf | T028 envs outputs | T032 module-src/ | T034 Aws.tsx
```

## Implementation Strategy

**MVP = Phase 1 + Phase 2 + US1** (T001–T017): closes #1156's root cause, independently
shippable and demonstrable on today's single-connection orgs. Then US2 (multi-account), then the
US3/US4 code slices (Terraform + docs + module content — all mergeable without operator action),
then the operator batch (T030/T031/T033/T036/T037/T038) in one sitting per the runbook, then
US6/polish. Every checkpoint leaves `dev` deployable; no story breaks a prior one (guards only
tighten; every wire change is additive).

## Implementation deviations (recorded, not silent)

- **T016**: `eval.mjs live/record` needs Ollama (absent in the implementation environment) and
  `replay` is a pre-existing WIP (the harness says so itself). SC-006's proof therefore rests on
  the guard-verdict `node --test` suites + the reshaped-scenario equivalence, recorded in
  `baseline-eval.txt`; an Ollama-host `eval.mjs live` run is folded into the operator batch.
- **T017**: jest's VM cannot load the ESM-only agent lib (even via native dynamic import), so the
  integration spec asserts the seam BELOW the guard (real tenant config → real catalog → real
  ports → real Coralogix stub, plus catalog-decidability of the pairing); the guard verdicts over
  exactly that catalog shape are the `node --test` merge-gate suites. Recorded in the spec file.
- **T013 side effect**: `runner.test.mjs`'s fixture-prompt byte lock was consciously RE-PINNED to
  the new grouped rendering (the cassette matches call order, never prompt bytes — 053 R1).
- **T023 side effect**: 046's "an ambiguous provider is not offered" listing test was consciously
  superseded (that behavior IS the 2-connection collapse); unnamed reads still refuse as
  ambiguous, asserted separately.
- **T021**: member cap set to 24; member fields valid under BOTH auth modes (keys-mode management
  connections are the LocalStack-testable path and a legitimate AWS shape).
- **T029/T031**: runbook written with the live swap tracked in its own status log; T030/T031/T033/
  T036/T037/T038 remain operator tasks.

## Format validation

✔ All 42 tasks: checkbox + sequential ID + [P] where parallelizable + [USn] on story-phase tasks
only + concrete file path or operator surface in every description.
