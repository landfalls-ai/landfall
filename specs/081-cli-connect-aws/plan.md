# Implementation Plan: One-Command AWS Onboarding from the landfall CLI

**Branch**: `081-cli-connect-aws` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/081-cli-connect-aws/spec.md`

## Summary

`landfall connect aws` collapses AWS onboarding to one command: the CLI's pinned session names
the org (research R1 — the spec's org-picker was refined away after reading the CLI's session
model), a new admin-gated read-only endpoint answers the one value only the platform knows (its
own principal, derived via STS GetCallerIdentity on its own chain, cached — R2), the external id
is minted locally, the role is created by the CUSTOMER's own `aws` binary from the pinned+
checksummed v0.1.0 template (R3/R4 — no cloud SDK, no shell interpolation, zero new deps), and
registration + health check reuse 079's surfaces verbatim (R5). Cross-repo: monorepo endpoint
first, CLI command second (its own repo/PR/release), docs last — each independently shippable
(FR-015..017).

## Technical Context

**Language/Version**: TypeScript (core-api, NestJS) + plain-Node ESM `.mjs` (landfall-cli, Node 20)
**Primary Dependencies**: existing only — `@aws-sdk/client-sts` (already in libs/integrations)
for the endpoint; `node:crypto`/`node:child_process`/global `fetch` in the CLI. **Zero new deps
in both repos** (SC-003).
**Storage**: none new; zero migrations (FR-004). Connection storage is 079's, unchanged.
**Testing**: core-api jest unit + Testcontainers extension of `integrations.integration-spec`;
CLI `node --test` with injected `spawn`/`fetch`/prompt (SC-007's seven failure modes).
**Target Platform**: existing core-api deployments; the CLI everywhere brew/npm puts it.
**Project Type**: monorepo (apps/core-api, apps/docs) + external repo `landfalls-ai/landfall-cli`.
**Performance Goals**: onboarding-info served from an in-process cache after first derivation
(SC-006); command wall-time bounded by CloudFormation itself (SC-002).
**Constraints**: CLI never touches an AWS credential (spawn of customer's own `aws`, argv-only);
template bytes verified against the release-pinned sha256 before any use (SC-004); every failure
is actionable prose with resume instructions (FR-011/FR-014); 404-tolerant against old platforms
(FR-015).
**Scale/Scope**: 1 endpoint + service method + tests (monorepo); 2 new CLI modules + dispatch +
usage + 1 test file (landfall-cli); 1 docs-page edit (sequenced last).

## Constitution Check

*PASS — no deviations to record.*

- **I. Buy/Adopt**: nothing infra-shaped is built; the customer's own AWS tooling does creation
  (the 036 precedent), CloudFormation does idempotency.
- **II. Security first**: endpoint is admin-gated, read-only, secretless; external id ≥16B
  entropy, never logged; template checksum-pinned (056's externally-consumed-surface
  discipline); spawn with argv arrays, no shell; CLI stores no AWS credential ever.
- **III. Scale/statelessness**: one cached identity lookup per process; no durable state added.
- **IV. Event-sourced/provenance**: no timeline surface touched.
- **V. Human-in-the-loop**: the command only ever creates what the customer's own credentials
  authorize, in their account, and registers a read-only connection; no platform write path.
- **VI. Monorepo discipline**: the CLI change lives in the ALREADY-EXCEPTED public repo
  (spec 050's recorded deviation) — no new deviation created.
- **VII. Spec/test-backed**: contracts recorded; SC-007 enumerates the failure-mode tests;
  cross-repo sequencing is FRs, not tribal knowledge.

## Project Structure

### Documentation (this feature)

```text
specs/081-cli-connect-aws/
├── plan.md, research.md (R1–R7), data-model.md, quickstart.md
├── contracts/README.md
└── checklists/requirements.md
```

### Source Code

```text
# MONOREPO (this repo, PR 1):
apps/core-api/src/integrations/
├── integrations.controller.ts       # + GET aws/onboarding-info (existing admin gate)
├── integrations.service.ts          # + awsOnboardingInfo() (STS GetCallerIdentity, cached,
│                                    #   assumed-role→role ARN mapping, available:false path)
└── aws-onboarding-info.spec.ts      # unit: ARN mapping, caching, no-identity path
apps/core-api/test/integration/integrations.integration-spec.ts   # + admin/non-admin/shape cases

# landfall-cli REPO (PR 2, via scratchpad clone):
src/connect/commands.mjs             # flow orchestration (injectable fetch/spawn/prompt)
src/connect/aws.mjs                  # pin+checksum fetch, aws-CLI invocations, validation,
│                                    #   terraform snippet, member instructions
bin/landfall.mjs                     # dispatch + usage text
test/connect.test.mjs                # SC-007 failure modes + happy path, boundary faked

# MONOREPO (PR 3, after the CLI release — operator-gated):
apps/docs/src/pages/integrations/Aws.tsx   # happy path = install+login+connect (FR-016)
```

**Structure Decision**: three independently shippable slices in rollout order; the CLI release
between slices 2 and 3 is the one operator gate (FR-017).

## Complexity Tracking

*(empty — no constitutional deviations)*
