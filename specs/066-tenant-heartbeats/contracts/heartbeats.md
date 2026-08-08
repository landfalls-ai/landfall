# Contract: Heartbeat Registration + Ping Endpoint

## Admin-gated CRUD

Base path `/o/:slug/heartbeats`, guarded by `SessionAuthGuard, PoliciesGuard` +
`@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` — identical chain to
`apps/core-api/src/integrations/integrations.controller.ts`.

- **`POST /o/:slug/heartbeats`** — body `{ name, expectedIntervalSeconds, graceSeconds }`.
  - Validates `expectedIntervalSeconds > 0`, `graceSeconds >= 0` (FR-012), and `name` non-empty +
    bounded length.
  - Duplicate `(tenant, name)` → 409-equivalent conflict, no row created/overwritten (FR-002).
  - Success → the created heartbeat, `lastSeenAt: null`.
- **`GET /o/:slug/heartbeats`** — lists all heartbeats for the tenant (name, interval, grace,
  `lastSeenAt`).
- **`GET /o/:slug/heartbeats/:name`** — single heartbeat; 404-equivalent if it doesn't exist for
  this tenant.
- **`PATCH /o/:slug/heartbeats/:name`** — update `expectedIntervalSeconds`/`graceSeconds` (name
  itself is immutable — renaming is delete+recreate, keeping the ping-endpoint contract stable).
- **`DELETE /o/:slug/heartbeats/:name`** — removes the heartbeat; a subsequent ping to that name
  is rejected exactly like a ping to a name that never existed (spec Edge Cases).

All five routes: a cross-tenant admin (real admin of a *different* org) gets the same
not-found-shaped rejection as a genuinely nonexistent heartbeat (FR-005) — this is the existing
`PoliciesGuard`/RLS combination's standard behavior, not new logic to write.

## Ping endpoint (no session, ingest-token authenticated)

**`POST /o/:slug/heartbeats/:name/ping`**

- **No** `SessionAuthGuard`/`PoliciesGuard` — a new, dedicated guard (research.md R2) verifying
  the presented `Authorization: Bearer <token>` hashes to the tenant named by `:slug`'s
  `Organization.triggerIngestTokenHash`.
- **Verification order** (cost-ascending, mirrors research.md R3 / feature 040's / feature 054's
  established convention):
  1. Token present and well-formed → else reject.
  2. `:slug` resolves to a real organization AND the token hash matches that organization's
     `triggerIngestTokenHash` → else reject (byte-identical response to step 1's rejection).
  3. `:name` matches an existing heartbeat for that tenant → else reject (byte-identical response
     to steps 1–2's rejection — FR-008/FR-009, the no-oracle requirement).
  4. Update `heartbeats.last_seen_at = now()`, `updated_at = now()` for that row — a single
     `UPDATE ... WHERE tenant_id = $1 AND name = $2`, no read-then-write race (FR-010, idempotent
     under concurrent pings — spec Edge Cases).
- **Rate limiting**: `ThrottlerGuard`, keyed by the resolved tenant (not raw IP, so one tenant's
  flood cannot degrade another's budget) — applied BEFORE step 2's database lookup where
  possible, so an unauthenticated flood is capped before it reaches Postgres (FR-011/SC-004).
- **Success response**: minimal (e.g. `204` or a tiny `{ok:true}`) — no heartbeat metadata
  leaked back (an ingest token holder doesn't need to see interval/grace settings).
- **Failure response**: identical shape/status across all three rejection cases in the
  verification order above — this is the load-bearing security property (SC-003), and MUST be
  asserted by a test that diffs the three failure-mode responses byte-for-byte.

## Shared invariant

A test asserting: (1) register → list shows it with `lastSeenAt: null`; (2) ping → list now
shows an updated `lastSeenAt`; (3) ping again immediately → still exactly one row, `lastSeenAt`
advances, no duplicate/second row anywhere; (4) the three failure modes (bad token, wrong
tenant's token, unknown heartbeat name) produce byte-identical responses; (5) a non-admin or
cross-tenant admin gets the same rejection shape as integrations.controller's existing admin
routes.
