# Phase 1 Data Model: Heartbeat Registration + Ping Endpoint

**Re-verified 2026-09-11** against `origin/dev` tip (`291fb8b5`) — see research.md for the full
re-verification log.

## New table: `heartbeats`

Tenant-scoped, RLS-protected (`FORCE ROW LEVEL SECURITY`), identical isolation shape to
`voice_recordings` (migration `0027`) and `integration_configs` (migration `0017`). Migration
number **`0064_heartbeats`** (the highest migration on `dev` at re-verification time is
`0063_scim_group_role_mappings`).

| Column | Type | Notes |
|---|---|---|
| `id` | UUID (v7) | PK |
| `tenant_id` | UUID | FK → `organizations.id`, `ON DELETE CASCADE` |
| `name` | TEXT | Human-chosen identifier, e.g. `"nightly-backup"`. Bounded length mirrors the existing `IntegrationConfig.label` convention (`String?`, no DB-level length cap beyond a reasonable API-layer bound — this feature applies the same bound at the controller/DTO layer, not a new DB `CHECK`). |
| `expected_interval_seconds` | INTEGER | MUST be > 0 (FR-012) |
| `grace_seconds` | INTEGER | MUST be >= 0 (FR-012) — additional tolerance before the sibling sweep (specs/067-heartbeat-sweep) considers the heartbeat silent |
| `last_seen_at` | TIMESTAMPTZ, nullable | NULL until the first successful ping (spec User Story 1 Scenario 1) |
| `created_at` | TIMESTAMPTZ | default now() |
| `updated_at` | TIMESTAMPTZ | bumped on every ping and every registration update |

**Constraints**:
- `UNIQUE (tenant_id, name)` — FR-002.
- `CHECK (expected_interval_seconds > 0)` — FR-012.
- `CHECK (grace_seconds >= 0)` — FR-012.
- RLS policy identical to every other tenant table: `USING (tenant_id = current_setting('app.tenant_id', true)::uuid)`, same `WITH CHECK`, `FORCE ROW LEVEL SECURITY` (so even the table owner is scoped — the same posture `voice_recordings`/`integration_configs`/`heartbeats`' sibling sweep all rely on).

**Indexes**: `(tenant_id)` for the list query; `(tenant_id, name)` (implied by the unique constraint) for the ping lookup.

## No new event type

Unchanged from the original draft: a heartbeat's `last_seen_at` is **not** projected from the
incident timeline and does not append any `heartbeat.*` timeline event — it is ordinary mutable
tenant state (research.md R1). The sibling sweep (specs/067-heartbeat-sweep) reads this table and,
on detecting silence, opens a real incident through the generic trigger pipeline
(`TriggersService.decideForExternalRef`/`ingestIdentityBearing` — see that spec's clarify/plan for
why this superseded the original bespoke-marker plan) — this story does not touch that path, only
exposes an `onPing`-style hook point for it to call (research.md notes the call site; the sibling
spec owns the implementation).

## Validation rules

- `name`: non-empty, bounded length (same convention as `IntegrationConfig.label`); immutable after
  creation (renaming is delete+recreate, per contracts/heartbeats.md).
- `expected_interval_seconds` / `grace_seconds`: positive integers as constrained above; the API
  layer rejects a non-integer or out-of-range value with a clear validation error before it ever
  reaches the database constraint (defense in depth).
- A ping never creates a heartbeat row — it only updates `last_seen_at` on an existing row matched
  by `(tenant_id, name)`; a ping to a nonexistent name is rejected per FR-009/research.md R3, never
  auto-registers one.
