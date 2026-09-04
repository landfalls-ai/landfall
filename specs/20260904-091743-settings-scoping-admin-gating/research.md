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

**Role on the client.** A `useMyRole(slug)` hook over the existing `['my-organizations']` query
(same key `OrgSwitcher.tsx:36` uses, so no extra request) returning `'owner' | 'admin' | 'member' |
null` and `isAdmin`. Owner and admin are both "admin" for the UI, matching `ADMIN_ROLE_KEYS`.
Rejected: a new `/me` field; the organization list already carries the role and is already cached.

**Who the admins are.** For the non-admin explanation page, a small read `GET /o/:slug/admins`
returning `[{ displayName }]` for active owner/admin memberships, any member may read (names only,
nothing else about the members). Added to `organizations.controller.ts` (`@Controller('o/:slug')`).
Rejected: reusing the invitations list (admin-only, and it lists invitees, not admins).

**Personal area.** A page, not a modal: route kind `'me'` (`?me=1&slug=<slug>&tab=profile|assistants|api-keys`)
in `app/routes.ts`, rendered by a new `YourSettingsPage` that reuses the profile form,
`ConnectedAssistants` and `ApiKeys` as they are. The rail's foot icon and a new "Your settings"
rail link both navigate there; `ProfileSettings` modal is retired (`UserMenu.tsx` navigates too).
`railSection.ts` gains `'me'`.

**Organization area.** `AppRail` shows the Settings link only when `isAdmin`; `OrgDashboardPage`
renders `SettingsManagedByAdmins` (explanation + admins list) instead of the sections when the
viewer is not an admin, for every `tab=settings` address and for `?security=1`. `SecurityPanel`
drops the two personal panels and shows a one-line pointer to Your settings.

**Server tightening (FR-003).** Two settings-only reads currently admit members and are tightened
to admin: `agent-definition GET` (its only client is `BeaconSettings.tsx`, verified by grep) and
nothing else: `escalation-config GET` is read by the war room's on-call panel and `slo GET` by the
dashboard, so both stay member. A structural test lists the settings controllers and asserts each
route is admin-gated, with the two member reads named as the allowed exceptions. The audit
`requireAdmin` moves into `apps/core-api/src/organizations/org-admin.ts` (`requireOrgAdmin`) so the
audit read, export and the admins list share one implementation; invitations and SCIM keep their
copies (out of scope, noted).

**Audit list and export.** `GET /o/:slug/audit` gains `outcome`, `limit` (default 100, max 500),
`cursor` (opaque `occurredAt|id`), descending order, and `actorDisplayName` for human actors
(one `user.findMany` over the page's actor ids; `users` is a global table, the same read
`incidents.service.ts` already does to stamp display names). `GET /o/:slug/audit/export?format=csv|json`
plus the same filters streams up to 10,000 entries (constant `AUDIT_EXPORT_CAP`) as
`text/csv` or `application/json` with a `Content-Disposition` filename, and records
`audit.exported { format, filter, count, capped }` with the admin as actor before responding.
Rejected: a background export job (the cap keeps a synchronous export small; a job is a later
addition if organizations outgrow it).

**Client audit tab.** `AuditLogPanel` under Settings (`tab=audit`): filters (from, to, actor,
outcome, incident) mirrored in the address, table newest first, "load more", and two export
buttons that fetch the file and hand it to the browser as a download.

**Docs.** New page `apps/docs/src/pages/Administration.tsx` ("Organization and personal settings":
who sees what, the audit log and export) registered in `nav.ts` under "Get started", `App.tsx`
route and a `DocsIndex` card, the established page pattern.

## R3. Out of scope (recorded)

Roles themselves; billing changes (standing rule); audit retention; the invitations/SCIM copies
of the admin check; guest and edge sessions (they never reach either area today and nothing here
changes that).
