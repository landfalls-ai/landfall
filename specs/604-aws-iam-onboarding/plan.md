# Implementation Plan: Guided AWS Cross-Account IAM Role Onboarding

**Branch**: `604-aws-iam-onboarding` | **Date**: 2026-09-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/604-aws-iam-onboarding/spec.md` (GitHub epic #604,
sub-issues #605-#609)

**Note**: This template is filled in by the `/speckit-plan` command. See
`.specify/templates/plan-template.md` for the execution workflow.

## Summary

Close the onboarding-experience gap around AWS's already-shipped `authMode:'role'` connection
mechanism (`libs/integrations/src/aws-adapter.ts`, feature 046) and platform-identity resolution
(`AwsOnboardingInfoService`, feature 081): server-generate a per-connection external id instead of
accepting free text, assemble a real trust-policy JSON from the platform's already-derived
identity, generate a least-privilege CloudWatch permission-policy JSON derived from the actual AWS
SDK calls `cloudwatch.plugin.ts` issues (replacing reliance on the CLI path's broad
`ReadOnlyAccess`), stitch all three into a guided step-by-step wizard in the web integrations UI
(replacing today's two bare text inputs), and add an on-demand, additive post-connect diagnostic
that reports per-capability (metrics/logs) reachability. The technical approach reuses existing
plumbing end to end and requires **zero new Prisma migrations**: a "draft" role-setup attempt is
represented as an ordinary `StoredIntegration` row (`configured: false`) under a reserved
connection id, written and read through the `ConfigStore`/`SecretsBackend` ports that already exist
for every other adapter secret.

## Technical Context

**Language/Version**: TypeScript (NestJS 11, Node 20) for the server; React 18 + Vite for the web
client — the existing stack for `core-api` and `apps/web`, unchanged.
**Primary Dependencies**: no new package. `@aws-sdk/client-sts` (already a dependency of
`libs/integrations`, used only by the existing, unchanged `AwsIntegrationAdapter.verify()`/
`resolveCredentials`). The resource-access diagnostic (revised 2026-09-10, senior design review S7)
issues **no direct AWS SDK client calls of its own** — it routes both probes through the existing
`TenantPluginRegistry.invoke('cloudwatch', ...)` entry point (`@landfall/signals`, already a
dependency of `apps/core-api`), which is what already owns `@aws-sdk/client-cloudwatch`/
`@aws-sdk/client-cloudwatch-logs` client construction, the LocalStack endpoint override, and
member-account credential chaining. `node:crypto` (`randomBytes`) for the external id, matching the
pattern already used for every other server-generated secret in this codebase (session tokens,
API keys, invitation tokens — see research.md).
**Storage**: PostgreSQL via the existing `integration_configs` table (`libs/persistence/prisma/
schema.prisma`) — **no schema change**; the draft state uses the table's existing `configured
boolean` column and its existing unique `(tenantId, integrationId, connectionId)` index. Secret
values (the external id) go through the existing `SecretsBackend` port, same as every other adapter
secret — and, per the M1 fix (research.md R1), the draft's entry is only ever overwritten via
`SecretsBackend.put()`, never removed via `SecretsBackend.delete()`.
**Testing**: Jest unit tests for the new pure generator functions (trust-policy, permission-policy)
and the draft-lifecycle service methods, following this codebase's existing unit-spec style
(`libs/integrations/test/aws-adapter.spec.ts`, `apps/core-api/src/integrations/
aws-onboarding-info.spec.ts`); a dedicated M1 regression test that runs the draft → promote flow for
two different tenants sharing one fake `SecretsBackend`/`ConfigStore`, asserting the second tenant's
flow succeeds and that `delete()` on the fake backend is never called for the reserved draft id; the
FR-015 permission-policy drift test in `apps/core-api` (not `libs/integrations` — senior design
review S2, an Nx-cycle constraint); Testcontainers integration coverage for the new controller
routes under the existing `IntegrationsModule` durability suite pattern.
**Target Platform**: Same as every other `core-api`/`apps/web` feature — the AWS EC2/Docker Compose
deployment (`deploy/aws`), unaffected by this feature's own infrastructure (it adds no
infrastructure; see Constitution Check).
**Project Type**: Web application (NestJS backend + React frontend), within the existing monorepo.
**Performance Goals**: Not a performance-sensitive feature — the new endpoints are either
in-process JSON generation (trust policy, permission policy: sub-millisecond) or a small number of
cheap, already-cached (`AwsOnboardingInfoService`) or already-short-lived (STS `AssumeRole`) calls.
No new goal beyond the existing adapter's own.
**Constraints**: Zero new Prisma migrations (a deliberate design constraint confirmed feasible by
research, not merely an aspiration); no change to `authMode:'keys'`; no change to the existing
authenticate-only `verify()` gate's pass/fail semantics (FR-025).
**Scale/Scope**: Per-organization, per-connection state (a handful of AWS connections per
organization is the realistic ceiling today, per existing `MAX_MEMBER_ACCOUNTS` precedent) — no
new scale dimension.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infrastructure plumbing is proposed. The trust-policy/permission-policy JSON generators are small, pure, domain-specific functions (there is no OSS "generate an IAM policy JSON for a specific plugin's real API usage" library to adopt — this is exactly Landfall's own differentiated onboarding surface, not infra plumbing). The AWS SDK clients used by the resource-access diagnostic are already-adopted (`@aws-sdk/client-cloudwatch*`), not new dependencies. |
| II. Security & tenant isolation | PASS (revised 2026-09-10 — senior design review M1/M3) | Every new route sits under the existing `IntegrationsController` (`SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('admin', ...)`, unchanged) — no new guard surface to get wrong. The generated external id is written via `SecretsBackend`, never a DB column (FR-003, mirroring the existing `externalId` field's own secret-typed schema entry). The permission policy this feature generates is *more* least-privilege than what exists today (`ReadOnlyAccess` in the CLI path), a net narrowing. Draft rows are tenant-scoped through the same `withTenant`/RLS path every `IntegrationConfig` row already goes through — no new cross-tenant surface. **The design review's M1 finding was a real production-availability bug in this row's own draft-lifecycle design** (the reserved draft secret would have been scheduled for AWS deletion — not removed — on every real deployment, permanently poisoning the wizard for any org that used it), fixed by never calling `ConfigStore.remove()`/`SecretsBackend.delete()` for the reserved draft id — see research.md R1's revision. **M3** (the reserved draft id was not rejected from a real connection write) is fixed in `configureForTenant()` — research.md R1b. |
| III. Stateless & N-up safe | PASS | No new background/reactor role. `AwsOnboardingInfoService`'s existing in-process cache (per-process, not correctness-bearing — a second process re-derives its own identical answer from the same STS identity) is unchanged and reused as-is. The draft row lives in Postgres (shared, not in-process state), so any instance can serve any request for it. |
| IV. Event-sourced truth & provenance | PASS (N/A for new events) | This feature does not introduce new incident-timeline events — it is organization-configuration surface, the same category `IntegrationsService.configure()` already is, which does not append to the incident event log either. The existing `integration.connected` domain-event publish on a successful `configure()`/`addConnection()` call is unchanged and still fires exactly the same way for a wizard-completed role connection as for any other AWS connection. |
| V. Suggest only, one approval | PASS (N/A) | No remediation/execution surface is touched. This feature is entirely about *connecting* a read-only telemetry source; it has no approve/execute path of its own to comply or fail to comply with. |
| VI. Monorepo & NestJS | PASS | All new code lands in `apps/core-api/src/integrations/` and `libs/integrations/src/` (server) and `apps/web/src/features/integrations/` (client) — no new package, no new deployable, nothing outside the monorepo. |
| VII. Spec-driven, test-backed | PASS | This plan follows specify → clarify → plan; `contracts/` below documents the new endpoints; data-model.md documents the new entity shapes; unit + integration test coverage is planned per Technical Context above and enumerated in the eventual `tasks.md`. |

**Integration Definition of Done** — fill only if this feature adds or materially changes an
externally-facing integration (telemetry source, cloud account, comms/paging, auth, source
control).

This feature changes **how an administrator connects** an already-integrated provider (AWS); it
adds no new telemetry source, no new read/query capability, and no new trigger surface — the
CloudWatch signal plugin, its capability catalog entry, and `TriggerSource` are all untouched. Per
the DoD's own rationale ("a connected system the agent cannot dynamically see... is a second-class
integration"), items 2-4 are about the agent-facing capability and trigger surface, neither of
which this feature touches, so they are correctly N/A rather than skipped without reasoning. Item 1
(the public setup guide) **is** materially affected, because this feature changes the actual steps
an administrator follows, and stays PLANNED (not N/A) below.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED (BLOCKING, revised 2026-09-10 per senior design review S8) | `apps/docs/src/pages/integrations/Aws.tsx`'s existing "Manual alternative" section (steps + two screenshots, `integrations-panel-empty.jpg`/`integrations-panel-filled.jpg`) actively tells an administrator to generate their own external id and write their own trust policy — advice that becomes actively wrong the moment this feature ships, not merely stale. Rewriting it is therefore a **blocking task in this feature's own `tasks.md`**, not a follow-up PR deferred until "once the UI exists to screenshot" (the plan's first draft deferred it this way; the design review found that framing wrong for a correction, as opposed to net-new documentation). Annotated screenshots are still necessarily a late task (they require the built UI), but the copy correction itself ships in this PR. |
| 2. Dynamic agent access via the signal catalog | N/A | No new/changed read capability — `CloudWatchPlugin`'s `operations()` catalog is unmodified by this feature; the permission-policy generator *reads* that catalog's real usage but adds nothing to it. |
| 3. Can open an incident from its own signal | N/A | No new signal or trigger source is added; AWS's existing (absent) incident-triggering path is unchanged by this feature and remains tracked separately under story #320, as CLAUDE.md already records. |
| 4. Shared "Integrations Architecture" page updated | PLANNED (revised 2026-09-10 per senior design review S9) | `apps/docs/src/pages/architecture/Integrations.tsx` (lines 406-414 and its provider table) documents AWS's credential model today as "per-tenant IAM role (no keys)" — this feature materially changes that model (customer-chosen policy → Landfall-generated least-privilege policy with two labeled add-on tiers), so the page is now stale on a real point, not merely on a cosmetic detail. "No new integration or architectural shape" (the first draft's N/A reasoning) is true but not the test this DoD item applies — the test is whether the page's existing description of AWS stays accurate, and it would not. A `tasks.md` task updates that page's AWS section. |
| 5. Locally runnable with no real credentials | PASS (revised 2026-09-10 per senior design review S7) | The trust-policy and permission-policy generators are pure functions over already-in-memory data (no AWS call at all) — trivially locally runnable. `AwsOnboardingInfoService` already degrades honestly off-AWS (`{available:false, reason}`), which the wizard surfaces rather than papering over. The resource-access diagnostic's first draft would have broken this PASS (it hand-constructed AWS SDK clients with no LocalStack endpoint override) — revised to route both probes through the **existing** `TenantPluginRegistry.invoke()` path (research.md R7), which already carries the LocalStack override, so this row's claim is now actually true rather than merely asserted. |

**Post-design re-check (after Phase 1)**: Unchanged — Phase 1 design (data-model.md, contracts/)
introduced no new entity requiring a migration, no new external dependency, and no new
cross-cutting surface; every row above holds as evaluated pre-design.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-10 (Opus, adversarial) against
this plan.md + spec.md + research.md + data-model.md + contracts/. Found 3 must-fix (M1: the draft's
reserved secret name would be scheduled for deletion — not freed — by a real `DeleteSecretCommand`
on every actual deployment, permanently poisoning the wizard for any org that ever completed or
cancelled it; M2: `listConnections()` did not filter on `configured`, contradicting this plan's own
contracts and silently breaking the demo-sandbox-seed gate; M3: nothing rejected the reserved draft
connection id from a direct real-connection write), 11 should-fix, and several nits — all resolved
in this revision of spec.md/plan.md/research.md/data-model.md/contracts/ (see each file's
"senior design review" revision markers) before proceeding to `/speckit.tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/604-aws-iam-onboarding/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   ├── aws-role-draft.md
│   ├── aws-trust-policy.md
│   ├── aws-permission-policy.md
│   └── aws-resource-access-diagnostic.md
└── tasks.md              # Phase 2 output (/speckit-tasks command — NOT created by /speckit-plan)
```

### Source Code (repository root)

**Structure Decision**: Web application (NestJS backend under `apps/core-api` + shared library
code under `libs/integrations`, React frontend under `apps/web`) — the existing structure every
other integration in this codebase already uses; no new app, package, or deployable is introduced.

```text
libs/signals/src/
├── model/raw.ts                      # ADD FIELDS (senior design review S2) — OperationDescriptor
│                                      #   gains optional `iamActions?: string[]` and
│                                      #   `permissionTier?: 'core'|'architecture-map'|'optional'`,
│                                      #   so a plugin declares its own IAM footprint instead of a
│                                      #   drift test string-matching its `description`.
└── plugins/cloudwatch/cloudwatch.plugin.ts  # ADD DATA ONLY — each of the 13 operations()
                                       #   entries gains `iamActions`/`permissionTier`; dispatch()
                                       #   and every existing operation are otherwise UNCHANGED.

libs/integrations/src/
├── aws-adapter.ts                    # UNCHANGED — stays the single source of truth for what a
│                                      #   valid role-mode connection is (readAwsConnection);
│                                      #   new code calls it, never re-implements its validation.
├── aws-policy-generator.ts           # NEW — pure functions: buildTrustPolicy(principalArn,
│                                      #   externalId), buildPermissionPolicy({logGroupArns?,
│                                      #   addons?: AddonId[]}) (an id-set from the start — senior
│                                      #   design review S3). Exports BASE_ACTIONS,
│                                      #   ARCHITECTURE_MAP_ACTIONS, OPTIONAL_ACTIONS (senior
│                                      #   design review S1's two real-meaning tiers, replacing one
│                                      #   generic add-on) as literal constants — the drift test
│                                      #   that keeps them honest lives in apps/core-api, not here
│                                      #   (S2 — this lib cannot import @landfall/signals without
│                                      #   an Nx cycle). Logs statements split per S4 (see below).
│                                      #   No I/O, no AWS SDK call, unit-testable in isolation.
├── aws-external-id.ts                # NEW — generateExternalId() (randomBytes-based), the one
│                                      #   place this feature mints the value (FR-001/FR-004).
└── index.ts                          # add `export * from './aws-policy-generator'` and
                                       #   `export * from './aws-external-id'`

apps/core-api/src/integrations/
├── aws-onboarding-info.service.ts    # UNCHANGED (feature 081) — the trust-policy endpoint calls
│                                      #   it, never re-derives the platform identity.
├── secrets-backend.port.ts           # ADD CONSTANT — `AWS_ROLE_DRAFT_CONNECTION_ID` (the reserved
│                                      #   `'__pending_role_setup__'` id, exported once so
│                                      #   integrations.service.ts and AwsRoleDraftService share the
│                                      #   literal — senior design review M3, research.md R1b).
├── aws-role-draft.service.ts         # NEW — the draft lifecycle. `start()` generates a fresh
│                                      #   external id and OVERWRITES the reserved-id row (never
│                                      #   `store.remove()` — senior design review M1, research.md
│                                      #   R1); `get()` reads it back; internally reused by both the
│                                      #   `DELETE /role-setup` route and a successful
│                                      #   `POST /role-setup/complete` (both overwrite, never
│                                      #   remove). Refuses to start if the reserved id is ever
│                                      #   found `configured:true` (defensive — M3).
├── aws-resource-access.service.ts    # NEW — the Story 5 diagnostic. Calls
│                                      #   `AwsIntegrationAdapter.verify()` directly first (no
│                                      #   `IntegrationsService.healthCheck()` side effects, FR-025);
│                                      #   only on success, issues its two probes through the
│                                      #   EXISTING `TenantPluginRegistry.invoke('cloudwatch', ...)`
│                                      #   path — never a hand-rolled AWS SDK client (senior design
│                                      #   review S7, research.md R7) — so the LocalStack endpoint
│                                      #   override, member-account chaining, and 60s credential
│                                      #   cache all apply for free.
├── aws-permission-policy-drift.spec.ts  # NEW — the FR-015 drift test (senior design review S2).
│                                      #   Lives here, not libs/integrations, because it must import
│                                      #   both @landfall/integrations and @landfall/signals (a
│                                      #   dependency direction libs/integrations cannot take
│                                      #   without an Nx cycle). Asserts the set of registered
│                                      #   aws-`integrationId` factories is still exactly
│                                      #   `['cloudwatch']` (a guard against a new epic #627 plugin
│                                      #   silently going unchecked), then asserts
│                                      #   CloudWatchPlugin.operations()'s `iamActions`/
│                                      #   `permissionTier` fields, grouped, equal
│                                      #   aws-policy-generator.ts's exported action-list constants.
├── integrations.controller.ts        # ADD ROUTES — POST/GET/DELETE role-setup (draft),
│                                      #   POST role-setup/complete (senior design review S5 — the
│                                      #   dedicated completion route; the wizard's final step never
│                                      #   calls addConnection()/configure() directly), GET
│                                      #   role-setup/trust-policy, GET
│                                      #   role-setup/permission-policy, POST
│                                      #   connections/:connectionId/resource-access-check (see
│                                      #   contracts/); existing routes unchanged.
├── integrations.service.ts           # FIX (senior design review M2) — `listConnections()` gains
│                                      #   the `&& c.configured` filter `listProviders()` already
│                                      #   has. ADD GUARD (M3) — `configureForTenant()` rejects
│                                      #   `AWS_ROLE_DRAFT_CONNECTION_ID` as a `connectionId` for
│                                      #   every provider, before the SINGLE_CONNECTION_PROVIDERS
│                                      #   check.
└── integrations.module.ts            # ADD PROVIDERS — AwsRoleDraftService, AwsResourceAccessService

apps/web/src/features/integrations/
├── ProviderDetail.tsx                # UNCHANGED (FR-020) — every provider including AWS's own
│                                      #   `authMode:'keys'` path keeps rendering through this
│                                      #   generic component exactly as today.
├── AwsProviderDetail.tsx             # NEW (senior design review S11) — the small wrapper that
│                                      #   OWNS auth-mode selection for AWS, so ProviderDetail
│                                      #   itself never needs to become authMode-aware. Renders:
│                                      #   unconfigured → a keys/role mode picker; configured with
│                                      #   authMode!=='role' → unmodified <ProviderDetail>;
│                                      #   configured with authMode==='role' → <AwsRoleWizard
│                                      #   mode="connected"> (status + Story 5 diagnostic, not the
│                                      #   setup steps again).
├── AwsRoleWizard.tsx                 # NEW — the guided flow (Story 4). GETs the current draft on
│                                      #   mount and only POSTs to start one on a 404 or an explicit
│                                      #   "start over" click — never unconditionally on mount
│                                      #   (senior design review S6's two-tab-race fix). Its final
│                                      #   step submits to POST role-setup/complete (S5) with the
│                                      #   externalId it actually displayed, and shows a connection
│                                      #   label field only when `provider.connectionCount > 0`
│                                      #   (this app's first non-generic multi-connection creation
│                                      #   UI — S11).
├── CopyField.tsx                     # NEW (extracted) — BuzzConnectionView.tsx's private
│                                      #   CopyField component, exported and shared rather than
│                                      #   reimplemented a third time.
├── IntegrationsPanel.tsx             # ADD BRANCH — `id === 'aws'` routes to <AwsProviderDetail>;
│                                      #   every other provider unchanged.
└── AwsResourceAccessStatus.tsx       # NEW — the Story 5 status-view addition, rendered inside
                                       #   the AWS connection's existing health/status display.

apps/docs/src/pages/integrations/
└── Aws.tsx                           # UPDATED (Integration DoD item 1, now BLOCKING per senior
                                       #   design review S8 — see the Constitution Check's DoD
                                       #   table) — the existing "generate your own external id /
                                       #   write your own trust policy" copy is actively wrong once
                                       #   this ships, so the correction ships in this PR; annotated
                                       #   screenshots still follow once the UI exists to capture.

apps/docs/src/pages/architecture/
└── Integrations.tsx                  # UPDATED (Integration DoD item 4, senior design review S9)
                                       #   — the AWS row's "per-tenant IAM role (no keys)"
                                       #   description is extended to describe the generated
                                       #   least-privilege policy and its two add-on tiers.
```

## Complexity Tracking

*No entries — the Constitution Check above found no violation requiring justification. The
zero-migration design (draft state reuses the existing `configured: false` column and unique
index rather than introducing a new table or a new persistence concept) is itself the thing that
keeps this plan free of a Complexity Tracking entry that a bespoke draft-storage mechanism would
otherwise have required.*
