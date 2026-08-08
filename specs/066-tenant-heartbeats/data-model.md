# Phase 1 Data Model: Heartbeat Registration + Ping Endpoint

## New table: `heartbeats`

Tenant-scoped, RLS-protected (`FORCE ROW LEVEL SECURITY`), identical isolation shape to `voice_recordings` (migration `0027`) and `integration_configs` (migration `0017`).

| Column | Type | Notes |
|---|---|---|
| `id` | UUID (v7) | PK |
| `tenant_id` | UUID | FK → `organizations.id`, `ON DELETE CASCADE` (a deleted org's heartbeats are meaningless) |
| `name` | TEXT | Human-chosen identifier, e.g. `"nightly-backup"` |
| `expected_interval_seconds` | INTEGER | MUST be > 0 (FR-012) |
| `grace_seconds` | INTEGER | MUST be >= 0 (FR-012) — additional tolerance before the (sibling story #226) sweep considers the heartbeat silent |
| `last_seen_at` | TIMESTAMPTZ, nullable | NULL until the first successful ping (spec User Story 1 Scenario 1: "no ping recorded yet") |
| `created_at` | TIMESTAMPTZ | default now() |
| `updated_at` | TIMESTAMPTZ | bumped on every ping and every registration update |

**Constraints**:
- `UNIQUE (tenant_id, name)` — FR-002.
- `CHECK (expected_interval_seconds > 0)` — FR-012.
- `CHECK (grace_seconds >= 0)` — FR-012.
- RLS policy identical to every other tenant table: `USING (tenant_id = current_setting('app.tenant_id', true)::uuid)`, same `WITH CHECK`.

**Indexes**: `(tenant_id)` for the list query; `(tenant_id, name)` (implied by the unique constraint) for the ping lookup.

## No new event type

Unlike most Landfall features, a heartbeat's `last_seen_at` is **not** projected from the incident timeline and does not append any `heartbeat.*` timeline event — it is ordinary mutable tenant state, per research.md R1. Sibling story #226 (silence sweep) is the one that will eventually READ this table and, on detecting silence, open a real incident through the existing trigger/incident machinery — this story does not touch that path.

## Validation rules

- `name`: non-empty, reasonably bounded length (mirror the existing bounded-string convention used elsewhere for tenant-supplied labels, e.g. `IntegrationConfig.label`).
- `expected_interval_seconds` / `grace_seconds`: positive integers as constrained above; the API layer rejects a non-integer or out-of-range value with a clear validation error before it ever reaches the database constraint (defense in depth, not reliance on the DB check alone).
- A ping never creates a heartbeat row — it only updates `last_seen_at` on an existing row matched by `(tenant_id, name)`; a ping to a nonexistent name is rejected per FR-009/research.md R3, never auto-registers one.
