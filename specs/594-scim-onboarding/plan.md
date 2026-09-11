# Implementation Plan: Self-Service Identity Onboarding (SCIM Admin UI, Durable Group→Role Mapping, Provider Guides)

**Branch**: `594-scim-onboarding` | **Date**: 2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/594-scim-onboarding/spec.md`, GitHub epic
[#594](https://github.com/landfalls-ai/landfall/issues/594) and sub-issues #596/#597/#598.

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Feature 043 shipped self-service per-org OIDC federation and a SCIM 2.0 provisioning backend, both
gated behind `sso`/`scim` plan entitlements — but three real gaps remain, each verified against
current `origin/dev` rather than assumed: (1) the SCIM group→role mapping lives in a process-local
`Map`, a live stateless-services violation flagged by its own `TODO(US6)` comment; (2) there is no
admin UI over the SCIM enable/disable backend that already exists; (3) `ScimAdminController`'s
enable/disable routes are missing the `EntitlementsGuard`/`@RequiresEntitlement('scim')` the epic's
own issue #596 incorrectly assumed was already there, so a lapsed-entitlement org can currently
bypass the paywall by calling the API directly. This plan: (a) adds a new `ScimGroupRoleMapping`
Prisma table (RLS-protected, same shape as `IntegrationConfig`/`SourceInstall`) and makes
`resolveRoleKey` read through it (folded into the existing provisioning transaction) instead of
memory — **`upsertGroup`, the IdP-facing `Groups`-push handler, is deliberately changed to a pure
protocol echo that never writes this table at all** (senior design review M1, 2026-09-11: the
original design let a routine IdP group-sync silently overwrite an admin's explicit mapping, a real
privilege-demotion bug — see `research.md`'s Addendum); (b) adds list/create/update/delete admin
routes for that table (the only writer/eraser) and closes the entitlement gate on the existing
enable/disable routes; (c) builds a `ScimSettings.tsx` panel mirroring
`IdentityProviderSettings.tsx`'s panel chrome and `ApiKeys.tsx`'s write-once-token reveal, mounted
unconditionally in `SecurityPanel.tsx`; (d) adds four provider setup guides (Okta, Azure AD/Entra
ID, Google Workspace, generic OIDC) to the docs site under the `Get started` section, following the
existing page/route/`nav.ts`/`DocsIndex`
mechanics.

## Technical Context

**Language/Version**: TypeScript (NestJS 11 backend, React 18 SPA) — matches the existing
`apps/core-api`/`apps/web`/`apps/docs` stack; no new language.
**Primary Dependencies**: `@nestjs/common`, `@landfall/persistence` (Prisma), `@landfall/auth`
(OpenFGA `PoliciesGuard`), `@landfall/observability` (`AuditService`), existing `EntitlementsGuard`
(`apps/core-api/src/billing`) — all already in use by the sibling `tenant-idp` module this plan
mirrors. No new dependency added.
**Storage**: PostgreSQL via Prisma — one new table, `scim_group_role_mappings` (see
`data-model.md`), migration `0063_scim_group_role_mappings` (renumbered from `0062` post-rebase —
epic #201's PR #2213 claimed `0062_maintenance_windows` first; see `research.md` R18).
**Testing**: Jest unit tests (`ScimService` role resolution, `EntitlementsGuard` wiring) +
Testcontainers integration spec for RLS/cross-replica behavior (`pnpm nx run-many -t
test:integration`), matching this codebase's existing split.
**Target Platform**: Same deployable units as today — `core-api` (REST + admin routes), `web`
(SPA), `docs` (static site). No new deployable app.
**Project Type**: Web application (NestJS backend + React frontend + static docs site) — existing
monorepo structure, `apps/`+`libs/`.
**Performance Goals**: Not a new hot path — one indexed lookup (`(tenant_id, group_name)` unique
index) per SCIM provisioning request, replacing an in-memory `Map.get`; no measurable latency
regression expected, no explicit target beyond "does not visibly slow SCIM provisioning."
**Constraints**: RLS must hold under the deployed `landfall_app` FORCE-RLS role (Principle II);
`EntitlementsGuard` must never reach the SCIM ingest path (`ScimController`), only configuration
routes (per that guard's own documented invariant).
**Scale/Scope**: Per-tenant group counts are small (tens, not thousands, of directory groups per
organization in the real IdPs this targets) — no pagination designed for `GET
.../scim/groups` in this iteration; revisit if a real customer's group count makes that a genuine
problem (not observed, not assumed necessary now).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infra plumbing. The durable mapping reuses this schema's own established tenant-config-table pattern (`IntegrationConfig`, `SourceInstall`) and Postgres RLS — not a new persistence technology. The admin UI reuses this repo's own React/settings conventions. Nothing here is infra (identity/authz/messaging/workflow/secrets) that a CNCF/OSS component would replace; it is this product's own core admin surface over its own existing SCIM adapter. |
| II. Security & tenant isolation | PASS | New table `scim_group_role_mappings` gets `ENABLE`+`FORCE ROW LEVEL SECURITY` and the identical `tenant_isolation` policy as `IntegrationConfig`/`SourceInstall` (`data-model.md`); every read/write goes through `withTenant`. New admin routes carry the same three-guard stack as `tenant-idp-admin.controller.ts`: `SessionAuthGuard` → `PoliciesGuard`/`@RequirePermission('admin', ...)` → `EntitlementsGuard`/`@RequiresEntitlement('scim')` (`research.md` R4, `contracts/scim-admin.md`). The `scim` entitlement gap on the existing enable/disable routes — a genuine unauthenticated-by-plan bypass verified live on `dev` — is the one defect this plan actively closes, not merely avoids introducing. No secret is added; the existing write-once bearer-token convention is preserved unchanged. |
| III. Stateless & N-up safe | PASS | This IS the fix for a stateless-services violation: `ScimService.groupRoleMap`'s process-local `Map` is removed and replaced by a durable, RLS-backed table read via `withTenant` on every call — the exact property Story 2's acceptance criteria (spec.md) test directly (survives restart, identical across two independent `withTenant` reads simulating two replicas). No new background/worker path is introduced (no `BACKGROUND_ROLES` question applies — this is synchronous request-path code). |
| IV. Event-sourced truth & provenance | PASS | Every mapping create/update/delete is audited via the existing `AuditService.record()` call (`scim.group_role_mapping.set` / `.removed`, `contracts/scim-admin.md`), matching every other SCIM mutation (`scim.enabled`, `scim.provisioned`, etc.) already in `ScimService`. This is tenant admin configuration, not incident timeline state (same category as `IntegrationConfig`/`SourceInstall`, both of which are audited-not-timelined), so no incident event is expected or added. |
| V. Suggest only, one approval | PASS | Not applicable — no remediation, no outbound comms. Nothing here proposes or executes an action on the customer's infrastructure. |
| VI. Monorepo & NestJS | PASS | All new code lands in `apps/core-api` (NestJS), `apps/web` (React), `apps/docs` (React/Vite) and `libs/persistence` (Prisma schema) — no code outside the monorepo, no new deployable app. |
| VII. Spec-driven, test-backed | PASS | `spec.md` → this `plan.md` → `contracts/scim-admin.md` → `data-model.md` precede any code. Unit coverage: `ScimService` role-resolution behavior change, `EntitlementsGuard` wiring on the admin controller. Integration coverage: a new Testcontainers spec exercising RLS cross-tenant isolation and cross-"replica" (two independent `withTenant` calls) consistency (`research.md` R8), directly testing Story 2's AC1-AC3. |

**Integration Definition of Done** — fill only if this feature adds or materially changes an
externally-facing integration (telemetry source, cloud account, comms/paging, auth, source
control). All five are required for Done; mark PLANNED at gate time and PASS at implementation.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED (this feature's own Story 3) | Four new pages under `apps/docs/src/pages/identity/`, routed, added to `nav.ts` (`section: 'Get started'`, `research.md` R6), with a `DocsIndex.tsx` card. Screenshot placeholders follow the `Aws.tsx`/`Datadog.tsx` pattern; real screenshots are a docs-content task, not a design blocker. |
| 2. Dynamic agent access via the signal catalog | **N/A — reasoned, not silently skipped** | SCIM/OIDC identity federation is an auth mechanism for *this organization's own membership*, not a telemetry/observability source. There is nothing for the investigator agent to read here (`research.md` R7); the DoD's own scope list is telemetry/cloud/comms/auth/source-control *providers a customer connects for investigation*, and the auth-provider case was already fulfilled by feature 043, which this plan extends rather than duplicates. |
| 3. Can open an incident from its own signal | **N/A — reasoned, not silently skipped** | A SCIM sync success/failure or an OIDC sign-in event is not a monitored `TriggerSource` signal type, and inventing one is explicitly out of this feature's scope per the epic (`spec.md` Out of scope, carried from #594). Identity federation is not an incident-triggering surface in this product's model — no plan in this repo has treated it as one, including 043 itself. |
| 4. Shared "Integrations Architecture" page updated | **N/A — reasoned, not silently skipped** | That page describes signal-source integrations reachable via the `@landfall/signals` plugin catalog; identity federation was never modeled there (043 did not add itself to it either) and adding it now would misrepresent the page's actual scope, not correct an omission. |
| 5. Locally runnable with no real credentials | PASS | Story 1/2 are fully exercisable with no external IdP at all — `quickstart.md` steps 4-6 configure and prove the mapping durability using only `curl` against the local `core-api` and the existing token-authenticated SCIM ingest endpoint, exactly as `ScimService`'s existing tests already do. Story 3's guides describe a real external console but require no credential to build, review, or render — the guide pages are static content, not a live integration test. |

**Post-design re-check (after Phase 1)**: Unchanged. `data-model.md`/`contracts/scim-admin.md`
confirmed the RLS shape and guard stack claims made above against the live `SourceInstall`
migration and `tenant-idp-admin.controller.ts` source; nothing in Phase 1 design surfaced a new
violation or required a different approach than what this Constitution Check already states.

**Mandatory senior design review** (constitution v1.3.0): **run 2026-09-11** — 5 must-fix
(including a critical privilege-demotion bug, M1: the first draft's `upsertGroup` let a routine IdP
group-sync push silently overwrite an admin's explicit group→role mapping), 8 should-fix, 6 nits.
All resolved before `/speckit.tasks`; full findings and resolutions in `research.md`'s Addendum
(R9-R18) and reflected in this plan, `data-model.md`, and `contracts/scim-admin.md`. Highlights:
`upsertGroup` no longer writes the durable table at all (M1); `resolveRoleKey` folds into the
existing `withTenant` transaction and fails closed with a SCIM-shaped `503` (S1/S2); the mutating
group routes address the group by body/query, not a raw `:groupName` path segment (S8); no new
status route (`GET /o/:slug/organization` gains `scimBaseUrl` instead, S3); `ScimSettings` mounts
in `SecurityPanel.tsx` outside the `TENANT_IDP_ENABLED`-gated branch (S6); R6's claim about
`Administration.tsx` missing from `nav.ts`'s `PAGES` was factually wrong and is corrected (M5).

## Project Structure

### Documentation (this feature)

```text
specs/594-scim-onboarding/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── scim-admin.md     # Phase 1 output
└── tasks.md              # Phase 2 output (NOT created by this command)
```

### Source Code (repository root)

```text
apps/core-api/src/scim/
├── scim.service.ts               # MODIFIED: groupRoleMap → ScimGroupRoleMapping table;
│                                  #   resolveRoleKey becomes async + takes `tx`, folds into the
│                                  #   existing withTenant block, fails closed (503) on lookup
│                                  #   error; upsertGroup becomes a PURE ECHO (no table write —
│                                  #   M1 fix); TODO(US6) removed
├── scim-admin.controller.ts      # MODIFIED: + EntitlementsGuard/@RequiresEntitlement('scim');
│                                  #   + GET /groups, PUT /groups (body-addressed),
│                                  #   DELETE /groups?groupName=... (query-addressed — S8)
├── scim.module.ts                # MODIFIED: + EntitlementsGuard provider, + MeService import
├── scim.service.spec.ts          # NEW — unit coverage incl. the M1 regression test (an admin
│                                  #   mapping survives a simulated IdP Groups push) and multi-group
│                                  #   precedence
├── scim.controller.ts            # UNCHANGED (ingest path, deliberately untouched)
└── scim.types.ts                 # UNCHANGED

apps/core-api/src/organizations/
└── organizations.service.ts      # MODIFIED: toContract() gains scimBaseUrl (R12/S3)

apps/core-api/test/integration/
├── entitlements-gating.integration-spec.ts   # MODIFIED: + SCIM routes in configurationRequests()
├── scim.integration-spec.ts                  # MODIFIED: seed the `team` plan before enable/etc.
└── scim-group-role-mapping.integration-spec.ts  # NEW — RLS/cross-replica coverage (R8)

libs/contracts/src/dto/
└── scim.ts                       # NEW — SetScimGroupRoleMappingSchema, ScimGroupRoleMappingView
libs/contracts/src/dto/organizations.ts  # MODIFIED: + scimBaseUrl on OrganizationSchema

libs/persistence/prisma/
├── schema.prisma                 # MODIFIED: + ScimGroupRoleMapping model, + Organization relation
└── migrations/0063_scim_group_role_mappings/migration.sql   # NEW — renumbered from 0062 at
                                   #   rebase time; origin/dev had moved past 0061 to
                                   #   0062_maintenance_windows — see research.md R18/N1

apps/web/src/
├── features/settings/
│   ├── ScimSettings.tsx          # NEW — mirrors IdentityProviderSettings.tsx panel chrome +
│   │                              #   ApiKeys.tsx's write-once-token reveal modal (R14/S5)
│   └── SecurityPanel.tsx         # MODIFIED: mounts ScimSettings UNCONDITIONALLY, outside the
│                                  #   `federation === true` branch (R15/S6)
└── api/
    ├── scim.ts                   # NEW — mirrors tenant-idp.ts conventions
    ├── onboarding.ts             # MODIFIED: + getOrganization(slug) (didn't exist before; needed
    │                              #   for scimEnabled/scimBaseUrl, R12/S3)
    └── billing.ts                # UNCHANGED — getSubscription(slug) already exists (R13/S4)

apps/docs/src/
├── pages/identity/
│   ├── Okta.tsx                  # NEW
│   ├── AzureAd.tsx                # NEW
│   ├── GoogleWorkspace.tsx        # NEW
│   └── GenericOidc.tsx            # NEW
├── nav.ts                        # MODIFIED: + 4 entries, section: 'Get started'
├── App.tsx                       # MODIFIED: + 4 routes
└── pages/DocsIndex.tsx           # MODIFIED: + 4 cards (or 1 card linking to a landing sub-nav —
                                   #   finalized at task-generation time based on DocsIndex's
                                   #   existing card density)
```

**Structure Decision**: Existing web-application layout (NestJS backend / React SPA / React docs
site under one monorepo) is unchanged. All new files land inside the existing `apps/core-api/src/scim`,
`apps/web/src/{features/settings,api}`, and `apps/docs/src/pages` directories, alongside the exact
modules this plan's reuse claims cite (`tenant-idp-admin.controller.ts`, `IdentityProviderSettings.tsx`,
`tenant-idp.ts`, `Aws.tsx`/`Datadog.tsx`). No new top-level app or package is created.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
