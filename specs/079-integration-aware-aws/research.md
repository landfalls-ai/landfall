# Research: Integration-Aware Investigation over Real Multi-Account AWS

**Feature**: 079-integration-aware-aws | **Date**: 2026-08-09

Much of this research was performed live against the running `dev` environment before the spec
was written (the #1156 investigation, this session): the root cause below is **verified against
the deployed build and CloudWatch application logs**, not inferred from source alone.

## R1 — Root cause of the motivating incident (verified live, not hypothesized)

**Finding**: Incident `019fe856-f29e-78d2-ac17-0dfa7fa3494e`'s Coralogix denial is NOT the
`scope.resources` gap originally hypothesized in the debug brief — that was already fixed by
#1102's `deriveLiveResources` (deployed ~30 min before the incident ran). Proof from the
incident's own timeline: seq 13 posted `agent.finding {resource: "coralogix/query"}`, and
`post_finding` only accepts a resource that passes `isScopedResource` — so `coralogix/query`
**was** in `scope.resources`, and (same derivation loop) `coralogix` was in `sources` and
`query`/`discover` in `operations`.

The actual defect: `buildLiveScope` flattens every plugin's operations into one source-agnostic
union, `guards.mjs` checks the three lists independently (no source↔operation pairing), and the
opening prompt hands the model the same flat list — nine CloudWatch verbs beside Coralogix's two.
Failure in both directions, confirmed in `/landfall/dev/core-api` logs:
- **False allow**: `discover_metrics(source='coralogix')` passed `canDiscover` with CloudWatch's
  `listMetrics`, reached the plugin, died at `Unknown coralogix operation: listMetrics`.
- **False deny**: the model then guessed a verb outside the union → seq 8 `{denied: true}`.
  Same defect explains seq 11 (`cloudfront/errorlogs`, canonical and in-scope, denied on the
  operation check).

**Decision**: Fix the *shape* — a per-source capability catalog — rather than adding names to the
flat list. This deliberately **reverses spec 053 research R4**, which recorded the flat list as a
"harmless" constraint ("degrades gracefully"); the live incident disproves the harmlessness: the
graceful per-call degradation compounds into a fully failed investigation and an unsupported
hypothesis. Recording the reversal here per the constitution's amendment discipline.

**Alternatives considered**: (a) add `query`/`discover` to a hardcoded list — rejected: does not
fix the false-allow, reintroduces the per-provider hardcoding #1102 removed; (b) drop the
operation check entirely and rely on plugins rejecting unknown operations — rejected: widens the
guard (constitution II, and the spec's "only tighten" constraint).

## R2 — Scope/catalog shape: `capabilities` array replaces the flat triple

**Decision**: `ctx.scope` gains a `capabilities` array — one entry per (source, connection
[, account]) — each carrying the source name, connection id + label, and that source's own
`OperationDescriptor[]` **verbatim** (operation, description, params docs). `guards.mjs` derives
its checks from `capabilities`: `inScope` requires a capability whose source matches AND whose
operations include the named operation AND `resources.includes(resource)` (the resources list is
unchanged in shape — see R3). `canDiscover` likewise. The flat `sources`/`operations` arrays are
retired from the scope contract; `scenario.mjs` is rewritten to the new shape with the same
effective vocabulary.

**Why the descriptors ride along verbatim**: `OperationDescriptor` already carries `description`
and `params` documentation (feature 002) — `buildLiveScope` currently throws both away, which is
half of why the agent cannot form a valid Coralogix call. `registry.list()` already returns them;
no plugin changes.

**Fixture-path invariant (SC-006)**: the recorded eval cassette (`libs/diagnosis-agent/eval.mjs`,
`cassette.mjs`) matches on call order, never on prompt bytes (053 R1); the fixture scenario is
single-source CloudWatch, so the regrouped prompt and reshaped scope leave every guard verdict
identical. The eval run is the proof, not an assumption.

**Alternatives considered**: keeping flat `sources`/`operations` alongside a new
`operationsBySource` map and checking the pairing only when the map is present — rejected as a
fail-open shape (a caller that forgets the map silently gets the old weak guard).

## R3 — Resources stay per-source; connections ride the context, not the resource key

**Decision**: `scope.resources` keeps its current shape and derivation (`deriveLiveResources`:
canonical CloudWatch keys when cloudwatch is connected + one generic `${source}/query` slot per
other source). Connection addressing does NOT multiply the resource vocabulary
(`${source}/${connection}/query` was considered and rejected): the agent names a connection via a
new optional `connection` (and `account`) tool parameter, which rides `TenantContext.connectionId`
(already exists, feature 046) into `signals.invoke`. Provenance stays legible
(`coralogix/query`), widgets keep working, and `post_finding`/`add_widget` provenance checks are
untouched.

**Rationale**: resources are the provenance vocabulary (findings, widgets, hypothesis evidence);
connections are a routing concern. Conflating them would churn every provenance consumer
(hypothesis-evidence, remediation-widget, vetting) for zero user value.

## R4 — Per-connection capability listing (`listFor`) and the 2-connection collapse

**Finding (the Story 2 bug, verified by reading `tenant-plugin-registry.ts`)**: `listFor` calls
`resolver.resolve(tenantId, source)` with no connectionId; with 2+ connections
`resolveConnection` returns `ambiguous`, `resolve` is not `'ok'`, and the source is silently
skipped — N=2 lists zero.

**Decision**: `listFor` enumerates connections first (`resolver.connectionsFor` /
`configuredSources` widened to return per-connection rows) and resolves each **by name**,
returning one `ConnectedPlugin` entry per (source, connection) with additive fields
`connectionId` and `label`. `ConnectedPlugin.source` keeps its meaning, so the two existing
`.some((p) => p.source === s)` consumers (`SloDefinitionsService.create`, `offers()` in
live-data.ts) work unchanged. A connection that fails to resolve (invalid-config) is skipped
individually — one bad account never hides a good one (FR-014); with N=1 the resolution path is
byte-equivalent to today (FR-015).

**Cache**: the existing 60s per-(tenant, integration, connection) credential cache already keys
correctly; the `*sources*` listing cache entry is widened to carry per-connection rows.

## R5 — Management-account connections (declared members, chained assumption)

**Decision**: the AWS connection config gains two optional fields: `memberRoleName` (the role
name to assume in each member account) and `memberAccounts` (an explicit list of
`{accountId, label?}`). When present, the connection is a management-account connection: the
platform assumes the connection's own `roleArn` (existing path) and then, per member read, chains
into `arn:aws:iam::<accountId>:role/<memberRoleName>`. Each member surfaces as a distinct
catalog entry under the one stored connection (`connectionId` + `accountId`). `TenantContext`
gains optional `accountId` beside `connectionId`; the credential cache key gains the account
dimension. Member lists are bounded (cap enforced at configure time) so the agent context stays
bounded (spec edge case).

**Alternatives considered**: (a) auto-enumeration via AWS Organizations `ListAccounts` —
rejected for this increment (spec assumption: declared, not discovered; needs an extra
permission on the management role and pagination/drift handling); (b) one synthetic connection
per member account materialized in storage — rejected: duplicates state the management
connection already implies, and delete/rotate would have to fan out.

**No schema migration**: `memberAccounts`/`memberRoleName` are non-secret config fields in the
existing `integration_configs` JSON (041) — same place `region`/`endpoint`/`roleArn` live.
`readAwsConnection` validates them (ARN-shape check on the derived member ARNs, list cap).

## R6 — Real-account role: Terraform, trust, and zero stored keys

**Decision**: a new `telemetry_readonly` role per environment in `deploy/aws` (module or
per-env), `name = landfall-<env>-telemetry-readonly`, with AWS-managed `ReadOnlyAccess` attached
(the operator's stated posture: read-only to all account resources) and a trust policy pinning
`sts:AssumeRole` to that environment's own `app_instance` role ARN (`landfall-<env>-app-instance`
— already exists, `modules/app_instance/iam.tf`). dev and prod each get their own; neither
trusts the other (FR-017). The instance role additionally needs an `sts:AssumeRole` allow on the
new role's ARN (its current 4-grant policy has no STS grant).

**Why this works with zero stored secrets (verified in source)**: `readAwsConnection` with
`authMode: 'role'` and no keys → `defaultStsFactory` builds an STS client with **no** explicit
credentials → SDK default chain → EC2 instance-role credentials (IMDS) → `AssumeRole` into the
read-only role → short-lived keys, re-assumed at most once per 60s cache window (046 FR-026b).
Nothing lands in SSM, Postgres, or the secrets backend.

**Confused-deputy**: customer cross-account roles get a required `externalId` (the guide + public
module enforce it); the platform's own same-account role pins the principal instead and MAY omit
externalId (FR-021) — same-account assumption has no deputy to confuse.

**Operator gating (CLAUDE.md)**: the apply is targeted (`-target` on the new role resources) or
ridden on a normal dev deploy; the runbook spells out the `git fetch` staleness check so an
untargeted apply doesn't trigger the local image build.

## R7 — Public onboarding module (buy-vs-build & repo placement)

**Decision**: a public repo `landfalls-ai/landfall-aws-onboarding` holding (a) a Terraform module
and (b) a CloudFormation template (quick-create-launchable), both producing the identical role:
`ReadOnlyAccess` attached, trust pinned to Landfall's platform principal (input), required
`ExternalId` condition (input). Docs link a **tagged release**, not a branch. This follows the
feature-050 precedent for the Principle VI deviation (customer-applied artifacts cannot live in
the private monorepo) — recorded in Complexity Tracking.

**Buy-vs-build (Principle I)**: evaluated reusing an existing community module
(`terraform-aws-modules/iam` roles submodule) — rejected as the *published artifact*: customers
paste-audit this role (it grants account-wide read to a third party); a ~40-line self-contained
module with zero registry dependencies is auditable at a glance, which IS the product requirement.
The CloudFormation variant exists because many AWS orgs forbid third-party Terraform but allow
console quick-create links (the pattern Datadog/Coralogix themselves use for this exact job).

## R8 — Denial observability

**Decision**: `diagnosis.service.ts`'s `denied` branch persists `{denied: true, source,
operation, resource}` — the narration event already carries all three (`ports.narrate({kind:
'denied', ...i})`); only the enqueue drops them. Matches what the `query`/`query-failed`
branches already persist; no schema change (payload JSON). This is what made #1156 undiagnosable
from the timeline (FR-005).

## R9 — Pre-tenant slug resolution on the signals routes (dependency fix)

**Finding (verified live)**: `GET /o/landfall/plugins` and the invoke route both 404
("Organization not found") for an org that exists — `SignalsService.resolveTenantId` uses a bare
`organization.findUnique({where:{slug}})`, which matches zero rows now that dev's `DATABASE_URL`
runs as `landfall_app` under FORCE RLS. Same class as #986; predicted by
`libs/persistence/src/tenant/resolve-tenant.ts`'s own header.

**Decision**: switch it to `resolveTenantIdBySlug` (the `SECURITY DEFINER` resolver with the
documented 42883 fallback). In scope as a dependency fix (Story 2's listing surface is untestable
live without it). The broader sweep of remaining bare by-slug reads (`realtime.gateway.ts`,
`audit-query.service.ts`, `triggers.service.ts`, `mcp-gateway.service.ts`, `scim-token.guard.ts`,
`tenant-idp/*`) is recorded as a follow-up in issue #1156, NOT absorbed here.

## R10 — Docs site + runbook placement

**Decision**: customer guide at `apps/docs/src/pages/integrations/Aws.tsx` + route
`/integrations/aws` + a DocsIndex card — the exact Coralogix precedent (component + `ROUTES`
entry + card; no router dependency). Internal runbook at
`docs/integrations/aws-landfall-org-onboarding.md` beside the existing `paging-tool-setup.md`.
Public-site mention goes to `apps/marketing` (054's finding: `apps/landing` is a bare splash).

## R11 — What is deliberately NOT changed

- **Investigation auto-start gating** (`DIAGNOSIS_AUTOSTART`): untouched (spec assumption).
- **`resolveConnection`'s refusal semantics**: untouched — ambiguous stays ambiguous; only
  *enumeration* becomes per-connection.
- **No default-connection column** (046 FR-023 reaffirmed).
- **Sandbox seeding for new orgs** (`seedSandboxConnection`): untouched; the landfall org's swap
  is an operator API action per the runbook (delete `default`, create named `landfall-aws`), not
  code.
- **Batch/fixture diagnosis path**: `SCENARIO.data` and the eval cassette unchanged;
  `scenario.mjs` ctx reshaped only to the new scope contract with identical effective vocabulary.
- **Provenance/resource vocabulary**: unchanged shape (R3).
