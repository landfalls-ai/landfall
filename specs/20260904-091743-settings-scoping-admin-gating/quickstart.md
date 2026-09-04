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
