# Quickstart: verifying settings scoping and the audit log

Worktree: `~/WorkSpace/landfall-worktrees/20260904-091743-settings-scoping-admin-gating`.

## Unit and structural

```bash
pnpm nx run-many -t test,typecheck,lint -p core-api web contracts docs
```

New: `settings-routes.structural.spec.ts` (every settings controller admin-gated, two named
member reads), `audit-query.service.spec.ts` (paging, filters, display names, export cap and its
recorded entry), `org-admins.spec.ts`, web tests for `useMyRole`, `SettingsManagedByAdmins`,
`YourSettingsPage`, `AuditLogPanel` (filters ↔ address, export buttons).

## Integration (Testcontainers)

`settings-access.integration-spec.ts`: as a member, every organization settings route (SSO,
identity-provider, domains, guest-join, governance-settings, admission policy, workflow-config,
agent-definition, integrations, ingest token, audit, audit export) answers 403 and the audit log
records the denials; as an admin each answers 200; `GET /o/:slug/admins` lists the admin for both;
the export streams CSV with the filtered rows and appends `audit.exported`.

## Browser (stubbed bundle)

`settings-scoping.e2e.ts`: member session → no Settings rail entry, Your settings has three tabs,
the settings address shows the managed-by-admins page with the admins' names; admin session →
Settings has eight tabs, Security & SSO carries no assistants/API keys, the Audit log tab filters,
lists and offers export.

## On dev after merge

1. As the operator (owner): Settings shows the Audit log tab; filter to the last 7 days, export
   CSV, open it, confirm the `audit.exported` entry appears at the top of the list.
2. Your settings shows Profile, Connected assistants, API keys; the assistants and keys created
   earlier are all there.
3. Invite a test member (or use the demo member if one exists), sign in as them: no Settings
   entry; the settings address shows the explanation page naming the operator.
4. Read the new docs page on `docs.landfalls.ai`.

## Verified (2026-09-04, dev after PRs #2169 and #2171)

- Owner session on `app.landfalls.ai`: the rail shows Settings and Your settings; Settings has the
  eight tabs; Security & SSO carries no personal credentials and points at Your settings; Your
  settings shows "jhonny · Landfall · Owner" with Profile, Connected assistants and API keys.
- Audit log tab: 100 entries newest first with actor names, filters in the address, Export CSV
  answers `attachment; filename="audit-landfall-2026-09-04.csv"` (112 denied rows), and the export
  is the newest entry on the next read. `Content-Disposition` and `X-Landfall-Export-Capped` are
  CORS-exposed (checked with an `Origin` header).
- Found and fixed on dev (PR #2171): the first deploy answered 500 for pages of 98+ rows and for
  every export, because an entry the global interceptor records with `actorId: "anonymous"` under
  `actorType: human` reached the users table's uuid column through the display-name lookup. Only
  UUID-shaped ids are looked up now (`audit-query.service.spec.ts`).
- Not verified live: the member view (managed-by-admins page, no Settings rail entry). There is no
  non-admin account on the operator's organization; it is covered by `settings-scoping.e2e.ts`
  and `settings-access.integration-spec.ts` against the real stack.
- Known, pre-existing: the bare `GET /o/:slug/audit` (no `limit`) still answers the whole log as one
  array (22,497 rows on dev); callers should move to the paged envelope.

