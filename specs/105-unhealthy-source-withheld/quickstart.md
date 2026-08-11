# Quickstart: Withhold a Known-Failing Telemetry Source From the Investigator

## Verify locally

1. `pnpm nx test core-api` — runs the new `tenant-credential-resolver.spec.ts` (new file),
   the extended `tenant-plugin-registry.spec.ts`, and the extended `live-data.spec.ts`. Confirm
   the existing pinned literal-string assertions in `live-data.spec.ts` (lines 224, 353, 400,
   470, 479, 483 as of this writing) are byte-identical and still pass.
2. `pnpm nx run core-api:test:integration` (or the Testcontainers target covering `signals`) —
   runs the extended `signals-multi-connection.integration-spec.ts`, proving the exclusion holds
   against real Postgres/RLS, not just an in-memory store.
3. Manual smoke test against a local dev stack:
   - Configure two AWS connections for one organization (or reuse the mock adapter to simulate
     two connections cheaply).
   - Use the admin health-check endpoint (or, once #326 lands, `configure`'s own verification)
     to record a `failed` outcome on one connection.
   - Ask the diagnosis agent's discover port (or hit the equivalent internal call directly) for
     `cloudwatch` (or whichever source) — confirm only the healthy connection's capability is
     offered.
   - Explicitly address the failing connection by id in a read request — confirm the refusal
     names the credential failure, not the generic "not configured" text.
   - Confirm the integrations admin page still shows BOTH connections, including the failing
     one, unchanged.

## Where the code lives

- `apps/core-api/src/signals/tenant-credential-resolver.ts` — `build()` gains the health check;
  `RefusedSource.status` gains `'unhealthy'`; `configuredSources()` gains the same check.
- `apps/core-api/src/signals/tenant-credential-resolver.spec.ts` — new unit test file.
- `apps/core-api/src/signals/tenant-plugin-registry.spec.ts` — extended with a `healthFailed`
  fixture variant and cases proving `listFor()`/`invoke()` inherit the fix unmodified.
- `apps/core-api/src/diagnosis/live-data.ts` — `offers()` replaced by a resolution-aware lookup;
  the `unhealthy` branch surfaces a distinguishable message, every other branch unchanged.
- `apps/core-api/src/diagnosis/live-data.spec.ts` — new case for the unhealthy branch.
- `apps/core-api/test/integration/signals-multi-connection.integration-spec.ts` — new case.

## What did NOT change

- No Prisma schema, no migration (`lastHealthStatus` already exists).
- No new npm dependency.
- `resolveConnection`/`describeResolution` in `libs/integrations/src/connection-resolver.ts` —
  untouched (research.md R1).
- `configuredConnections()` (the admin-facing listing source) — untouched; a failing connection
  stays fully visible there (FR-007).
- No new cache, no new TTL — reuses the existing 60-second `CREDENTIAL_CACHE_TTL_MS` bound.
- Every existing refusal message for `not-configured`/`ambiguous`/`invalid-config`/
  `unknown-connection` — byte-identical (FR-006/SC-003, a hard regression gate).
