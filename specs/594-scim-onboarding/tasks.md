---

description: "Task list for Self-Service Identity Onboarding (epic #594)"
---

# Tasks: Self-Service Identity Onboarding (SCIM Admin UI, Durable Group→Role Mapping, Provider Guides)

**Input**: Design documents from `specs/594-scim-onboarding/` (spec.md, plan.md, research.md,
data-model.md, contracts/scim-admin.md, quickstart.md) — all revised per the mandatory senior
design review (2026-09-11); see `research.md`'s Addendum (R9-R18) for full rationale behind every
task that differs from a naive reading of the epic.

**Tests**: Included — `plan.md`'s Constitution Check (Principle VII) and the review's explicit
demand for an M1 regression test both require unit + integration coverage, not just implementation.

**Organization**: Tasks are grouped by user story (US1 = #596 panel, US2 = #597 durable mapping,
US3 = #598 provider guides), in spec.md's priority order (US1/US2 = P1, US3 = P2).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Verify migration numbering against `origin/dev` at implement time (N1 — coordinate with
  epic #201): ran `git fetch origin dev && git ls-tree origin/dev -r --name-only | grep
  migrations | sort | tail`. Result: HEAD is `0061_vendor_status_watch`; no open PR or branch
  claims `0062` (checked `gh pr list` and issue #201, which has no open PR). **Migration number
  confirmed: `0062_scim_group_role_mappings`.**
  **Renumbered post-merge (2026-09-11):** rebasing PR #2209 onto `origin/dev` after review found
  epic #201's PR #2213 had merged first as `0062_maintenance_windows`, claiming the number this
  task originally verified as free. Renumbered to **`0063_scim_group_role_mappings`** — the
  migration directory, its internal header comment, and every doc reference below were updated
  accordingly.

---

## Phase 2: Foundational (blocking prerequisites for both US1 and US2)

**⚠️ CRITICAL**: Complete before US1/US2 controller work below.

- [X] T002 [P] Create `libs/contracts/src/dto/scim.ts`: `SetScimGroupRoleMappingSchema` (`{
  groupName: z.string().trim().min(1).max(255), roleKey: z.string().trim().min(1).max(100) }`) and
  `ScimGroupRoleMappingViewSchema` (`{ groupName, roleKey, updatedAt: z.string().datetime(),
  updatedBy: z.string().nullable() }`), with inferred `SetScimGroupRoleMapping` /
  `ScimGroupRoleMappingView` types. Export the new file from `libs/contracts/src/index.ts`.
- [X] T003 [P] Add `scimBaseUrl: z.string().url().optional()` to `OrganizationSchema` in
  `libs/contracts/src/dto/organizations.ts`, and `scimBaseUrl: string` to the plain `Organization`
  interface in `apps/web/src/api/onboarding.ts` (R12/S3).
- [X] T004 [P] Add the `ScimGroupRoleMapping` Prisma model (per `data-model.md`) and the
  `Organization.scimGroupRoleMappings` inverse relation to `libs/persistence/prisma/schema.prisma`.
- [X] T005 Create `libs/persistence/prisma/migrations/0063_scim_group_role_mappings/migration.sql`
  (table, unique index on `(tenant_id, group_name)`, tenant index, FK to `organizations` ON DELETE
  RESTRICT, `ENABLE`+`FORCE ROW LEVEL SECURITY`, `tenant_isolation` policy, grants to
  `landfall_app` — mirrors `0057_source_installs` verbatim in shape per `data-model.md`). Depends
  on T004. Run `pnpm nx run persistence:db:generate` afterward.

**Checkpoint**: Schema, contracts, and migration exist — US1 and US2 controller/service work can
now proceed in parallel by file (they touch different methods of the same two files, so implement
sequentially in practice, but nothing in one blocks review/testing of the other).

---

## Phase 3: User Story 1 — SCIM admin panel (#596, Priority: P1) 🎯 MVP

**Goal**: An org admin with the `scim` entitlement can enable/disable/rotate SCIM and see the base
URL + token from Settings → Security, with no direct API call.

**Independent Test**: Enable SCIM for a test org from the UI; confirm the token shows once and
never again on reload; confirm disable/re-enable/rotate all work with visible state changes.

### Implementation for User Story 1

- [X] T006 [US1] In `apps/core-api/src/scim/scim-admin.controller.ts`: add `EntitlementsGuard` to
  the controller's `@UseGuards` and `@RequiresEntitlement('scim')` at the class level (mirrors
  `tenant-idp-admin.controller.ts` exactly) — closes FR-007's verified gap.
- [X] T007 [US1] In `apps/core-api/src/scim/scim.module.ts`: register `EntitlementsGuard` as a
  provider and import `OnboardingModule` (for `MeService`, needed by T019 in US2 — importing it
  now keeps this module's DI graph correct before the new routes land).
- [X] T008 [US1] In `apps/core-api/src/organizations/organizations.service.ts`'s `toContract()`:
  add `scimBaseUrl: `${this.config.publicBaseUrl}/scim/v2/${org.slug}`` (identical formula to
  `ScimService.scimBase()`), always present like `workspaceUrl` (R12/S3).
- [X] T009 [P] [US1] Add `getOrganization(slug)` to `apps/web/src/api/onboarding.ts` (`GET
  /o/:slug/organization`, `fetchJson`).
- [X] T010 [P] [US1] Create `apps/web/src/api/scim.ts` with `enableScim(slug)`, `disableScim(slug)`
  client functions (mirrors `apps/web/src/api/tenant-idp.ts` conventions: `fetchJson`/`fetchVoid`).
- [X] T011 [US1] Create `apps/web/src/features/settings/ScimSettings.tsx`: on mount, load
  `getOrganization(slug)` (for `scimEnabled`/`scimBaseUrl`) and `getSubscription(slug)`
  (`apps/web/src/api/billing.ts`, already exists) to check
  `entitlements.featureFlags.includes('scim')` BEFORE rendering controls (R13/S4 — view-time
  upsell, not only on a failed submit). When entitled: show the base URL and the bearer-token
  header format (`Authorization: Bearer <token>`) at all times (FR-003, not only at enable time), an
  Enable/Rotate button revealing the raw token exactly once in a dismiss-once modal (mirrors
  `ApiKeys.tsx`'s `revealedKey` pattern, R14/S5, not `IdentityProviderSettings.tsx`'s write-only
  secret pattern), and a Disable button updating state immediately (FR-005) via the `run()`
  busy/error/notice helper and `humanizeApiError` (mirrors `IdentityProviderSettings.tsx`'s panel
  chrome). When not entitled: the same actionable "available on a paid plan" copy pattern
  (FR-006), no controls.
- [X] T012 [US1] In `apps/web/src/features/settings/SecurityPanel.tsx`: mount `<ScimSettings
  slug={slug} />` UNCONDITIONALLY — outside the `federation === true` branch, alongside the
  always-rendered `SsoConfig` (R15/S6: SCIM works regardless of `TENANT_IDP_ENABLED`).
- [X] T013 [US1] In `apps/core-api/test/integration/entitlements-gating.integration-spec.ts`: add
  `POST /o/:slug/scim/enable` and `POST /o/:slug/scim/disable` to `configurationRequests()`,
  asserting `402` only once the plan lapses to `starter` (SC-005, mirrors the existing `sso`
  assertions in the same spec).
- [X] T014 [US1] In `apps/core-api/test/integration/scim.integration-spec.ts`: before each
  `enable()` call in `beforeAll`, move the org onto the `team` plan (a `setPlan`-style helper,
  mirroring `entitlements-gating.integration-spec.ts`) — required because `starter` (the default)
  no longer grants `scim` once T006 ships (M3/M4).

**Checkpoint**: User Story 1 fully functional and independently testable (enable/disable/rotate,
entitlement gate, no group-mapping UI yet).

---

## Phase 4: User Story 2 — Durable group→role mapping (#597, Priority: P1)

**Goal**: A group→role mapping survives a restart and is visible to every replica; an IdP's own
`Groups` push can never alter an admin's explicit mapping (M1).

**Independent Test**: Configure a mapping, restart `core-api` (or use two independent `withTenant`
calls in a test), confirm the next provisioning request still resolves the configured role; confirm
a simulated IdP group-sync push for the same group does NOT change the stored mapping.

### Implementation for User Story 2

- [X] T015 [US2] In `apps/core-api/src/scim/scim.service.ts`: remove the `groupRoleMap` field and
  its `TODO(US6)` comment (FR-016). Rewrite `resolveRoleKey` as `private async resolveRoleKey(tx:
  DbClient, tenantId: string, groups: ScimGroupRef[] | undefined): Promise<string>` — build the
  lowercased/trimmed candidate name list, issue exactly ONE
  `tx.scimGroupRoleMapping.findMany({ where: { tenantId, groupName: { in: names } } })` wrapped in
  `try/catch` (on error, throw `scimError(503, 'SCIM role mapping lookup is temporarily
  unavailable; retry.')` — R10/S1), build a `Map` from the rows, then apply the EXISTING precedence
  order unchanged (explicit mapping → `roleKeyForGroupName` convention → next group → default;
  R11/S2).
- [X] T016 [US2] In the same file: move the `resolveRoleKey` call to INSIDE `provisionUser`'s and
  `patchUser`'s existing `withTenant(...)` callbacks — called first, before `resolveRole` — so a
  lookup failure throws before any `membership.upsert`/`update` runs (R10/S1 — fail closed before
  any write). Adjust `patchUser`'s post-transaction "did the role change" check to compare
  `effectiveRoleKey !== record.roleKey` directly (it no longer has a standalone `nextRoleKey`
  variable computed outside the transaction).
- [X] T017 [US2] In the same file: rewrite `upsertGroup` as a **pure SCIM-protocol echo** — remove
  every read/write of `scimGroupRoleMapping`/the old `Map`; keep validating `displayName` and
  returning the identical `{ schemas, id, displayName, meta }` envelope (M1 — the critical fix: an
  IdP's `Groups` push must never be able to create or alter a durable mapping row).
- [X] T018 [US2] In the same file: add three new public methods: `listGroupRoleMappings(slug)` (→
  `ScimGroupRoleMappingView[]`, ordered by `groupName`, resolves `updatedBy` user ids to display
  names via `user.displayName ?? user.email.split('@')[0]`, the exact pattern
  `tenant-idp.service.ts` uses for `testedBy` — N4); `setGroupRoleMapping(actorUserId, slug,
  groupName, roleKey)` (upserts on `(tenantId, groupName.trim().toLowerCase())` inside
  `withTenant`, audits `scim.group_role_mapping.set` with `actorType: 'human'`); and
  `removeGroupRoleMapping(actorUserId, slug, groupName)` (idempotent `deleteMany` inside
  `withTenant`, audits `scim.group_role_mapping.removed`). All three call the existing
  `resolveOrgBySlug` first.
- [X] T019 [US2] In `apps/core-api/src/scim/scim-admin.controller.ts`: add `GET groups` (→
  `listGroupRoleMappings`), `PUT groups` (body `SetScimGroupRoleMappingSchema` via
  `ZodValidationPipe`, → `setGroupRoleMapping`), and `DELETE groups` (`@Query('groupName')`,
  manual `BadRequestException` if the trimmed value is empty, → `removeGroupRoleMapping`, `204`
  always) — **no `:groupName` path segment on either mutating route** (R17/S8). Add a private
  `resolve()` helper resolving `actorUserId` via `MeService.resolveUserId` (mirrors
  `DomainClaimController.resolve()`) for the two mutating routes.
- [X] T020 [P] [US2] Create `apps/core-api/src/scim/scim.service.spec.ts`: (a) multi-group
  precedence — an explicit mapping wins over a later group's system-role-name convention match and
  vice versa depending on payload order (FR-010/FR-011, M2); (b) **the M1 regression test** — set
  `engineering → admin` via `setGroupRoleMapping`, then call `upsertGroup` twice (once simulating
  `POST /Groups`, once `PATCH /Groups/:id`) for `displayName: 'Engineering'`, and assert
  `listGroupRoleMappings` and the next `resolveRoleKey` resolution are BOTH unchanged; (c) the
  fail-closed `503` path when the mocked Prisma client's `findMany` rejects, asserting no
  `membership.upsert` call was made.
- [X] T021 [P] [US2] Create
  `apps/core-api/test/integration/scim-group-role-mapping.integration-spec.ts`: create a mapping
  under tenant A's `withTenant` context; assert tenant B's `withTenant` context reads zero rows
  (RLS cross-tenant isolation, AC2); read tenant A's mapping again via a second, independently
  constructed `withTenant` call (simulating a second replica) and assert identical content (AC1/AC3,
  per `research.md` R8).
- [X] T022 [US2] Add `GET/PUT/DELETE /o/:slug/scim/groups` to
  `entitlements-gating.integration-spec.ts`'s `configurationRequests()` (extends T013 now that the
  routes exist), asserting `402` post-lapse and NOT `402` on the `team` plan.
- [X] T023 [P] [US2] Extend `apps/web/src/api/scim.ts` with `listGroupMappings(slug)`,
  `setGroupMapping(slug, groupName, roleKey)`, `removeGroupMapping(slug, groupName)`.
- [X] T024 [US2] Extend `ScimSettings.tsx` with a group→role mapping table: list rows
  (`groupName`/`roleKey`/`updatedAt`/`updatedBy`), an add/edit row (group name + role key inputs +
  save), and a remove action per row — satisfies Story 2 AC5 ("see, in one place, which mapping
  applies").

**Checkpoint**: User Stories 1 AND 2 both independently functional; the M1 regression test passes.

---

## Phase 5: User Story 3 — Provider setup guides (#598, Priority: P2)

**Goal**: An admin unfamiliar with the product can connect Okta/Azure AD/Google
Workspace/generic-OIDC end to end from a docs guide alone.

**Independent Test**: Follow one guide start-to-finish in a real (or generic OIDC) provider test
tenant and complete both the sign-in and SCIM push connection without consulting anything else.

### Implementation for User Story 3

- [X] T025 [P] [US3] Create `apps/docs/src/pages/identity/Okta.tsx` (eyebrow, lead, flow diagram,
  numbered steps for both the OIDC app registration — callback URL
  `${origin}/o/${slug}/auth/sso/callback` — and the SCIM push integration — base URL/bearer token
  from Story 1's panel, header format — plus a stated last-verified date; FR-017/018/020).
- [X] T026 [P] [US3] Create `apps/docs/src/pages/identity/AzureAd.tsx` (Entra ID's own current
  console navigation, not a Okta copy with names swapped — FR-018 AC2).
- [X] T027 [P] [US3] Create `apps/docs/src/pages/identity/GoogleWorkspace.tsx` (Google Workspace's
  own console navigation).
- [X] T028 [P] [US3] Create `apps/docs/src/pages/identity/GenericOidc.tsx` (standard OIDC
  discovery/claims + generic SCIM push configuration, sufficient for any standards-compliant
  provider — FR-017 AC3).
- [X] T029 [US3] Add four `PAGES` entries (`section: 'Get started'`, path/label/title/description)
  to `apps/docs/src/nav.ts` for the four pages above.
- [X] T030 [US3] Add four routes to `apps/docs/src/App.tsx`'s `ROUTES` map (imports +
  `'/identity/...': () => <...Doc />` entries).
- [X] T031 [US3] Add four cards (one per provider, under the `Get started` `dc-cap`, matching the
  existing per-integration-card density in `DocsIndex.tsx` — e.g. how Prometheus/Loki/Grafana each
  get their own card) to `apps/docs/src/pages/DocsIndex.tsx`.

**Checkpoint**: All three user stories independently functional.

---

## Phase 6: Polish & Cross-Cutting

- [X] T032 Reproduce the exact CI commands locally: `pnpm nx affected -t lint typecheck test
  --base=origin/dev --head=HEAD`. Fix until genuinely green (not just "tests I ran passed").
- [X] T033 Run the touched Testcontainers integration specs one at a time (per
  `integration-tests-local-caveats`): `scim.integration-spec.ts`,
  `entitlements-gating.integration-spec.ts`, `scim-group-role-mapping.integration-spec.ts` —
  `pnpm nx run core-api:test:integration -- <spec-path>` (heap flag per that memory note).
- [X] T034 Update `specs/594-scim-onboarding/spec.md`'s Status line (`Draft` → `Implemented (PR
  #N)`) once the PR number is known, per `specs/README.md`'s convention.

---

## Dependencies & Execution Order

- **Setup (T001)** → no dependencies.
- **Foundational (T002-T005)** → depends on T001; BLOCKS all controller/service work in US1/US2
  (both new routes reference the contracts schemas and, for US2, the Prisma model).
- **US1 (T006-T014)** → depends on Foundational. Independently testable/shippable on its own
  (enable/disable/rotate + entitlement gate, no group-mapping UI).
- **US2 (T015-T024)** → depends on Foundational; T019 additionally depends on T007 (MeService
  available in `ScimModule`'s DI graph) and T002 (Zod schema). Independently testable via the API
  even before US1's UI exists (`quickstart.md` steps 5/6/6a).
- **US3 (T025-T031)** → depends only on Foundational being irrelevant to it and on Story 1's panel
  existing well enough to describe accurately (T011) — practically sequenced last since its content
  references the base URL/token screen, but carries no code dependency.
- **Polish (T032-T034)** → depends on T006-T031 all being complete.

## Parallel Opportunities

- T002, T003, T004 (Foundational) — different files, run in parallel.
- T009, T010 (US1 web API clients) — different files, parallel.
- T020, T021 (US2 tests) — different files, parallel.
- T023 (US2 web API client) — parallel with T020/T021.
- T025-T028 (US3 docs pages) — four independent files, fully parallel.

## Suggested MVP scope

User Story 1 alone (T001-T014) ships the highest-leverage gap (an admin can turn on SCIM without a
raw API call) and closes the live entitlement-bypass defect (FR-007) — independently valuable even
before US2's durable-mapping fix or US3's guides land. Given US2 fixes a live data-loss/
privilege-demotion defect (M1), it is priority-equal (P1) and should ship in the same PR per the
epic's own framing; US3 (P2) is additive documentation and could ship separately without blocking
either.
