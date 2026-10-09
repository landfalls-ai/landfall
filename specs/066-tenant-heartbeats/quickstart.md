# Quickstart: Heartbeat Registration + Ping Endpoint

How to build, test, and verify this feature. Read [`contracts/heartbeats.md`](./contracts/heartbeats.md) first.

## 1. Run the unit suites

```bash
pnpm nx run core-api:test -- heartbeats
```

Covers: registration input validation (interval/grace bounds, name bounds), `HeartbeatPingGuard`'s
verification-order logic against a fake Prisma client, `HeartbeatPingThrottleGuard`'s tenant-keyed
tracker, and the byte-identical-rejection assertion across the three failure modes.

## 2. Run the integration suite

```bash
pnpm dev:up
pnpm nx run persistence:db:generate && pnpm nx run persistence:db:migrate:dev
pnpm nx run core-api:test:integration -- heartbeats
```

Must demonstrate, against a real Postgres:

1. Register → appears in list with `lastSeenAt: null` (SC-001).
2. Duplicate name for the same tenant → rejected, no second row (FR-002).
3. Non-member (list/read) and non-admin/cross-tenant (write) → rejected on the appropriate CRUD
   routes (FR-004/FR-005, SC-005).
4. Valid ping → `lastSeenAt` updates, visible on next list/read (SC-002).
5. Ping with bad token / right-token-wrong-tenant / unknown heartbeat name → three byte-identical
   rejection responses (SC-003).
6. Rapid repeated pings for the same heartbeat → still exactly one row, no accumulation (FR-010).
7. RLS actually enforced: a raw cross-tenant query (bypassing the app layer) returns zero rows.
8. Rate-limit isolation (SC-004's testable proxy): tenant A's pings exceeding its throttle window
   are rejected while tenant B's pings, run concurrently, continue to succeed.

## 3. What "done" looks like

- [x] Unit suite green.
- [x] Integration suite green, covering all eight scenarios in §2.
- [x] Migration `0064_heartbeats` applies cleanly on top of the current schema (confirm `0064` is
      still the next free number at implementation time — `0063_scim_group_role_mappings` was the
      highest at re-verification).
- [x] `apps/core-api/src/triggers/*` and `apps/core-api/src/selfmon/*`'s existing
      byte-identical-rejection tests are unaffected (this feature adds a new instance of the
      pattern in a new module, not a modification to existing ones).
- [x] Explicitly OUT of scope and NOT implemented here (confirm nothing in this PR touches it): the
      silence-detection sweep and incident-opening from sibling story `specs/067-heartbeat-sweep`.
- [x] FR-013 (S10, senior design review): the `apps/docs` setup guide page exists (page component +
      route + `nav.ts` entry + `DocsIndex` card) with annotated screenshots of the registration flow.
- [x] `HeartbeatPingThrottleGuard` is declared BEFORE `HeartbeatPingGuard` in `@UseGuards(...)` on
      the ping route, and the route carries `@SkipThrottle({ default: true })` (research.md S5/S6) —
      confirm a flood of bad tokens is rejected by the throttle guard's own tenant-keyed bucket
      without also being double-counted against the global `default` throttler.
- [x] Every ping rejection (bad token / wrong tenant / unknown name) produces a best-effort audit
      record (research.md S4) — confirm via the audit log, not the HTTP response (which stays
      byte-identical across all three).
