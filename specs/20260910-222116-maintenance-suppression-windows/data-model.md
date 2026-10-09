# Data Model: Maintenance / Suppression Windows Per Organization

## Entities

### MaintenanceWindow

A per-organization, admin-authored suppression rule. Independent of any single trigger.

| Field | Type | Notes |
|---|---|---|
| `id` | `String` (`uuid(7)`) | PK, matches `IntegrationConfig`/`OpsgenieAlertLink`'s own `id` shape. |
| `tenantId` | `String` (`uuid`) | FK → `organizations.id`. RLS partition key. |
| `name` | `String` | Admin-facing label ("Nightly staging deploy"). Required, non-empty (FR-011). |
| `enabled` | `Boolean` | Default `true`. Lets an admin pause a window without deleting its history/audit trail. |
| `recurrenceKind` | `String` | `'one_off'` \| `'recurring'`. |
| `oneOffStartAt` | `DateTime?` (`timestamptz`) | Set iff `recurrenceKind = 'one_off'`. |
| `oneOffEndAt` | `DateTime?` (`timestamptz`) | Set iff `recurrenceKind = 'one_off'`. Must be `> oneOffStartAt` (FR-011). |
| `recurringDaysOfWeekUtc` | `Int[]` | Set iff `recurrenceKind = 'recurring'`. `0`(Sun)–`6`(Sat), UTC. Non-empty. |
| `recurringStartMinuteUtc` | `Int?` | Minutes since UTC midnight (`0`–`1439`). Set iff `recurrenceKind = 'recurring'`. |
| `recurringDurationMinutes` | `Int?` | `1`–`1440`. A window may cross UTC midnight (e.g. start `1410`, duration `120` → active `23:30`–`01:30` UTC the next day) — the evaluator handles this, see below. |
| `scopeSource` | `String?` | Matches `NormalizedTrigger.source` verbatim (e.g. `'datadog'`, `'pagerduty'`) when set. |
| `scopeServiceId` | `String?` | Matches the resolved `entity.id` verbatim when set, independent of `entity.kind` (research.md R2). |
| `createdBy` | `String` | User id of the creating admin. |
| `updatedBy` | `String` | User id of the last-editing admin. |
| `createdAt` / `updatedAt` | `DateTime` | Standard. |

**Validation rules** (enforced in `MaintenanceWindowsService`, zod-schema-checked at the
controller boundary per `libs/contracts/src/maintenance-windows.ts`):

- At least one of `scopeSource` / `scopeServiceId` MUST be set (FR-003's "a window with neither
  field set is not permitted").
- `recurrenceKind = 'one_off'` requires `oneOffStartAt` + `oneOffEndAt` (`end > start`) and
  forbids the `recurring*` fields.
- `recurrenceKind = 'recurring'` requires `recurringDaysOfWeekUtc` (non-empty, values `0`–`6`),
  `recurringStartMinuteUtc` (`0`–`1439`), `recurringDurationMinutes` (`1`–`1440`) and forbids the
  `oneOff*` fields.
- `name` non-empty, max length matching other admin-facing label fields in this schema (`255`,
  `IntegrationConfig.label`'s own bound).

**State transitions**: none beyond `enabled`/`disabled` and the ordinary create/update/delete a
CRUD resource has — the entity has no lifecycle of its own beyond what a request changes.

### SuppressedTrigger

A durable record of one automated trigger delivery that matched at least one active window at the
moment it arrived. Never itself an incident; never referenced by the event-sourced timeline.

| Field | Type | Notes |
|---|---|---|
| `id` | `String` (`uuid(7)`) | PK. |
| `tenantId` | `String` (`uuid`) | FK → `organizations.id`. RLS partition key. |
| `windowId` | `String?` (`uuid`) | FK → `maintenance_windows.id`, **`ON DELETE SET NULL`** (research.md R7) — a deleted window must not delete its own suppression history. |
| `matchedWindowIds` | `String[]` | Every window id that matched at the moment of evaluation (spec.md's overlapping-windows edge case: "the suppression record names every window it matched"), snapshotted independently of `windowId` surviving a later deletion. |
| `source` | `String` | `normalized.source` verbatim. |
| `entityKind` | `String` | `entity.kind` from `resolveTrigger(normalized)`. |
| `entityId` | `String` | `entity.id` from `resolveTrigger(normalized)`. |
| `rawSummary` | `String` | `normalized.rawSummary` — what the delivery said, for later human review. |
| `occurredAt` | `DateTime` (`timestamptz`) | `normalized.occurredAt` — when the provider says this happened. |
| `createdAt` | `DateTime` (`timestamptz`) | When Landfall recorded the suppression (may differ slightly from `occurredAt`). |

**Validation rules**: none beyond NOT NULL — this is a write-only-by-the-system fact row, never
directly edited.

**State transitions**: none — append-only, exactly like a timeline event, just not one.

## Relationships

```text
Organization (1) ──── (N) MaintenanceWindow
Organization (1) ──── (N) SuppressedTrigger
MaintenanceWindow (0..1) ──── (N) SuppressedTrigger   [windowId, ON DELETE SET NULL]
```

No relationship to `Incident` — that is the point: a `SuppressedTrigger` exists precisely because
no incident was created.

## Migration shape (`0062_maintenance_windows`)

Following `0061_vendor_status_watch`'s own documented boilerplate exactly (research.md R7):

```sql
-- 0062_maintenance_windows — specs/20260910-222116-maintenance-suppression-windows (epic #201, story #230).
-- Two new, additive, tenant-scoped tables. RLS shape copied verbatim from 0061's own
-- tenant-scoped tables (vendor_watch_subscriptions/vendor_status_matches), which themselves
-- copied it from 0057/0059 — no shared decorator exists in this codebase for this boilerplate.

CREATE TABLE "maintenance_windows" (
  "id"                          UUID NOT NULL,
  "tenant_id"                   UUID NOT NULL,
  "name"                        TEXT NOT NULL,
  "enabled"                     BOOLEAN NOT NULL DEFAULT true,
  "recurrence_kind"             TEXT NOT NULL,
  "one_off_start_at"            TIMESTAMPTZ(6),
  "one_off_end_at"              TIMESTAMPTZ(6),
  "recurring_days_of_week_utc"  INTEGER[] NOT NULL DEFAULT '{}',
  "recurring_start_minute_utc"  INTEGER,
  "recurring_duration_minutes"  INTEGER,
  "scope_source"                TEXT,
  "scope_service_id"            TEXT,
  "created_by"                  UUID NOT NULL,
  "updated_by"                  UUID NOT NULL,
  "created_at"                  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"                  TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "maintenance_windows_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "maintenance_windows_tenant_fkey" FOREIGN KEY ("tenant_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE,
  CONSTRAINT "maintenance_windows_scope_check"
    CHECK ("scope_source" IS NOT NULL OR "scope_service_id" IS NOT NULL)
);

CREATE INDEX "maintenance_windows_tenant_id_idx" ON "maintenance_windows"("tenant_id");
CREATE INDEX "maintenance_windows_tenant_enabled_idx"
  ON "maintenance_windows"("tenant_id", "enabled");

ALTER TABLE "maintenance_windows" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_windows" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "maintenance_windows"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "maintenance_windows" TO "landfall_app";

CREATE TABLE "suppressed_triggers" (
  "id"                    UUID NOT NULL,
  "tenant_id"             UUID NOT NULL,
  "window_id"             UUID,
  "matched_window_ids"    UUID[] NOT NULL DEFAULT '{}',
  "source"                TEXT NOT NULL,
  "entity_kind"           TEXT NOT NULL,
  "entity_id"             TEXT NOT NULL,
  "raw_summary"           TEXT NOT NULL DEFAULT '',
  "occurred_at"           TIMESTAMPTZ(6) NOT NULL,
  "created_at"            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "suppressed_triggers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "suppressed_triggers_tenant_fkey" FOREIGN KEY ("tenant_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE,
  CONSTRAINT "suppressed_triggers_window_fkey" FOREIGN KEY ("window_id")
    REFERENCES "maintenance_windows"("id") ON DELETE SET NULL
);

CREATE INDEX "suppressed_triggers_tenant_id_idx" ON "suppressed_triggers"("tenant_id");
CREATE INDEX "suppressed_triggers_tenant_occurred_at_idx"
  ON "suppressed_triggers"("tenant_id", "occurred_at" DESC);

ALTER TABLE "suppressed_triggers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "suppressed_triggers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "suppressed_triggers"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON "suppressed_triggers" TO "landfall_app";
```

`GRANT` on `suppressed_triggers` deliberately omits `UPDATE`/`DELETE` — it is append-only, matching
its "never directly edited" validation rule above.

**Nit, recorded explicitly (senior design review)**: `matched_window_ids UUID[]` intentionally has
no foreign-key enforcement and will hold DANGLING ids once a referenced window is deleted — that is
the point (a `SuppressedTrigger` row must outlive the window that produced it, research.md R7), not
an oversight. The migration's own SQL comment says this explicitly (see the migration file), so a
future reader does not have to infer it from the absence of a constraint.

## The evaluator (`window-schedule.ts`)

Pure function, no I/O, unit-testable without a database:

```ts
export function isWindowActiveAt(window: MaintenanceWindowRow, at: Date): boolean {
  if (!window.enabled) return false;
  if (window.recurrenceKind === 'one_off') {
    return at >= window.oneOffStartAt! && at < window.oneOffEndAt!;
  }
  // 'recurring': check today's occurrence AND yesterday's (a window can cross UTC midnight,
  // e.g. start 23:30 UTC + 120min duration is still active at 00:45 UTC the next day, which is
  // "yesterday" relative to that occurrence's own start).
  return [0, -1].some((dayOffset) => {
    const occurrenceDay = new Date(at);
    occurrenceDay.setUTCDate(occurrenceDay.getUTCDate() + dayOffset);
    if (!window.recurringDaysOfWeekUtc.includes(occurrenceDay.getUTCDay())) return false;
    const start = startOfUtcDay(occurrenceDay).getTime() + window.recurringStartMinuteUtc! * 60_000;
    const end = start + window.recurringDurationMinutes! * 60_000;
    return at.getTime() >= start && at.getTime() < end;
  });
}

export function matchesScope(
  window: Pick<MaintenanceWindowRow, 'scopeSource' | 'scopeServiceId'>,
  candidate: { source: string; entityId: string },
): boolean {
  if (window.scopeSource && window.scopeSource !== candidate.source) return false;
  if (window.scopeServiceId && window.scopeServiceId !== candidate.entityId) return false;
  return true; // AND semantics (spec.md Clarifications) — both set fields must match; an unset
               // field is not checked, never treated as "matches everything".
}
```

`MaintenanceWindowsService.isSuppressed(tenantId, { source, entityId }, at = new Date())` loads the
tenant's enabled windows (a handful of rows — see Technical Context's Scale/Scope), filters by
`isWindowActiveAt` then `matchesScope`, and returns the matched window ids (empty = not
suppressed). This is the function `TriggersService.ingest()` calls at its guarded entry point
(`contracts/maintenance-windows.md` §2 has the exact call shape).

**M3 (senior design review) — `recordSuppressed` takes a plain shape, not `NormalizedTrigger`.**
An earlier draft sketched `recordSuppressed(tenantId, matchedIds, normalized, entity)`, coupling
the method to `TriggersService`'s own `NormalizedTrigger`/`EventEntityRef` types. Since
`SelfMonService` (research.md R2b, M3) also needs to call this from a code path that has neither
type, the actual signature is:

```ts
async recordSuppressed(
  tenantId: string,
  matchedWindowIds: string[],
  record: { source: string; entityKind: string; entityId: string; rawSummary: string; occurredAt: string },
): Promise<void>
```

`TriggersService.ingest()` calls it with `{ source: normalized.source, entityKind: entity.kind,
entityId: entity.id, rawSummary: normalized.rawSummary, occurredAt: normalized.occurredAt }`;
`SelfMonService.createIncident` calls it with `{ source: 'cloudwatch', entityKind: 'service',
entityId: `landfall-${entry.environment}`, rawSummary: normalized.reason ?? normalized.alarmName,
occurredAt: new Date().toISOString() }` — the same entity shape `createIncident` already builds
for its own `incident.triggered` payload (data-model.md's own `SuppressedTrigger` table stores
exactly these five fields plus `matchedWindowIds`/`tenantId`, so no information is lost by taking
the plain shape instead of the trigger-specific one).
