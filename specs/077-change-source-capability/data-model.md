# Data Model: A change-source port and a `change` capability

No database schema changes (no migration, per FR-009/SC-005). This story's "data model" is the
in-memory/config shape that replaces the hardcoded `MonitoredChangeSource` resolution.

## Entities

### `Capability` (extended, not new)

`libs/integrations/src/types.ts` — existing union type, gains one member:

```
'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' | 'change'
```

No new fields on `IntegrationAdapter` / `IntegrationDescriptor` — an adapter simply includes
`'change'` in its existing `capabilities: readonly Capability[]` array.

### `ChangeSourceRead` (new port contract)

Not a persisted entity — a TypeScript interface (`libs/integrations/src/change-source.ts`):

| Field / Method | Type | Notes |
|---|---|---|
| `getChanges(entity, window, ctx)` | `(EntityRef, { startMs, endMs }, TenantContext) => Promise<RawResult>` | Raw provider payload, no cross-provider normalization (reuses `@landfall/signals`'s existing `RawResult` envelope). |

### `ChangeSourceQuery` (new, per-entity configuration — replaces the single hardcoded literal)

Replaces the return value of today's `cloudfrontChangeSources()`. Conceptually the same shape as
the existing `MonitoredChangeSource`, but now looked up by entity rather than returned
unconditionally for one entity kind:

| Field | Type | Notes |
|---|---|---|
| `changeType` | `'deploy' \| 'config' \| 'infra'` | Unchanged vocabulary (FR-009). |
| `provider` | `string` | The signals-registry source id this query is read through (e.g. `cloudwatch`) — previously implicit, now explicit so `evaluateChange` no longer hardcodes it (FR-006). |
| `query` | `Record<string, unknown>` | Provider-shaped read params (for the CloudWatch implementation: `{ logGroupName, matches }`, unchanged from today's `MonitoredChangeSource` shape). |

Resolution: `entity: EntityRef` → zero or more `ChangeSourceQuery` (today: zero or one, since only
the simulator's CloudFront entity has one registered) — replacing the `entity.kind ===
'cloudfront_distribution'` branch in `monitoredForEntity()`.

### `ChangeReadOutcome` (new — the observable not-connected/degraded/answered distinction)

```
{ status: 'not-connected' }
| { status: 'degraded'; error: string }
| { status: 'answered'; result: RawResult }
```

Produced by the new resolution step before any provider call; consumed by:
- `WatcherService.evaluateChange` — appends a `change.detected` event only for `answered` with a
  match, exactly as today (FR-008).
- The diagnosis agent's discovery port — reports `not-connected` explicitly rather than omitting
  the `change` capability (FR-007).
- The integrations configuration surface — already served by the `Capability` listing
  (Decision 1); this outcome type is for the *investigation-time* read, not the *configuration*
  listing, which is a separate (already-existing) code path.

## Relationships

```
Organization ──configures──▶ IntegrationAdapter (capabilities ⊇ {'change'})
                                     │
                                     │ resolved via TenantCredentialResolver
                                     │ (SOURCE_TO_INTEGRATION, extended — Decision 4)
                                     ▼
EntityRef ──resolves-to──▶ ChangeSourceQuery[] (0..1 today) ──read-through──▶ ChangeSourceRead.getChanges()
                                                                                     │
                                                                                     ▼
                                                                            ChangeReadOutcome
                                                                          (not-connected | degraded | answered)
                                                                                     │
                                                              answered + match ──▶ change.detected (unchanged shape)
```

## No new persisted state

- No new Prisma model, no new table, no new column.
- No new timeline event type — `change.detected`'s payload (`ChangeDetectedPayload` in
  `libs/contracts/src/trigger-events.ts`) is unchanged.
- Configuration for `ChangeSourceQuery` (the per-entity lookup) is process-level/data-driven for
  this story's scope (mirrors today's `cloudfrontChangeSources()` being a static function) — a
  persisted, admin-editable per-entity mapping is explicitly out of scope here (it becomes
  relevant once a real adapter like GitHub needs a tenant-supplied entity→repository mapping,
  which is story #286's concern, not this one's).
