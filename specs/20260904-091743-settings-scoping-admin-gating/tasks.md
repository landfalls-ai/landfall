# Tasks: Organization Settings for Admins, Personal Settings for Members

**Input**: `specs/20260904-091743-settings-scoping-admin-gating/` (spec, plan, research, data-model, contracts/settings-and-audit.md, quickstart)
**Tests**: included.

## Phase 1: Server access (US1, US2)

- [x] T001 Add `apps/core-api/src/organizations/org-admin.ts` exporting `requireOrgAdmin(prisma, audit, tenantId, resolvedUserId, action)` (moved from `AuditQueryService.requireAdmin`, same denied-audit behavior; callers pass a RESOLVED user id via `MeService.resolveUserId`, never the raw session `sub`) and `listOrgAdmins(prisma, tenantId)` → `[{ displayName }]` (active owner/admin memberships joined to users through `Membership.user`; email local part fallback); unit spec
- [x] T002 [P] Add `GET /o/:slug/admins` to `apps/core-api/src/organizations/organizations.controller.ts` (add the `PoliciesGuard` + `RequirePermission('member')` imports; tenant via `resolveTenantIdBySlug` per the #1166 structural spec), backed by `listOrgAdmins`
- [x] T003 [P] In `apps/core-api/src/diagnosis/agent-definition.controller.ts` change `GET` to `RequirePermission('admin')` (grep confirms only `BeaconSettings.tsx:35` reads it); update the header comment at `BeaconSettings.tsx:7-11`
- [x] T004 [P] Add `apps/core-api/src/organizations/settings-routes.structural.spec.ts`: for each settings controller file (sso, tenant-idp-admin, domain-claim, sso-policy, guest-join, governance-settings, admission-policy, workflow-config, integrations, escalation-config, org-memory-admin, scim-admin, voice-retention, agent-definition, audit) assert every route is admin-gated at class or method level, with `escalation-config GET` (kept member: no in-repo client, an external one may exist) and `slo GET` (dashboard `SloPanel`) named as the allowed member reads

## Phase 2: Audit log and export (US3)

- [x] T005 In `libs/contracts/src/dto/audit.ts` add `actorDisplayName?` and `incidentId?` to `AuditLogEntry` (it already has `id` and `metadata`) and add `AuditLogPage { items, nextCursor }`; update `apps/web/src/api/audit.ts` types (add `metadata`, the two new fields)
- [x] T006 In `apps/core-api/src/audit/audit-query.service.ts` use `requireOrgAdmin` with a resolved user id; keep `query()`'s bare-array ascending result when no `limit`/`cursor` is given; add `queryPage()` for the envelope (`outcome` filter, `limit` 1–500 default 100, `cursor` `base64(occurredAt|id)`, order `occurredAt desc, id desc`, `actorDisplayName` for human actors via one `users.findMany` per page); add `exportRows(resolvedUserId, slug, filter, format)` capped at `AUDIT_EXPORT_CAP = 10000` returning `{ rows, capped }` that queries first and records `audit.exported { format, filter, count, capped }` (allowed) or denied; unit spec with a fake prisma
- [x] T006a [P] Add a Prisma migration for `@@index([tenantId, occurredAt(sort: Desc)])` on `AuditLogEntry` (`libs/persistence/prisma/schema.prisma:1279`), applied locally with `prisma db execute --file` per the local-DB rule
- [x] T007 [P] Add `apps/core-api/src/audit/audit-csv.ts` (`toCsv(rows)`: the nine columns, RFC 4180 quoting) with spec
- [x] T008 In `apps/core-api/src/audit/audit.controller.ts` resolve the caller through `MeService.resolveUserId` (as `MeController.listOrganizations` does); keep `GET o/:slug/audit`'s array response and add the envelope only when `limit` or `cursor` is present; add `GET o/:slug/audit/export` returning the buffered `text/csv` or `application/json` body with `Content-Disposition: attachment; filename="audit-<slug>-<yyyy-mm-dd>.<ext>"` and `X-Landfall-Export-Capped: true` when capped
- [x] T009 Add `apps/core-api/test/integration/settings-access.integration-spec.ts` (quickstart "Integration"): a `responder` 403s on every settings route (denials recorded only for the audit read/export and the admins list path, which go through `requireOrgAdmin`); admin 200s; admins list for both; export CSV rows and the `audit.exported` entry (queried before recorded, so the file excludes it); paging with `cursor`; the bare `GET /o/:slug/audit` still returns the ascending array

## Phase 3: Client scoping (US1, US2)

- [x] T010 [P] Add `apps/web/src/app/useMyRole.ts` (`['my-organizations']` query, `enabled` only when `useCurrentUser().available`; `{ role: string | null, isAdmin: role === 'owner' || role === 'admin', isLoading }`; `roleLabel()` mapping `owner/admin/billing_admin/responder/viewer/null` to Owner/Admin/Billing admin/Responder/Viewer/Member) with test
- [x] T011 In `apps/web/src/app/routes.ts` add route kind `me` (`?me=1&slug&tab`, parsed before `org`) and `href.me(slug, tab?)`; add `'me'` to the `RailSection` union in `shell/AppRail.tsx:53` and to `railSectionFor` in `shell/railSection.ts`; in `App.tsx`'s `orgShellPage` switch render `YourSettingsPage` under `RequireSession` inside the `.shell` chrome
- [x] T012 Add `apps/web/src/pages/YourSettingsPage.tsx`: tabs Profile (form extracted from `ProfileSettings.tsx` as `ProfilePanel`), Connected assistants (`ConnectedAssistants`), API keys (`ApiKeys`); header shows "Your settings · <org name> · <roleLabel>"; test
- [x] T013 In `apps/web/src/shell/AppRail.tsx` render the Settings link only when `useMyRole(slug).isAdmin`, render the "Your settings" link (`href.me(slug)`) only when `useCurrentUser().available` (never for a guest or edge session), and make the foot icon navigate there; retire the `ProfileSettings` modal and delete `features/settings/UserMenu.tsx` (no importer); update `AppRail.test.tsx` (mock `useMyRole`; destination order gains "Your settings"; guest case)
- [x] T014 Add `apps/web/src/features/settings/SettingsManagedByAdmins.tsx` (explanation + admins from `GET /o/:slug/admins`, link to Your settings) with test; in `OrgDashboardPage.tsx` render it for `tab=settings` when not admin (and while the role is unknown after loading, treat as not admin); in `SecuritySettingsPage.tsx` the same gate
- [x] T015 In `apps/web/src/features/settings/SecurityPanel.tsx` remove `ConnectedAssistants` and `ApiKeys`, add the one-line pointer to Your settings; update its test if any
- [x] T016 In `OrgDashboardPage.tsx` read the settings `section` (and the audit filters) from the address on mount and write them with `history.replaceState` (never `navigate()`, which remounts the page); add the `audit` section for admins

## Phase 4: Audit log panel (US3)

- [x] T017 Add to `apps/web/src/api/audit.ts` `listAuditPage(slug, filter, cursor)` and `exportAudit(slug, filter, format)` (blob); add `apps/web/src/api/organizations.ts` (NEW) with `listAdmins(slug)` and re-export it from `api/index.ts`
- [x] T018 Add `apps/web/src/features/settings/AuditLogPanel.tsx`: filter bar (from, to, actor, outcome, incident) mirrored in the address, table newest first (time, actor display name + type, action, target, outcome), "Load more", "Export CSV" / "Export JSON" (download via a temporary anchor; a capped export shows a note); test with stubbed API
- [x] T019 Add `apps/web/test/e2e/settings-scoping.e2e.ts` (quickstart "Browser")

## Phase 5: Docs and delivery

- [x] T020 [P] Add `apps/docs/src/pages/Administration.tsx` ("Organization and personal settings": the two areas, who sees what, the Audit log and export, the cap), register in `nav.ts` ("Get started"), `App.tsx`, and a `DocsIndex` card
- [ ] T021 `pnpm nx run-many -t lint,typecheck,test -p core-api web contracts docs`; run the integration spec and the e2e; open the PR; merge on green CI under the standing authority
- [ ] T022 After deploy: quickstart "On dev after merge"; record in quickstart.md; update CLAUDE.md's Active-plan pointer

## Dependencies

Phase 1 → Phase 2 → (Phase 3 ∥ Phase 4) → Phase 5. T001 before T002/T006. 23 tasks.

## Implementation notes (2026-09-04)

- T012/T014/T018: the per-component unit tests named in the tasks were folded into `apps/web/test/e2e/settings-scoping.e2e.ts` (T019), which drives the real bundle for both roles; `useMyRole` and the rail keep their own unit tests.
- T009 found a real gap: core-api's CORS allow-list exposed no response headers, so the export's `Content-Disposition` and `X-Landfall-Export-Capped` were invisible to the SPA cross-origin. `main.ts` now lists both under `exposedHeaders`.
- The owner's `GET /o/:slug/agent-definition` answers 500 under Jest (dynamic ESM import of the diagnosis engine); the integration spec asserts "not refused" for that one route.

