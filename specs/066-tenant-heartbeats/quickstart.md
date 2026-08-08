# Quickstart: Heartbeat Registration + Ping Endpoint

How to build, test, and verify feature 066. Read
[`contracts/heartbeats.md`](./contracts/heartbeats.md) first.

## 1. Run the unit suites

```bash
pnpm nx run core-api:test -- heartbeats
```

Covers: registration input validation (interval/grace bounds, name bounds), the ping guard's
verification-order logic against a fake Prisma client, and the byte-identical-rejection assertion
across the three failure modes.

## 2. Run the integration suite

```bash
pnpm dev:up
pnpm nx run core-api:test:integration -- heartbeats
```

Must demonstrate, against a real Postgres:

1. Register → appears in list with `lastSeenAt: null` (SC-001).
2. Duplicate name for the same tenant → rejected, no second row (FR-002).
3. Non-admin / cross-tenant admin → rejected on all CRUD routes (FR-004/FR-005, SC-005).
4. Valid ping → `lastSeenAt` updates, visible on next list/read (SC-002).
5. Ping with bad token / wrong-tenant token / unknown heartbeat name → three byte-identical
   rejection responses (SC-003).
6. Rapid repeated pings for the same heartbeat → still exactly one row, no accumulation
   (FR-010, Edge Cases).
7. RLS actually enforced: a raw cross-tenant query (bypassing the app layer, mirroring the
   adversarial pattern used in migration 0012/0027's own tests) returns zero rows.
8. Rate-limit isolation (SC-004's testable proxy): tenant A's pings exceeding its throttle window
   are rejected while tenant B's pings, run concurrently in the same test, continue to succeed —
   this verifies per-tenant keying rather than attempting a full load/throughput measurement.

## 3. What "done" looks like

- [ ] Unit suite green.
- [ ] Integration suite green, covering all seven scenarios in §2.
- [ ] Migration `0030_heartbeats` (or the next free number at implementation time) applies
      cleanly on top of the current schema.
- [ ] Feature 040/054's existing byte-identical-rejection tests are unaffected (this feature adds
      a new instance of the pattern, not a change to the existing ones).
- [ ] Explicitly OUT of scope and NOT implemented here (confirm nothing in this PR touches it):
      the silence-detection sweep and incident-opening from sibling story #226.
