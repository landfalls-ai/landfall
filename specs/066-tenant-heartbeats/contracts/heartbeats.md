# Contract: Heartbeat Registration + Ping Endpoint

**Re-verified 2026-09-11** against `origin/dev` tip (`291fb8b5`).

## Admin/member-gated CRUD

Base path `/o/:slug/heartbeats`, guarded by `SessionAuthGuard, PoliciesGuard` at the class level,
with **per-method** `@RequirePermission` (matching the current `maintenance-windows.controller.ts`
convention, the most recently-shipped sibling — see research.md R4):

- **`POST /o/:slug/heartbeats`** — `@RequirePermission('admin', ...)`. Body
  `{ name, expectedIntervalSeconds, graceSeconds }`.
  - Validates `expectedIntervalSeconds > 0`, `graceSeconds >= 0` (FR-012), and `name` non-empty +
    bounded length.
  - Duplicate `(tenant, name)` → 409-equivalent conflict, no row created/overwritten (FR-002).
  - Success → the created heartbeat, `lastSeenAt: null`.
- **`GET /o/:slug/heartbeats`** — `@RequirePermission('member', ...)`. Lists all heartbeats for the
  tenant (name, interval, grace, `lastSeenAt`).
- **`GET /o/:slug/heartbeats/:name`** — `@RequirePermission('member', ...)`. Single heartbeat;
  404-equivalent if it doesn't exist for this tenant.
- **`PATCH /o/:slug/heartbeats/:name`** — `@RequirePermission('admin', ...)`. Updates
  `expectedIntervalSeconds`/`graceSeconds` (name itself is immutable — renaming is delete+recreate).
- **`DELETE /o/:slug/heartbeats/:name`** — `@RequirePermission('admin', ...)`. Removes the
  heartbeat; a subsequent ping to that name is rejected exactly like a ping to a name that never
  existed.

All five routes: a cross-tenant caller (real member/admin of a *different* org) gets the same
not-found-shaped rejection as a genuinely nonexistent heartbeat (FR-005) — the existing
`PoliciesGuard`/RLS combination's standard behavior.

## Ping endpoint (no session, ingest-token authenticated)

**`POST /o/:slug/heartbeats/:name/ping`**

- `@UseGuards(HeartbeatPingThrottleGuard, HeartbeatPingGuard)` — **the throttle guard runs FIRST**
  (research.md S5): a real design decision, not an arbitrary order. `HeartbeatPingThrottleGuard`'s
  `getTracker()` reads `request.params.slug` directly (never `request.triggerOrg`, which does not
  exist yet at this point in the chain), so the cheap rate check has no dependency on
  `HeartbeatPingGuard` having already run — FR-011's "cheapest rejection checks first" holds
  regardless of guard declaration order elsewhere ever changing.
- **No** `SessionAuthGuard`/`PoliciesGuard` — `HeartbeatPingGuard` (runs second, after the throttle
  check) that:
  1. Extracts the `Authorization: Bearer <token>` header; missing/malformed → reject + audit
     (research.md S4).
  2. SHA-256-hashes the token and calls `resolveOrgByIngestTokenHash(prisma, hash)` — the exact
     function `POST /triggers`'s `TriggerWebhookGuard.verifyIngestToken` already uses (research.md
     R2), **not** a new SQL lookup.
  3. Checks the resolved org's `slug` equals the route's `:slug` param — a mismatch (right token,
     wrong tenant named in the URL) is rejected with the SAME response as step 1/2's failure
     (FR-008: no oracle distinguishing "no such org for this token" from "wrong tenant in the URL").
  4. Checks `:name` matches an existing heartbeat for the resolved tenant — failure rejected with
     the SAME response as steps 1–3 (FR-009: no oracle for heartbeat-name enumeration).
  5. On success, calls `heartbeats.service.ts`'s `recordPing(tenantId, name)` — a single
     `UPDATE ... WHERE tenant_id = $1 AND name = $2 RETURNING id`, no read-then-write race (FR-010),
     then (sibling story #226, once merged) calls `TriggersService.ingestHeartbeatSilence(...,
     'recovery')` unconditionally as the last step.
  Every rejection (steps 1, 2, 3, 4) calls a best-effort `AuditService.record()` — `actorType:
  'system'`, `action: 'heartbeat.ping.rejected'`, `outcome: 'denied'`, the REAL reason in
  `metadata` — mirroring `TriggerWebhookGuard.auditIngestRejection` (research.md S4). The audit
  record is operator-facing only; it never affects the uniform HTTP response.
- **Rate limiting**: `HeartbeatPingThrottleGuard extends ThrottlerGuard` (research.md R5/S5/S6),
  supplying its OWN self-contained `throttlers: [{ name: 'heartbeat-ping', ... }]` option to
  `super()` (never reading the shared, `@Global()` `THROTTLER_OPTIONS`, which lists only `default`
  — mirrors `McpThrottlerGuard` exactly). `getTracker()` returns
  `` `heartbeat-ping:${request.params?.slug ?? 'unknown'}` `` — independent of any other guard's
  side effects (research.md S5). The route additionally carries `@SkipThrottle({ default: true })`
  (research.md S6) so the global `APP_GUARD`'s `default` throttler does not ALSO enforce its
  300-req/60s IP bucket on top of this guard's own tenant-keyed one — the exact double-enforcement
  `mcp-throttle-double-enforcement.spec.ts` regression-tests for the MCP gateway's own guard.
- **Success response**: minimal (`204` or `{ ok: true }`) — no heartbeat metadata leaked back.
- **Failure response**: identical shape/status across all rejection cases in the verification order
  above (SC-003) — asserted by a test that diffs the failure-mode responses byte-for-byte. This is
  new work this feature builds (research.md S4 correction), not inherited from
  `TriggerWebhookGuard`, whose own two failure modes are deliberately distinguishable messages.

## Shared invariant

A test asserting: (1) register → list shows it with `lastSeenAt: null`; (2) ping → list now shows
an updated `lastSeenAt`; (3) ping again immediately → still exactly one row, `lastSeenAt` advances,
no duplicate/second row; (4) the three failure modes (bad token, right-token-wrong-tenant, unknown
heartbeat name) produce byte-identical responses; (5) a non-member/non-admin/cross-tenant caller
gets the same rejection shape as `maintenance-windows.controller.ts`'s existing member/admin-gated
routes.
