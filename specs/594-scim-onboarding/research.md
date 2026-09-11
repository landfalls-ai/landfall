# Research: Self-Service Identity Onboarding

All items below were resolved by reading the live source at
`/Users/pickjonathan/WorkSpace/landfall-worktrees/594-scim-onboarding` (branch `594-scim-onboarding`,
based on `origin/dev`), not assumed from the epic's prose. File:line references are as of that
checkout.

## R1 — Persistence shape for the group→role mapping

**Decision**: A new tenant-scoped table `scim_group_role_mappings`, one row per (tenant, group
name), replacing `ScimService.groupRoleMap` (`apps/core-api/src/scim/scim.service.ts:64`).

**Rationale**: `IntegrationConfig` (`libs/persistence/prisma/schema.prisma:1062`,
`@@map("integration_configs")`) and its more recent sibling `SourceInstall`
(`schema.prisma:1125`, `@@map("source_installs")`, migration `0057_source_installs`) are both
"tenant-owned admin configuration, not an incident fact" per their own doc comments — the exact
category this mapping falls into. `SourceInstall`'s migration
(`libs/persistence/prisma/migrations/0057_source_installs/migration.sql`) is the tighter precedent
because it is a small, single-purpose lookup table (not `IntegrationConfig`'s wider
secrets/health-check shape): `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` +
`CREATE POLICY "tenant_isolation" ... USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
WITH CHECK (...)` + `GRANT ... TO "landfall_app"`. This feature's migration (`0063_scim_group_role_mappings`,
renumbered from `0062` post-rebase — see R18 below)
copies that block verbatim with the table name substituted.

**Alternatives considered**:
- A JSON blob column on `Organization` (e.g. `scimGroupRoleMap Json?`) — rejected: no per-row audit
  trail (who set which mapping when), no unique constraint enforcement at the DB layer for
  case-insensitive group names, and every other tenant-config surface in this schema uses a
  dedicated table, not a blob, once the config has more than one conceptual entry per tenant
  (`IntegrationConfig`/`SourceInstall` both chose a table over a blob for exactly this reason).
- Reusing `IntegrationConfig`'s `nonSecrets Json` column keyed by `integrationId = 'scim'` —
  rejected: that model's grain is one row per (tenant, integration, connection), and cramming an
  arbitrary-length group→role map into its `nonSecrets` JSON loses the unique-per-group constraint
  and audit-by-row property a dedicated table gives for free.

## R2 — Stable identifying key for a group

**Decision**: The SCIM group's `displayName`, lowercased and trimmed. Unique per
`(tenantId, groupName)`.

**Rationale**: Re-reading `ScimService.upsertGroup` (`scim.service.ts` — "Groups" section) shows it
mints a **fresh `randomUUID()` as the SCIM resource `id` on every single call** — Landfall's own
Group resource has no persisted, idempotent `id` today, so a real IdP's repeated `Groups` push for
what a human would call "the same group" arrives with a different `id` every time. Keying a durable
table on `id` would therefore create a new orphaned row on every push, which is actively wrong, not
merely a style choice. `resolveRoleKey`'s existing group-name extraction
(`(group.display ?? group.displayName ?? group.value ?? '').toString().trim()`) already prefers
display-name-shaped fields first when reading a group reference off a *User* payload — the
production code already treats display name as the practical identity. This is recorded in
`spec.md`'s Clarifications section as a verified fact, not a preference.

**Alternatives considered**:
- SCIM group `externalId` (present on `ScimGroupPayload`, `scim.types.ts:64`) — rejected as the
  *primary* key: it is optional and not every IdP populates it consistently, whereas `displayName`
  is required (`upsertGroup` already 400s without it). `externalId` may be worth capturing
  alongside `displayName` for debugging (nullable column) but is not made the matching key.
- The Group resource `id` — rejected per above (not idempotent as currently implemented).

## R3 — Admin surface: new endpoints vs. reusing existing reads

**Decision**: New routes on the existing `/o/:slug/scim` admin namespace
(`apps/core-api/src/scim/scim-admin.controller.ts`): `GET /groups` (list), `PUT /groups/:groupName`
(create-or-update, case-insensitive key), `DELETE /groups/:groupName` (remove).

**Rationale**: `scim-admin.controller.ts` today exposes only `POST /enable` and `POST /disable` —
there is no read surface for group mappings because nothing durable exists yet to read. Membership
rows carry `source: 'scim'` and a resolved `roleId` (queried via `listUsers`'s
`tx.membership.findMany({ where: { tenantId, source: 'scim' }, include: { role: ... } })`), but
that only ever answers "what role did this already-provisioned person end up with" — never "what
does group X map to," which is the actual FR-014 ask and matters even for a group that has
provisioned nobody yet, or where several groups map to the same role. A dedicated CRUD surface on
the new table is required.

**Alternatives considered**: Extending `POST /Groups` (the IdP-facing SCIM protocol endpoint,
token-authenticated, `ScimController`) to serve as the admin read/write path too — rejected: it is
authenticated by the per-org SCIM bearer token, not the human admin session, and mixing the two
authentication models on one route would blur the guard boundary the rest of this codebase keeps
strict (session+OpenFGA for admin config, opaque token for IdP-facing ingest).

## R4 — Closing the entitlement-gate gap on `ScimAdminController` (FR-007)

**Decision**: Add `EntitlementsGuard` to `ScimAdminController`'s `@UseGuards`, add
`@RequiresEntitlement('scim')` at the controller level, and register `EntitlementsGuard` as a
provider in `scim.module.ts`.

**Rationale**: `tenant-idp-admin.controller.ts` is the exact sibling pattern for the `sso`
entitlement: `@UseGuards(SessionAuthGuard, PoliciesGuard, EntitlementsGuard)` +
`@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` +
`@RequiresEntitlement('sso')`, with `EntitlementsGuard` imported and constructor-injected via
`tenant-idp.module.ts`'s `providers` array. `ScimAdminController` already carries the
`SessionAuthGuard`/`PoliciesGuard`/`@RequirePermission` trio identically — it is missing only the
third guard and the decorator, and `scim.module.ts` is missing the provider registration
(`EntitlementsGuard` needs `Reflector` + `PrismaService`, both already available in the module's
DI graph via the global `PersistenceModule`). This is confirmed as a real, live gap: `grep -rn
"RequiresEntitlement\|EntitlementsGuard" apps/core-api/src` shows zero call sites for the `scim` key
today anywhere in the codebase, even though `EntitlementKey = 'sso' | 'scim'` and
`MESSAGES.scim` already exist in `entitlements.guard.ts` — the key was added but never wired to a
route. The token-authenticated ingest path (`ScimController`, `/scim/v2/:orgSlug/*`) is
deliberately left untouched: `EntitlementsGuard`'s own file header states it must never be mounted
on a live/ingest path, only configuration routes, so an org's already-flowing provisioning traffic
survives a plan lapse exactly as SSO sign-in does.

**Alternatives considered**: None — this is a defect fix applying an existing, already-designed
mechanism to a route that should have carried it since the mechanism was introduced. No new gating
logic is invented.

## R5 — Web UI: component and API-client shape

**Decision**: New `apps/web/src/features/settings/ScimSettings.tsx`, mounted in
`SecurityPanel.tsx` directly after `IdentityProviderSettings` (before `DomainClaims`, matching the
epic's "next to the SSO panel" framing and the existing file's own ordering comment about
provider-before-domain-claim). New `apps/web/src/api/scim.ts` client module.

**Rationale**: `IdentityProviderSettings.tsx` is the exact UX precedent this epic names: write-once
secret display, `humanizeApiError` for actionable 402 copy, a `run()` helper wrapping
busy/error/notice state. `apps/web/src/api/tenant-idp.ts` is the exact API-client precedent —
typed view interfaces, one function per operation, `fetchJson`/`fetchVoid` from `./client`. Both
are copied structurally (not verbatim — SCIM's shape is enable/disable/rotate + a mapping list, not
configure/test/activate).

**Alternatives considered**: Extending `IdentityProviderSettings.tsx` itself with a SCIM section —
rejected: SCIM and OIDC are functionally independent (an org can buy one without the other, per the
`EntitlementKey` split), and `SecurityPanel.tsx`'s established pattern is one card component per
concern (`IdentityProviderSettings`, `DomainClaims`, `SsoConfig` are already three separate
components in one panel).

## R6 — Docs placement: which `nav.ts` section

**Decision**: `section: 'Get started'`, new page files under `apps/docs/src/pages/identity/`
(`Okta.tsx`, `AzureAd.tsx`, `GoogleWorkspace.tsx`, `GenericOidc.tsx`), one shared "Connect your
identity provider" index/landing entry linking to all four, plus a `DocsIndex.tsx` card.

**Rationale**: `apps/docs/src/nav.ts`'s `DocPage.section` union has no `Identity`/`Security`
category — its seven sections are `Get started | Deploy | Integrations | Triggering integrations |
Architecture | Reference | Legal`. `Integrations` is the wrong category on the merits: every
existing page there (`Aws.tsx`, `Datadog.tsx`, `PagerDuty.tsx`, …) is a *signal source* the
investigator agent can read from or be triggered by, which SSO/SCIM identity federation is not (see
Constitution note below). `apps/docs/src/pages/Administration.tsx` is the closer precedent: it
already documents the "Security & SSO" organization-settings area under `eyebrow: 'Get started'`.
**Correction (senior design review M5, 2026-09-11): the first draft of this rationale claimed
`Administration.tsx` is "never added to `nav.ts`'s `PAGES` array" as a pre-existing inconsistency —
that is false. `Administration` IS in `PAGES` (`nav.ts`, `path: '/administration'`, `section: 'Get
started'`) and is wired into `App.tsx`'s route table (`'/administration': () =>
<AdministrationDoc />`); an omission from `PAGES` could not even survive the build, since
`prerender.mjs` fails the build if the number of prerendered routes doesn't match
`PAGES.length`. This strengthens, rather than weakens, the `Get started` placement decision below:
the nearest sibling page (`Administration`, the other organization-settings doc) is already
correctly registered there, so these four guides follow an established, correctly-wired pattern,
not a broken one.** Filing the new provider guides under `Get started` keeps them next to the
onboarding content they extend rather than inventing a new section for four pages, and follows the
page/route/`nav.ts`-entry/`DocsIndex`-card mechanics `Aws.tsx`/`Datadog.tsx` establish structurally
(eyebrow, lead paragraph, flow diagram, numbered steps, screenshot placeholders, "What you'll need"
list) even though the section differs.

**Alternatives considered**: Filing under `Integrations` anyway, for user-visible discoverability
next to other connection guides — rejected on the merits above, and because the constitution's
Integration Definition of Done gate (see below) applies specifically to `Integrations`-shaped
capabilities; filing an auth mechanism there would invite exactly the misreading this plan's
Constitution Check section heads off explicitly.

## R7 — Constitution v1.2.0 Integration Definition of Done: does it apply here?

**Decision**: No — this feature does not add or materially change an externally-facing
*integration* in the sense the DoD gate defines, and the gate's five rows are marked N/A with
reasoning rather than silently omitted.

**Rationale**: The DoD's own scope is "telemetry source, cloud account type, comms/paging provider,
auth provider, source-control provider." SCIM/OIDC identity federation for *this organization's own
members* was already the auth-provider integration the DoD would have applied to, and it shipped
under feature 043 — which built its docs (the existing SSO onboarding content), its own
architecture description, and deliberately has no signal-catalog/agent-read surface (an
identity provider is not a source of incident telemetry) and no incident-triggering path (a
successful or failed SSO/SCIM sync is not a monitored signal type in `TriggerSource`, and inventing
one is explicitly out of this feature's scope per the epic). This feature only completes
043's *unfinished corners* (an admin UI over an already-existing backend, a durable version of an
already-existing in-memory feature, and expanded docs *content* for an already-covered mechanism) —
it introduces no new provider category, no new read surface, and no new signal type, so none of the
DoD's four "new capability" rows (2, 3, 4 as new content) are triggered. Row 1 (docs-site setup
guide) is the one row this feature actively fulfills as its own story (#598), just filed as an
extension of feature 043's existing footprint rather than as a new integration's first coverage.

## R8 — RLS test precedent for the new table

**Decision**: A dedicated `apps/core-api/src/scim/scim-group-role-mapping.integration-spec.ts`,
structured like the existing tenant-isolation tests for `IntegrationConfig`/`SourceInstall`
(searched via `*.integration-spec.ts` files exercising `withTenant` cross-tenant reads): create a
mapping under tenant A's `withTenant` context, then attempt to read it under tenant B's
`withTenant` context and assert zero rows, then read it again under tenant A's context on a second,
independently-constructed `PrismaService`/tenant context (simulating "a second replica") and assert
identical content — directly exercising Story 2's AC2/AC3.

**Rationale**: This mirrors the existing pattern this codebase already uses to test RLS on a new
tenant table (FORCE ROW LEVEL SECURITY policies are meaningless without a test that actually runs
as the RLS-constrained `landfall_app` role, per the `entitlements.guard.ts` comment about the
production incident this exact class of bug caused on 2026-09-04 — a bare read outside `withTenant`
matched zero rows under `landfall_app`). "Two replicas" is simulated as two independent `withTenant`
calls (no shared process-local cache in between), which is the correct unit for what "not held in
process memory" actually needs to prove.

## Addendum — senior design review resolutions (2026-09-11)

A mandatory senior design review (constitution v1.3.0) found 5 must-fix, 8 should-fix, and 6 nit
findings against the first draft of this plan. R6 above is corrected in place (M5). The rest are
recorded here, in review-item order, each as a decision that changes `data-model.md`,
`contracts/scim-admin.md`, and/or `spec.md` as noted.

### R9 — M1/M2: `upsertGroup` must never write the durable mapping (CRITICAL fix)

**Finding**: The first draft had `upsertGroup` (the handler behind an IdP's `POST`/`PATCH
/Groups`) compute `roleKeyForGroupName(displayName)` and upsert that into the new durable table —
so a routine, unattended IdP group-sync push would silently overwrite an admin's explicit mapping
back to whatever the naming convention produces (typically the `responder` default), a real
privilege-demotion bug invisible today only because the map is process-local. It also created a
second bug (M2): once a convention-derived row existed, `resolveRoleKey`'s first-match-wins
iteration could let a group with no admin intent shadow a later group's real mapping.

**Decision**: `upsertGroup` is changed to **never touch `ScimGroupRoleMapping` at all**. It
becomes a pure SCIM-protocol echo: validate `displayName`, mint the `id`/`meta` envelope the
protocol response requires, return it — exactly as before, minus the `Map.set`. The
`roleKeyForGroupName` naming convention survives, but only as `resolveRoleKey`'s own in-request
fallback (FR-011, unchanged) — it is never persisted as a row. The durable table is written from
exactly one place: the new admin-facing `PUT .../scim/groups` route (R3), always with a human
`actorId`. This makes the privilege-demotion bug structurally impossible rather than merely
unlikely: there is no code path left by which an IdP's own traffic can write a row, so there is
nothing for a routine sync to overwrite. `createdBy`/`updatedBy` are consequently always a human
user id in practice (the columns stay nullable in the schema — defensive, not because a real
`null` row is expected — see `data-model.md`).

This also resolves M2 directly: with no convention-derived rows ever written, the only rows that
exist are ones an admin explicitly set, so first-match-wins precedence across multiple groups only
ever encounters real admin intent or the (unpersisted) naming-convention/default fallback — exactly
FR-010/FR-011's existing contract. A unit test (`scim.service.spec.ts`) makes this precedence
explicit: an admin maps `engineering → admin`; a user provisioned into `['engineering',
'somethingelse']` resolves `admin`; a **simulated IdP group-sync push** (`POST /Groups` then
`PATCH /Groups/:id`, both calling `upsertGroup`) for `engineering` is asserted to leave the stored
mapping (and therefore the next provisioning resolution) completely unchanged — the regression test
the review specifically asked for.

### R10 — S1: `resolveRoleKey`'s failure mode is fail-closed, SCIM-shaped

**Finding**: `resolveRoleKey` becomes async (durable lookup); nothing specified what happens if the
lookup throws mid-provisioning, and no SCIM exception filter exists anywhere in `apps/core-api` to
shape an unhandled error.

**Decision**: The lookup (`scimGroupRoleMapping.findMany`) is wrapped in its own `try/catch`
inside `resolveRoleKey`; a thrown DB error is re-thrown as `scimError(503, 'SCIM role mapping
lookup is temporarily unavailable; retry.')` — a proper SCIM error body (RFC 7644 §3.12 shape,
`scim.types.ts`'s existing `scimError` helper), not a generic 500. Because this lookup is folded
into the SAME `withTenant` transaction as the membership write (R11), the throw happens strictly
before any `membership.upsert`/`update` call, satisfying "fail closed before any membership write"
without needing a second guard. A real IdP's own retry logic (every SCIM connector implements
retry-on-5xx) handles the transient case; nothing is silently downgraded to the default role.

### R11 — S2: one lookup per provisioning request, folded into the existing transaction

**Finding**: The first draft's `data-model.md` prescribed one `withTenant` round trip per
candidate group name during resolution — expensive for a multi-group payload, and `resolveRoleKey`
was called OUTSIDE `provisionUser`/`patchUser`'s existing `withTenant` block anyway.

**Decision**: `resolveRoleKey` takes the transaction client (`tx: DbClient`) as a parameter instead
of opening its own `withTenant`, and is called from INSIDE `provisionUser`'s and `patchUser`'s
existing `withTenant` callback, immediately before `resolveRole`. It issues exactly one
`tx.scimGroupRoleMapping.findMany({ where: { tenantId, groupName: { in: candidateNames } } })`
covering every candidate group name from the payload, then applies the existing precedence order
in memory. This is both cheaper (one round trip regardless of group count) and simpler (no new
transaction-boundary reasoning to add on top of the one that already exists).

### R12 — S3: no new status route; reuse `GET /o/:slug/organization`, and stop making the SPA guess the base URL

**Finding**: The plan implied a bespoke `GET /o/:slug/scim` status route, duplicating
`organization.scimEnabled` (already returned by the existing `GET /o/:slug/organization`,
`organizations.controller.ts`), and left the panel to construct the SCIM base URL client-side from
`VITE_API_BASE` — not guaranteed to equal the server's own `AppConfigService.publicBaseUrl`
(`ScimService.scimBase()`'s actual source of truth), risking an admin pasting a wrong URL into
Okta.

**Decision**: No new route. `Organization` (`libs/contracts/src/dto/organizations.ts` and the
`organizations.service.ts` `toContract()` projection) gains one new field, `scimBaseUrl: string`,
computed identically to `ScimService.scimBase()` (`${config.publicBaseUrl}/scim/v2/${slug}`) and
always present (like the existing `workspaceUrl`, present whether or not SCIM is enabled) — one
server-side source of truth for both the ingest path and the admin-facing display. The web panel
reads `scimEnabled`+`scimBaseUrl` from the organization it already needs to load for the rest of
Settings, via a new `getOrganization(slug)` client function (`apps/web/src/api/onboarding.ts` —
this endpoint had no web caller at all before this feature).

### R13 — S4: the view-time upsell reads `GET /o/:slug/billing/subscription`, not the 404-swallow pattern

**Finding**: The plan cited `IdentityProviderSettings.tsx`'s "swallow the 404 into 'no provider
yet'" as the precedent for the FR-006 view-time upsell — that component doesn't actually show
paid-plan copy until a *submit* fails; it never checks entitlement on load.

**Decision**: `ScimSettings.tsx` fetches `GET /o/:slug/billing/subscription`
(`apps/web/src/api/billing.ts`'s existing `getSubscription`, session-guarded, readable by any
member, no new entitlement check needed to READ it) on mount and checks
`entitlements.featureFlags.includes('scim')` before rendering enable/rotate/disable controls at
all. An org lacking the entitlement sees the upsell copy immediately, not only after clicking
something that then 402s.

### R14 — S5: the write-once-token precedent is `ApiKeys.tsx`, not `IdentityProviderSettings.tsx`

**Finding**: The plan's cited precedent for "display once" is backwards — `IdentityProviderSettings`'s
client secret is write-ONLY (typed in, never echoed back at all); it has no "shown once" moment to
model. SCIM's token is server-GENERATED and must be shown exactly once at creation/rotation.

**Decision**: The token-reveal UI mirrors `apps/web/src/features/settings/ApiKeys.tsx`'s
"shown once at creation" modal (`revealedKey` state, a dismiss-once `Modal`, a copy button) rather
than anything in `IdentityProviderSettings.tsx`. `IdentityProviderSettings.tsx` remains the correct
precedent for general panel chrome (the `run()` busy/error/notice helper, `humanizeApiError`) and
for the base-URL/status display shape.

### R15 — S6: mount `ScimSettings` unconditionally, not inside the `TENANT_IDP_ENABLED` branch

**Finding**: `SecurityPanel.tsx` renders `IdentityProviderSettings`/`DomainClaims` only when
`federation === true` (the `TENANT_IDP_ENABLED` flag, surfaced via `getOrgAuthMethods`). `ScimModule`
and its routes are mounted unconditionally regardless of that flag — SCIM works on any deployment.
Nesting the new panel inside the federation-gated branch would hide it on any deployment that
hasn't turned on customer OIDC federation, even though SCIM has nothing to do with that flag.

**Decision**: `ScimSettings` is mounted in `SecurityPanel.tsx` OUTSIDE the `federation === true`
conditional — rendered unconditionally (subject only to its own `scim` entitlement check, R13),
alongside the always-rendered `SsoConfig` and the "Break-glass access" section.

### R16 — S7: `disable`/`rotate` (re-`enable`) stay entitlement-gated; recorded as a deliberate choice

**Finding**: Gating `disable` (and rotation, which reuses `enable`) behind `@RequiresEntitlement
('scim')` means a lapsed org's admin cannot revoke a leaked SCIM bearer token through this
controller. `tenant-idp-admin.controller.ts` has the identical shape for `sso` (its `disable`/
`rotate-secret` are gated too) — a precedent exists, but SCIM's credential is a live write-API
bearer token, arguably higher-stakes to leave un-revocable.

**Decision**: Leave `disable`/`enable`(rotate) gated, matching the sibling controller exactly — no
new gating asymmetry is introduced. Rationale recorded explicitly rather than left implicit: this
is an access-REDUCING action gated behind a plan check, which is the same shape the platform
already accepts for `sso`, and a customer facing this exact scenario has an ungated escape hatch
that bypasses the product entirely — contact support, or rotate the credential at the identity
provider's end (delete/rotate the SCIM app integration there), which immediately invalidates
whatever the leaked token could do without needing Landfall's own admin route at all. Recorded in
`contracts/scim-admin.md`'s Errors section rather than silently shipped.

### R17 — S8: no raw `:groupName` path segment — body/query addressing instead

**Finding**: `PUT/DELETE .../groups/:groupName` breaks for a real directory group name containing
`/`, `.`, or spaces (`"Ops/Platform"`, `"SRE Team"`) — Express/`path-to-regexp` route matching does
not reliably decode a percent-encoded `/` within a single path segment, so such a name would 404
or match the wrong route rather than reach the handler at all.

**Decision**: Neither mutating route carries the group name in the path. `PUT
/o/:slug/scim/groups` takes `{ groupName, roleKey }` in the request body (Zod-validated,
`SetScimGroupRoleMappingSchema`, `libs/contracts/src/dto/scim.ts`); `DELETE /o/:slug/scim/groups`
takes `groupName` as a query parameter (`?groupName=...`, standard query-string percent-encoding
has no analogous ambiguity for `/`). Both normalize (`trim().toLowerCase()`) before matching or
storing, and both 400 when the normalized name is empty (an all-whitespace or missing
`groupName`) — `contracts/scim-admin.md` is updated to this shape; the original `:groupName`
path-segment routes are dropped entirely rather than kept as an additional, riskier surface.

### R18 — N1: migration numbering, verified against `origin/dev` at implement time

**Decision**: `git ls-tree origin/dev -r --name-only | grep migrations | sort | tail` was re-run
immediately before implementation to check for a collision with epic #201 (a concurrently-running
feature also in a position to claim `0062`). The result and the migration number actually used are
recorded in `plan.md`'s Storage line and in `tasks.md`, not hardcoded here, precisely because this
check has to happen at implement time, not at plan time, to be meaningful.

**Update (2026-09-11, post-merge rebase)**: the at-implement-time check above was correct when it
ran, but epic #201's PR #2213 (`0062_maintenance_windows`) merged to `dev` before this branch's PR
#2209 did, so `0062` was no longer free by the time #2209 was rebased for merge. Re-running the
same `git ls-tree` check at rebase time found `0062_maintenance_windows` at HEAD, so this feature's
migration was renumbered to **`0063_scim_group_role_mappings`** — directory name, internal header
comment, and every doc cross-reference. This is exactly the scenario N1 exists to catch; it just
recurred one PR-merge-order later than the first check could see.
