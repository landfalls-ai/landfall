# Research: Organization Settings for Admins, Personal Settings for Members

**Feature**: `20260904-091743-settings-scoping-admin-gating`
**Date**: 2026-09-04

Verified against the source at the branch base (`origin/dev` 5bf06edf).

## R1. Where the line is drawn today (verified)

**Server.** Organization-level settings routes are admin-gated at the class or method level via
`@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` (`libs/auth`,
`PoliciesGuard`): `sso.controller.ts:31`, `tenant-idp-admin.controller.ts`,
`domain-claim.controller.ts`, `sso-policy.controller.ts`, `guest-join.controller.ts:14` (class),
`governance-settings.controller.ts:20` (class), `vetting/admission-policy.controller.ts`,
`workflows/workflow-config.controller.ts:12` (class), `integrations.controller.ts:42` (class),
`oncall/escalation-config.controller.ts:14` (class; its `GET` is re-opened to `member` at `:25`
because the war room's on-call panel reads it), `org-memory-admin.controller.ts`,
`scim-admin.controller.ts`, `voice-retention.controller.ts`, `triggers.controller.ts` (ingest-token
issue), `diagnosis/agent-definition.controller.ts` (`PUT` admin at `:26`, `GET` member at `:20`).
Invitations use a service-level owner/admin check (`invitations.service.ts:50`,
`ADMIN_ROLE_KEYS`), and so does the audit query (`audit-query.service.ts:110`, `requireAdmin`,
which also records a denied `audit.read` entry). The same `ADMIN_ROLE_KEYS` set is copied in
`scim.service.ts`.

**Client.** `OrgDashboardPage.tsx:95-113` defines the settings sections and renders every one for
every member (`:552-560`); `AppRail.tsx:225-231` shows the Settings entry unconditionally. No
client code reads the member's role for gating: `getMyOrganizations()` (`api/me.ts:47`) returns
`{ slug, name, role }` per organization and is used only by the organization switcher and
onboarding. Admin panels document the consequence: `BeaconSettings.tsx:8-11` "reachable by any
member, but only an admin's Save actually persists (a 403 on save surfaces as a normal error)";
`GuestJoinConfig.tsx:4` "a non-admin gets a friendly message".

**Mixed tab.** `SecurityPanel.tsx:34-41` renders `IdentityProviderSettings`, `DomainClaims`,
`SsoConfig` (organization) and then `ConnectedAssistants`, `ApiKeys` (personal: `GET /me/assistants`,
`GET /me/api-keys?orgSlug=`, `api/apiKeys.ts:21`). `SecuritySettingsPage.tsx` is a second entrance
to the same panel (`?security=1`).

**Personal settings.** `ProfileSettings.tsx` is a modal (display name, email read-only, theme
toggle) opened from the rail foot (`AppRail.tsx:238-240`) and from `UserMenu.tsx`.

**Audit.** `GET /o/:slug/audit` (`audit.controller.ts:28`) with `actorId`, `actorType`,
`incidentId`, `from`, `to`; `AuditQueryService.query` returns **all** matching rows ascending
(`findMany` with no limit, `orderBy occurredAt asc`), owner/admin only. No export, no paging, no
display-name resolution; entries are `{ actorType, actorId, action, targetType, targetId, outcome,
occurredAt }` (`api/audit.ts:8`). The only client reader is `GitHubConnection.tsx:107`. The table
is `audit_log_entries` (`schema.prisma:1263`, hash-chained, `metadata` JSON, indexed on
`tenantId` and `actorId`).

## R2. Decisions

**Role on the client.** A `useMyRole(slug)` hook over the `['my-organizations']` query (the key
`OrgSwitcher.tsx:36` uses; that query is fetched only while the switcher is open, so this adds one
request per session, cached afterwards). `GET /me/organizations` returns `role: membership.role?.key
?? null` (`organizations.service.ts:292`): the raw role key, one of the seeded `owner, admin,
billing_admin, responder, viewer` (`libs/persistence/src/seed/default-roles.ts:10-16`; there is no
`member` key, and `Membership.roleId` is nullable, `schema.prisma:455`). The hook returns `{ role:
string | null, isAdmin: role === 'owner' || role === 'admin', isLoading }`. The query and the
"Your settings" link are gated on `useCurrentUser().available` so a guest or edge session (which
`/me*` rejects, `session-auth.guard.ts:170-176`) never fires it. `billing_admin` keeps its server
rights (`billing.service.ts:363-383`) but is not an admin for the settings area: recorded, no
billing work. Rejected: a new `/me` field.

**Who the admins are.** For the non-admin explanation page, a small read `GET /o/:slug/admins`
returning `[{ displayName }]` for active owner/admin memberships, any member may read (names only,
nothing else about the members). Added to `organizations.controller.ts` (`@Controller('o/:slug')`).
Rejected: reusing the invitations list (admin-only, and it lists invitees, not admins).

**Personal area.** A page, not a modal: route kind `'me'` (`?me=1&slug=<slug>&tab=profile|assistants|api-keys`)
parsed before `org` in `app/routes.ts:70-79` (`me` is unused today), rendered by a new
`YourSettingsPage` inside `RequireSession` and the `.shell` chrome (the `orgShellPage` switch in
`App.tsx:140-178`), reusing the profile form, `ConnectedAssistants` and `ApiKeys` as they are.
The rail's foot icon and a new "Your settings" rail link both navigate there; the
`ProfileSettings` modal is retired and `UserMenu.tsx`, which nothing imports, is deleted.
`'me'` is added to the `RailSection` union in `AppRail.tsx:53` and to `railSectionFor`.

**Organization area.** `AppRail` shows the Settings link only when `isAdmin`; `OrgDashboardPage`
renders `SettingsManagedByAdmins` (explanation + admins list) instead of the sections when the
viewer is not an admin, for every `tab=settings` address and for `?security=1`. `SecurityPanel`
drops the two personal panels and shows a one-line pointer to Your settings.

**Server tightening (FR-003).** One settings-only read currently admits members and is tightened
to admin: `agent-definition GET` (its only client is `BeaconSettings.tsx:35`, verified by grep).
`escalation-config GET` stays member: no client in this repo calls it and the controller's own
comment says any member may read (`escalation-config.controller.ts:22-25`); a client outside the
repo (the Go CLI submodule, uninitialized here) may depend on it, so it is left alone rather than
tightened on an unverified assumption. `slo GET` is read by the dashboard's `SloPanel`
(`OrgDashboardPage.tsx:456`) and stays member. A structural test lists the settings controllers
and asserts each route is admin-gated, with those two member reads named as the allowed
exceptions. The audit `requireAdmin` moves into `apps/core-api/src/organizations/org-admin.ts`
(`requireOrgAdmin`) so the audit read, export and the admins list share one implementation, and
it takes a RESOLVED user id: the session `sub` is not the `User.id` for Keycloak-issued sessions
(`me.service.ts:143-146`), so the controllers resolve through `MeService.resolveUserId` first,
exactly as `MeController.listOrganizations` does (`me.controller.ts:47-52`). Invitations and SCIM
keep their copies (out of scope, noted).

**Denied reads are not recorded by the guard.** `PoliciesGuard` throws without writing audit
(`libs/auth/src/policies.guard.ts:99,143,152`) and `AuditInterceptor` skips reads and never runs
when a guard throws (`libs/observability/src/audit/audit.interceptor.ts:116-118`). Only
service-level checks record denials today (audit read, invitations, billing). The spec's FR-003 is
scoped to that: refusals through `requireOrgAdmin` are recorded; guard refusals are not. Making the
guard record denials is a platform-wide change and is not in this feature.

**Audit list and export.** The existing `GET /o/:slug/audit` keeps its bare-array, ascending
response for callers that send no paging parameter: `GitHubConnection.tsx:107-110` and five
integration specs (`audit`, `governance-settings`, `integration-config-durability`,
`signals-audit-attribution`, `selfmon-security`) assert that shape and order, and the OpenAPI
source (`specs/001-base-infrastructure/contracts/openapi.yaml:222`) describes it. When `limit` or
`cursor` is present the route answers the paged envelope `{ items, nextCursor }`, newest first,
with the added `outcome` filter and `actorDisplayName` for human actors (one `users.findMany` over
the page's actor ids; `users` is global, `incidents.service.ts:274,500` already reads it
cross-tenant; fields `displayName`, `email`). `AuditLogEntry` already carries `id` and `metadata`
(`libs/contracts/src/dto/audit.ts:8-23`); only `actorDisplayName?` and `incidentId?` are added.
`GET /o/:slug/audit/export?format=csv|json` plus the same filters returns a buffered, capped file
(`AUDIT_EXPORT_CAP = 10000`) as `text/csv` or `application/json` with a `Content-Disposition`
filename; the rows are queried first, then `audit.exported { format, filter, count, capped }` is
recorded with the admin as actor, then the body is sent, so the export never contains its own
entry and `count` is exact. Keyset paging per tenant on `occurredAt desc, id desc` has no
supporting index (`schema.prisma:1279-1280` indexes `tenantId` and `actorId` only): a migration
adding `@@index([tenantId, occurredAt(sort: Desc)])` is included (the local DB is db-push based;
dev/prod take it through the normal migration path). No CSV writer exists to reuse (verified),
so `audit-csv.ts` is written. Rejected: a background export job (the cap keeps a synchronous
export small).

**Client audit tab.** `AuditLogPanel` under Settings (`section=audit`): filters (from, to, actor,
outcome, incident) mirrored in the address, table newest first, "load more", and two export
buttons that fetch the file and hand it to the browser as a download. `settingsSection` is local
state (`OrgDashboardPage.tsx:364`) and the page remounts on every `navigate()` (URL-snapshot key,
`App.tsx:196-219`), so the section and the filters are read from the address on mount and written
with `history.replaceState`, never `navigate()`, or every keystroke would remount the panel.

**Docs.** New page `apps/docs/src/pages/Administration.tsx` ("Organization and personal settings":
who sees what, the audit log and export) registered in `nav.ts` under "Get started", `App.tsx`
route and a `DocsIndex` card, the established page pattern.

## R3. Out of scope (recorded)

Roles themselves; billing changes (standing rule); audit retention; the invitations/SCIM copies
of the admin check; guest and edge sessions (they never reach either area today and nothing here
changes that).
