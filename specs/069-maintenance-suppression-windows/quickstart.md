# Quickstart: Maintenance / Suppression Windows Per Organization

## Verify locally

1. `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate` (per README.md).
2. Apply the new migration: `pnpm nx run persistence:db:migrate` (or the repo's standard migrate task) — adds `maintenance_windows` and `suppressed_triggers`.
3. `pnpm nx serve core-api`.
4. As an org admin (session cookie from the existing login flow):
   - `POST /o/:slug/maintenance-windows` with a `once` window covering "now" for a few minutes, scoped to `{ "source": "cloudwatch" }`.
   - Send a CloudWatch-shaped automated trigger through the existing ingest-token path and confirm **no** incident is created (`GET /o/:slug/incidents` unchanged in count).
   - `GET /o/:slug/maintenance-windows/suppressed` and confirm the trigger appears.
   - `GET /o/:slug/maintenance-windows/active` (as any member) and confirm the window is listed.
5. Send a `manual` trigger (`POST /o/:slug/triggers/manual` or the web "declare incident" action) matching the same scope and confirm an incident **is** created (FR-008/SC-005 — humans are never suppressed).
6. Let the window's `endsAt` pass (or delete it) and confirm the same CloudWatch trigger now opens an incident normally, and `GET /o/:slug/maintenance-windows/active` returns `windows: []`.

## Automated verification

- **Unit** (`apps/core-api/src/triggers/maintenance-windows.spec.ts`): table-driven tests for `isWindowActive`/`matchesScope` — one-off vs weekly recurrence, midnight-crossing, AND-scope matching (both fields, source-only, service-only), timezone default (UTC when unset).
- **Integration** (`apps/core-api/test/integration/maintenance-windows.integration-spec.ts`, Testcontainers per repo convention):
  - Admin-only CRUD (403 for a non-admin member).
  - Cross-tenant isolation (org A cannot see/edit/delete org B's windows; `GET .../active` for org A never reflects org B's windows).
  - Each automated ingest path (ingest-token, PagerDuty, Opsgenie) is suppressed when scope+time match, and opens an incident normally when either doesn't match.
  - `ingestManual`/`ingestEdgeInvestigation` are never suppressed, even with a fully matching scope+time (FR-008/SC-005 — the highest-value regression test in this feature).
  - A suppressed trigger produces exactly one `SuppressedTrigger` row, recoverable by an admin.
  - Overlapping windows: a trigger matching two windows produces one `SuppressedTrigger` row naming both.
  - Zero-windows-configured baseline: with no windows in the organization, every existing trigger integration spec (feature 002/206/207/040) continues to pass unmodified — this is the feature's own regression guard, not a new assertion to write.

## Rollback

Deleting a window (or the whole feature, if disabled) leaves every existing trigger path exactly
as it behaved before this feature: `MaintenanceWindowsService.checkSuppression()` with zero rows
for a tenant always returns `{ suppressed: false }`, so no feature flag is required for a safe
default-off posture — an organization that never creates a window is functionally unaffected.
