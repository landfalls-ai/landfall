# Data Model: LaunchDarkly Flag Changes as a Change Source

This feature introduces **no new persisted entity and no migration**. It adds one new `IntegrationAdapter` implementation and its configuration schema — both handled by existing 041/046 storage.

## `LaunchDarklyIntegrationAdapter` (new adapter, not a data entity)

Implements the existing `IntegrationAdapter` interface (`libs/integrations/src/types.ts`):

| Field | Value |
|---|---|
| `id` | `'launchdarkly'` |
| `name` | `'LaunchDarkly'` |
| `capabilities` | `['change'] as const` (the capability story #285 adds) |
| `docsPath` | `'integrations/launchdarkly'` |
| `configSchema.fields` | see below |

### Config schema fields (stored via existing `IntegrationConfig` + `SecretsBackend`, no new columns)

| Key | Type | Required | Notes |
|---|---|---|---|
| `apiKey` | `secret` | yes | LaunchDarkly API access token, read-scoped to the audit log; stored via `SecretsBackend` (041), never a DB column |
| `projectKey` | `text` | yes | The LaunchDarkly project whose audit log is read (research.md R2, FR-013) — explicit, never inferred |
| `environmentKey` | `text` | yes | The LaunchDarkly environment corresponding to this tenant's production incidents (FR-006) — explicit, never inferred |

This is stored as an ordinary row in the existing `IntegrationConfig` table (feature 041/046) with `integrationId: 'launchdarkly'` — no schema change, no new table, no new migration.

## Raw flag-change shape (transient, not persisted by this feature)

The adapter's read method returns entries from LaunchDarkly's Audit Log API in a `RawResult` envelope (feature 013 FR-005) — unnormalized, exactly as LaunchDarkly returns them, with at minimum the fields this feature's requirements name:

| Field (from LaunchDarkly's audit-log entry) | Used for |
|---|---|
| `_id` / timestamp | Change time — used by the caller (the #285 port / watcher) to place the change in a window |
| flag key (e.g. `member.flagKey` or equivalent per LaunchDarkly's actual entry shape) | FR-005: preserved verbatim |
| environment reference | FR-006/FR-007: environment scoping and unknown-environment detection |
| member/actor reference (may be absent for system-triggered changes) | FR-005 + Edge Cases: preserved verbatim, or reported absent — never fabricated |

This feature does **not** define a new normalized shape for these fields — per feature 013 FR-005 (raw passthrough) and #285's `RawResult` envelope convention, the exact LaunchDarkly JSON shape is preserved and handed upward unmodified. The only interpretation this adapter itself performs is the environment match/no-match decision (FR-006/FR-007) needed to decide whether an entry is in-scope for this tenant at all — it does not reshape the entry's own fields.

## Relationship to existing entities

- **`IntegrationConfig`** *(feature 041/046, unchanged)* — this feature's LaunchDarkly connection is an ordinary row, `integrationId: 'launchdarkly'`, `connectionId` per the existing per-tenant multi-connection support.
- **`change.detected` timeline event** *(feature 002, unchanged)* — the eventual output once a correlation mechanism (story #285/#287) turns a raw audit-log entry into a timeline event; this feature's adapter is one of possibly several sources #285's port can route to, and produces no event itself.
- **`ChangeSourceRead` port** *(story #285, dependency)* — this adapter's audit-log-read method is the LaunchDarkly implementation of whatever method signature #285 defines for "changes affecting this entity in this window."
