# Tasks: Organization Settings for Admins, Personal Settings for Members

**Input**: `specs/20260904-091743-settings-scoping-admin-gating/` (spec, plan, research, data-model, contracts/settings-and-audit.md, quickstart)
**Tests**: included.

## Phase 1: Server access (US1, US2)

- [ ] T001 Add `apps/core-api/src/organizations/org-admin.ts` exporting `requireOrgAdmin(prisma, audit, tenantId, userId, action)` (moved from `AuditQueryService.requireAdmin`, same denied-audit behavior) and `listOrgAdmins(prisma, tenantId)` → `[{ displayName }]` (active owner/admin memberships joined to users; email local part fallback); unit spec
- [ ] T002 [P] Add `GET /o/:slug/admins` to `apps/core-api/src/organizations/organizations.controller.ts` (`SessionAuthGuard` + `PoliciesGuard`, `RequirePermission('member')`), backed by `listOrgAdmins`
- [ ] T003 [P] In `apps/core-api/src/diagnosis/agent-definition.controller.ts` change `GET` to `RequirePermission('admin')` (grep confirms only `BeaconSettings.tsx` reads it); update its spec if any
- [ ] T004 [P] Add `apps/core-api/src/organizations/settings-routes.structural.spec.ts`: for each settings controller file (sso, tenant-idp-admin, domain-claim, sso-policy, guest-join, governance-settings, admission-policy, workflow-config, integrations, escalation-config, org-memory-admin, scim-admin, voice-retention, agent-definition, audit) assert every route is admin-gated at class or method level, with `escalation-config GET` and `slo GET` named as the allowed member reads

## Phase 2: Audit log and export (US3)

- [ ] T005 In `libs/contracts` extend `AuditLogEntry` with `id`, `actorDisplayName?`, `incidentId?` and add `AuditLogPage { items, nextCursor }`; update `apps/web/src/api/audit.ts` types
- [ ] T006 In `apps/core-api/src/audit/audit-query.service.ts` use `requireOrgAdmin`; add `outcome`, `limit` (1–500, default 100), `cursor` (`base64(occurredAt|id)`), order `occurredAt desc, id desc`, `actorDisplayName` resolution for human actors (one `users.findMany` per page); add `exportRows(callerUserId, slug, filter, format)` capped at `AUDIT_EXPORT_CAP = 10000` returning `{ rows, capped }` and recording `audit.exported { format, filter, count, capped }` (allowed) or denied; unit spec with a fake prisma
- [ ] T007 [P] Add `apps/core-api/src/audit/audit-csv.ts` (`toCsv(rows)`: the nine columns, RFC 4180 quoting) with spec
- [ ] T008 In `apps/core-api/src/audit/audit.controller.ts` extend `GET o/:slug/audit` with the new params and envelope; add `GET o/:slug/audit/export` streaming `text/csv` or `application/json` with `Content-Disposition: attachment; filename="audit-<slug>-<yyyy-mm-dd>.<ext>"` and an `X-Landfall-Export-Capped: true` header when capped
- [ ] T009 Add `apps/core-api/test/integration/settings-access.integration-spec.ts` (quickstart "Integration"): member 403s on every settings route with denials recorded; admin 200s; admins list for both; export CSV rows and the `audit.exported` entry; paging with `cursor`

## Phase 3: Client scoping (US1, US2)

- [ ] T010 [P] Add `apps/web/src/app/useMyRole.ts` (`['my-organizations']` query; `{ role, isAdmin, isLoading }`) with test
- [ ] T011 In `apps/web/src/app/routes.ts` add route kind `me` (`?me=1&slug&tab`) and `href.me(slug, tab?)`; in `shell/railSection.ts` add `'me'`; in `App.tsx` render `YourSettingsPage` under `RequireSession`
- [ ] T012 Add `apps/web/src/pages/YourSettingsPage.tsx`: tabs Profile (form extracted from `ProfileSettings.tsx` as `ProfilePanel`), Connected assistants (`ConnectedAssistants`), API keys (`ApiKeys`); header shows "Your settings · <org name> · <role>"; test
- [ ] T013 In `apps/web/src/shell/AppRail.tsx` render the Settings link only when `useMyRole(slug).isAdmin`, add a "Your settings" link (`href.me(slug)`), and make the foot icon navigate there; retire the `ProfileSettings` modal (`UserMenu.tsx` navigates); update `AppRail.test.tsx`
- [ ] T014 Add `apps/web/src/features/settings/SettingsManagedByAdmins.tsx` (explanation + admins from `GET /o/:slug/admins`, link to Your settings) with test; in `OrgDashboardPage.tsx` render it for `tab=settings` when not admin (and while the role is unknown after loading, treat as not admin); in `SecuritySettingsPage.tsx` the same gate
- [ ] T015 In `apps/web/src/features/settings/SecurityPanel.tsx` remove `ConnectedAssistants` and `ApiKeys`, add the one-line pointer to Your settings; update its test if any
- [ ] T016 In `OrgDashboardPage.tsx` read/write the settings `section` from the address (`&section=`), add the `audit` section for admins

## Phase 4: Audit log panel (US3)

- [ ] T017 Add `apps/web/src/api/audit.ts` functions `listAuditPage(slug, filter, cursor)` and `exportAudit(slug, filter, format)` (blob) and `apps/web/src/api/organizations.ts` `listAdmins(slug)`
- [ ] T018 Add `apps/web/src/features/settings/AuditLogPanel.tsx`: filter bar (from, to, actor, outcome, incident) mirrored in the address, table newest first (time, actor display name + type, action, target, outcome), "Load more", "Export CSV" / "Export JSON" (download via a temporary anchor; a capped export shows a note); test with stubbed API
- [ ] T019 Add `apps/web/test/e2e/settings-scoping.e2e.ts` (quickstart "Browser")

## Phase 5: Docs and delivery

- [ ] T020 [P] Add `apps/docs/src/pages/Administration.tsx` ("Organization and personal settings": the two areas, who sees what, the Audit log and export, the cap), register in `nav.ts` ("Get started"), `App.tsx`, and a `DocsIndex` card
- [ ] T021 `pnpm nx run-many -t lint,typecheck,test -p core-api web contracts docs`; run the integration spec and the e2e; open the PR; merge on green CI under the standing authority
- [ ] T022 After deploy: quickstart "On dev after merge"; record in quickstart.md; update CLAUDE.md's Active-plan pointer

## Dependencies

Phase 1 → Phase 2 → (Phase 3 ∥ Phase 4) → Phase 5. T001 before T002/T006. 22 tasks.
