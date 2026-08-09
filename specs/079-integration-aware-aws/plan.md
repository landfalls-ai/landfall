# Implementation Plan: Integration-Aware Investigation over Real Multi-Account AWS

**Branch**: `079-integration-aware-aws` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/079-integration-aware-aws/spec.md`

## Summary

The diagnosis agent's run scope becomes a **per-source, per-connection capability catalog**
(each entry carrying the plugin's own `OperationDescriptor` docs verbatim) instead of the flat,
source-agnostic union that caused incident `019fe856` / issue #1156 — the guards enforce the
source↔operation pairing (strictly tighter), the opening prompt presents capabilities grouped by
source, and denials are persisted in full. The per-tenant registry listing becomes
per-connection, fixing the verified bug where a second AWS connection makes CloudWatch vanish
(`listFor` resolves with no connectionId → `ambiguous` → skipped), and the AWS connection gains
a declared management-account shape (memberRoleName + capped memberAccounts, chained STS).
Landfall's own real account (692539599137) is onboarded to the `landfall` org via a new
Terraform `ReadOnlyAccess` role (separate per environment, trust pinned to the instance role,
zero stored keys — the SDK default chain on the instance does the assumption), replacing the
starter-sandbox connection through an operator runbook. A customer-facing docs guide plus a
public `landfalls-ai/landfall-aws-onboarding` IaC module (Terraform + CloudFormation, identical
role) make the same onboarding self-service. Root cause and both live bugs were **verified
against the deployed dev build before planning** (research R1, R4, R9).

## Technical Context

**Language/Version**: TypeScript 5.x (NestJS 10 services, Node 20); plain-Node `.mjs` for
`libs/diagnosis-agent` (pure, `node --test`); Terraform (deploy/aws); React 18 + Vite (apps/docs,
apps/marketing)
**Primary Dependencies**: existing only — `@strands-agents/sdk`, `zod`, `@aws-sdk/client-sts`
(chained AssumeRole is the same client, called twice), Prisma, Nx. **Zero new npm dependencies.**
**Storage**: no migration. Additive non-secret JSON fields on `integration_configs` (041);
additive fields on `agent.query` event payloads. Event-sourced timeline unchanged (no new types).
**Testing**: `node --test` for guards/tools/scope units (merge-gate, no infra); Jest unit for
registry/resolver/live-data/opening-context; Testcontainers integration for the two-connection
listing + #1156-repro diagnosis run; recorded eval (`eval.mjs`) as the fixture-invariance proof.
**Target Platform**: existing core-api deployment (AWS dev EC2 via compose); docs/marketing SPAs
via S3+CloudFront; public module repo on GitHub.
**Project Type**: monorepo (apps/core-api, libs/signals, libs/diagnosis-agent,
libs/integrations, apps/docs, apps/marketing, deploy/aws) + one new public repo (module artifact).
**Performance Goals**: capability listing stays within the existing 60s credential-cache regime;
one listing = ≤ (connections) resolver hits, cached; no new hot path.
**Constraints**: guard changes only tighten; fixture/eval byte-identical (SC-006); operator-gated
Terraform applies (CLAUDE.md); no long-lived AWS keys anywhere (FR-018); member list capped so
agent context stays bounded; no default-connection column (FR-012).
**Scale/Scope**: ~10 core-api/libs files touched + tests; 2 Terraform surfaces (module + env
wiring); 1 docs page + index card; 1 runbook; 1 small public repo; CLAUDE.md/docs sync.

## Constitution Check

*GATE: evaluated pre-Phase-0 and re-checked post-Phase-1 — PASS with one recorded deviation
(Complexity Tracking).*

- **I. Buy/Adopt Over Build**: no new infra built — STS chaining is the AWS SDK's own client;
  the public module deliberately does NOT wrap a community Terraform module (research R7 records
  the evaluation: auditability of a customer-pasted, account-wide-read role IS the requirement).
  PASS.
- **II. Security & Multi-Tenant Isolation First**: the guard change is strictly tightening
  (false-allow closed); scope derives from stored config only — no text can widen it (FR-007);
  credentials remain per-tenant, short-lived, never stored (FR-018); confused-deputy protection
  required on customer roles (FR-021); the R9 fix restores correct behavior *under* RLS rather
  than around it; capability listing never returns secret values. PASS.
- **III. Scale & Statelessness**: no new state; per-connection cache keys extend the existing
  in-process 60s cache (deliberately not Redis — 046's plaintext-credential rationale stands);
  multi-replica posture unchanged. PASS.
- **IV. Event-Sourced Truth & Provenance**: no new event types; denial payloads gain the full
  attempted triple (better provenance, FR-005); resource/provenance vocabulary unchanged (R3).
  PASS.
- **V. Human-in-the-Loop**: read-only throughout; the live swap and Terraform applies are
  explicitly operator actions (runbook), never automated; no write capability added anywhere.
  PASS.
- **VI. Monorepo & Framework Discipline**: all product code in-monorepo; ONE deviation — the
  public onboarding module repo — justified in Complexity Tracking per the 050 precedent.
- **VII. Spec-Driven, Test-Backed**: contracts/ records every surface delta; scenarios double as
  evals (the recorded eval is the invariance proof); integration specs cover both fixed bugs
  with would-have-failed-yesterday tests. PASS.

## Project Structure

### Documentation (this feature)

```text
specs/079-integration-aware-aws/
├── plan.md              # This file
├── research.md          # Phase 0 (R1–R11)
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1 (incl. the operator runbook skeleton)
├── contracts/README.md  # Phase 1 (all surface deltas)
└── checklists/requirements.md
```

### Source Code (repository root)

```text
libs/signals/src/
├── model/raw.ts                     # TenantContext + accountId (additive)
├── registry/registry.ts             # ConnectedPlugin + connectionId/label/accountId (additive)
└── plugins/cloudwatch/…             # untouched (chaining lives in the resolver, not the plugin)

libs/integrations/src/
└── aws-adapter.ts                   # readAwsConnection: memberRoleName/memberAccounts validation;
                                     # resolveCredentials: chained member assumption

apps/core-api/src/signals/
├── tenant-credential-resolver.ts    # per-(connection, account) resolution + cache key
├── tenant-plugin-registry.ts        # listFor → per-connection enumeration (the R4 fix)
├── signals.service.ts               # resolveTenantId → resolveTenantIdBySlug (the R9 fix)
└── signals.controller.ts            # invoke body: accountId (additive)

apps/core-api/src/diagnosis/
├── live-data.ts                     # buildLiveScope → capabilities[]; ports pass connection/account
├── diagnosis.service.ts             # scope assembly; denied payload carries source+operation
└── opening-context.ts               # untouched narrative; resource derivation unchanged (R3)

libs/diagnosis-agent/src/
├── guards.mjs                       # inScope/canDiscover over capabilities (pairing enforced)
├── tools.mjs                        # connection/account params; de-CloudWatch'd descriptions
├── runner.mjs                       # grouped capability rendering in the opening prompt
├── system-prompt.mjs                # provider-neutral guidance (FR-004)
└── scenario.mjs                     # ctx.scope reshaped, same effective vocabulary (SC-006)

deploy/aws/
├── modules/app_instance/iam.tf      # + telemetry_readonly role + sts:AssumeRole grant + output
└── envs/{dev,prod}/…                # output wiring (dev applied by operator; prod written only)

apps/docs/src/
├── App.tsx                          # + /integrations/aws route
└── pages/integrations/Aws.tsx       # customer guide (Coralogix precedent)

docs/integrations/
└── aws-landfall-org-onboarding.md   # internal runbook (FR-023)

apps/marketing/…                     # modest integration mention (FR-027, final slice)
CLAUDE.md + deploy/aws/README.md     # knowledge sync (FR-026)

[NEW PUBLIC REPO] landfalls-ai/landfall-aws-onboarding
├── terraform/{main,variables,outputs}.tf
├── cloudformation/landfall-readonly-role.yaml
└── README.md
```

**Structure Decision**: everything rides existing modules — no new Nest module, no new lib. The
only net-new code locations are the docs page, the runbook, the Terraform role, and the public
repo. Slice order mirrors story priority: US1 (scope/guards/prompt/denials) → US2 (listing/
resolver/member accounts) → US3 (Terraform + runbook; operator-gated live steps may trail) →
US4 (docs + public module) → US5 (live verification, operator) → US6 (knowledge sync +
marketing mention, last, blocks nothing).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Public repo `landfalls-ai/landfall-aws-onboarding` outside the monorepo (Principle VI) | Customers must fetch/audit/apply the role module without monorepo access; a customer-applied artifact cannot live in a private repo | In-monorepo + CI mirror: more permanent machinery than a ~40-line self-contained module (exact 050 precedent); docs-embedded inline HCL/JSON snippet: not versionable, not `terraform module`-consumable, drifts from what customers actually applied |

## Post-Design Constitution Re-Check

Re-evaluated after Phase 1: no new violations introduced by the design artifacts. The one
Complexity Tracking row stands; everything else lands inside existing modules with existing
patterns (046's resolver seam, 041's config store, 036's seeding untouched, 053/#1102's scope
builder reshaped in place).
