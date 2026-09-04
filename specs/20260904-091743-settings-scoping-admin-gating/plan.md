# Implementation Plan: Organization Settings for Admins, Personal Settings for Members

**Branch**: `20260904-091743-settings-scoping-admin-gating` | **Date**: 2026-09-04 | **Spec**: [spec.md](spec.md)

## Summary

The server already refuses non-admin writes on organization settings; the web app does not know
it. This feature reads the member's role (already returned by the organization list), shows the
organization Settings only to owners and admins with a clear explanation page for everyone else,
moves the member's personal credentials out of the organization Security tab into a new Your
settings page, tightens the one settings-only read that still admitted members, and adds an Audit
log tab with filters, paging and a recorded CSV/JSON export. Research is in
[research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 5.6 / Node 22; NestJS core-api; React + Vite web and docs
**Primary Dependencies**: `@landfall/auth` guards, Prisma, `@tanstack/react-query`
**Storage**: existing `audit_log_entries`, `memberships`, `users`; one additive index migration on `audit_log_entries` (`tenant_id, occurred_at desc`) for paging
**Testing**: Jest unit + structural, Testcontainers integration, Playwright stubbed e2e
**Constraints**: no role model change; no billing work; audit chain untouched (reads and one new recorded action only)
**Scale/Scope**: about 22 files across core-api (organizations, audit, diagnosis), web (rail, routes, dashboard, settings, a new page, a new panel), docs

## Constitution Check

- **I. Buy over build**: PASS. No new dependency; CSV is written by hand (nine fixed columns).
- **II. Security and tenant isolation**: PASS. Every new read is tenant-scoped through `withTenant`; the admins list exposes display names only; audit reads stay owner/admin with denials recorded; client gating is a courtesy on top of server enforcement, never a substitute (FR-003 tightens the server first).
- **III. Scale**: PASS. Paged audit list; capped synchronous export.
- **IV. Event-sourced truth**: PASS. Audit log unchanged as the record; export is itself recorded.
- **V. Agents suggest, humans apply**: not touched.
- **VI. Monorepo and NestJS**: PASS. Guards and existing modules.
- **VII. Test-backed**: PASS. Structural test over the settings controllers, integration probe as member and admin, e2e for both roles.

**Post-design re-check**: unchanged.

## Project Structure

```text
apps/core-api/src/
├── organizations/org-admin.ts (+ spec)             # NEW: requireOrgAdmin (moved from audit-query), used by audit + admins list
├── organizations/organizations.controller.ts/.service.ts   # MODIFIED: GET /o/:slug/admins
├── audit/audit-query.service.ts (+ spec)          # MODIFIED: paged envelope only when limit/cursor is sent (array otherwise), outcome filter, display names, export; resolved user id
libs/persistence/prisma/migrations/<next>_audit_log_tenant_occurred_at_idx   # NEW: @@index([tenantId, occurredAt(sort: Desc)])
├── audit/audit.controller.ts                      # MODIFIED: list params + GET audit/export (csv/json, cap, recorded)
├── audit/audit-csv.ts (+ spec)                    # NEW: CSV writer (escaping)
├── diagnosis/agent-definition.controller.ts       # MODIFIED: GET → admin
└── organizations/settings-routes.structural.spec.ts   # NEW: settings controllers are admin-gated
apps/core-api/test/integration/settings-access.integration-spec.ts   # NEW
libs/contracts/src/dto/audit.ts (or where AuditLogEntry lives)   # MODIFIED: actorDisplayName, incidentId, list envelope
apps/web/src/
├── app/routes.ts, shell/railSection.ts            # MODIFIED: route kind 'me'; section 'me'; settings `section` param
├── app/useMyRole.ts (+ test)                      # NEW
├── shell/AppRail.tsx                              # MODIFIED: Settings only for admins; "Your settings" link; foot icon navigates
├── pages/YourSettingsPage.tsx (+ test)            # NEW: Profile / Connected assistants / API keys, role shown
├── features/settings/ProfileSettings.tsx          # MODIFIED: form extracted as ProfilePanel; modal retired
├── features/settings/UserMenu.tsx                  # DELETED (no importer)
├── features/settings/SecurityPanel.tsx            # MODIFIED: personal panels removed; pointer to Your settings
├── features/settings/SettingsManagedByAdmins.tsx (+ test)   # NEW
├── features/settings/AuditLogPanel.tsx (+ test)   # NEW: filters in address, table, load more, export
├── api/audit.ts (MODIFIED), api/organizations.ts (NEW, re-exported from api/index.ts)   # paged list, export fetch, admins list
├── pages/OrgDashboardPage.tsx, SecuritySettingsPage.tsx   # MODIFIED: gate + Audit log section + `section` in address
└── App.tsx                                        # MODIFIED: 'me' route
apps/web/test/e2e/settings-scoping.e2e.ts          # NEW
apps/docs/src/pages/Administration.tsx, nav.ts, App.tsx, DocsIndex.tsx   # NEW page + registration
```

**Structure Decision**: existing layout; the personal area is a page in `apps/web/src/pages` like
the other route kinds; the admin check lives with organizations since it is about membership, not
audit.

**Post-review note (2026-09-04)**: the senior design review's four must-fix findings are folded
in: guard refusals are not recorded (FR-003 scoped to service-level checks); the real role keys
(`owner, admin, billing_admin, responder, viewer`, or none); the audit route keeps its array
response unless paging is requested, so the six existing consumers are untouched; the
`escalation-config GET` rationale corrected (kept member because unverifiable, not because a panel
reads it). Also folded: resolved user ids for the admin check, guest/edge gating of the role read,
the paging index, export ordering, `UserMenu` deletion, `RailSection` and `App.tsx` route wiring,
`replaceState` for the settings address.

## Phase ordering

1. Server: admin helper, admins list, agent-definition tightening, structural spec.
2. Server: audit list paging/filters/display names, export + recording; integration spec.
3. Client: role hook, rail, routes, managed-by-admins page, Your settings page, Security tab.
4. Client: Audit log panel; e2e.
5. Docs; PR; dev verification.
