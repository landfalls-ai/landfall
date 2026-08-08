# Data Model: Org Memory

Two new tenant-scoped tables (migration `0030_org_memory`), both `ENABLE ROW LEVEL SECURITY` +
`FORCE ROW LEVEL SECURITY` with the same `tenant_isolation` policy shape as `voice_recordings` (migration
`0027`) — `tenant_id = current_setting('app.tenant_id', true)::uuid` on both `USING` and `WITH CHECK` — and
read/written exclusively through `withTenant()` (`libs/persistence/src/tenant/with-tenant.ts`), never a raw
Prisma call. No new permission tier: view/correct/delete are gated by the existing RBAC+CASL admin check
(R11).

## `org_memory_events` — the source of truth

Append-only. Never updated, never deleted (a deletion of a *memory entry* is itself a row here, per event
sourcing — see Story 5/6). Ordered per-entry by `seq`.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, PK | |
| `tenant_id` | uuid | RLS column |
| `entry_id` | uuid | The `OrgMemoryEntry` this event applies to. Generated client-side and reused across `created`→`revised`→… so it exists before the first insert. |
| `seq` | integer | Monotonic per `entry_id`, starting at 1. Enforced unique on `(tenant_id, entry_id, seq)`. |
| `event_type` | text | One of: `memory.entry.created`, `memory.entry.revised`, `memory.entry.conflict_flagged`, `memory.entry.downgraded`, `memory.entry.corrected`, `memory.entry.deleted`. |
| `actor` | text | `system:extraction`, `system:downgrade-detector`, or `user:<userId>` (Story 6 corrections/deletions). |
| `source_incident_id` | uuid, nullable | The incident this event was derived from. Null only for a manual admin correction with no incident basis. |
| `source_claim_ref` | jsonb, nullable | `{ "incidentId": "...", "seq": 42 }` — the exact source-incident claim this content rested on, recorded at write time so R5's downgrade detection can later ask "is *this* claim still admitted?" precisely instead of re-scanning. |
| `payload` | jsonb | Event-specific: new content for `created`/`revised`; both versions for `conflict_flagged`; correction diff for `corrected`. |
| `created_at` | timestamptz | |

## `org_memory_entries` — the current-state projection

Rebuilt inline by the same service that appends to `org_memory_events` (never independently mutated —
Constitution Principle IV). One row per `entry_id`.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, PK | Same value as `org_memory_events.entry_id`. |
| `tenant_id` | uuid | RLS column |
| `subject_type` | text | `service` \| `dependency` \| `alert_pattern` \| `vendor` \| `runbook` \| `other`. |
| `subject_key` | text | Normalized identifier used for matching (e.g. a service name) — see Key Entities below. |
| `tags` | text[] | Keyword/tag set used by R7's structured-matching retrieval; derived from postmortem content at extraction time. |
| `title` | text | Human-readable label. |
| `summary` | text | Current established content. |
| `confidence` | text | `established` \| `unconfirmed` — same vocabulary as `libs/mcp-gateway`'s `Confidence` type (R1), reused rather than reinvented. |
| `status` | text | `active` \| `conflicted` \| `downgraded` \| `deleted`. See state machine below. |
| `revision` | integer | Mirrors the latest `seq` applied from `org_memory_events` for this entry. |
| `source_incident_ids` | uuid[] | Denormalized for fast "which incidents contributed to this" reads; authoritative list is still the event log. |
| `created_at` / `updated_at` | timestamptz | |

### Status state machine

```
        (extraction admits a corroborated fact)
                      │
                      ▼
                  ┌────────┐
        ┌────────▶│ active │◀────────────┐
        │         └───┬────┘             │
        │             │                  │
 (admin corrects,     │ (new incident's  │ (admin resolves
  stays active)       │  corroborated    │  a conflict by
        │             │  fact conflicts) │  editing content)
        │             ▼                  │
        │        ┌────────────┐          │
        └────────│ conflicted │──────────┘
                  └─────┬──────┘
                         │ (the specific source claim this
                         │  entry rested on is later
                         │  quarantined/demoted — R5)
                         ▼
                  ┌────────────┐
                  │ downgraded │  (retained forever — never
                  └────────────┘   auto-deleted; the record of
                                    a corrected wrong turn is
                                    itself the point, per the
                                    user's explicit direction)
                         │
                         │ (admin deletes — Story 6)
                         ▼
                  ┌─────────┐
                  │ deleted │  (row retained for audit; excluded
                  └─────────┘   from all retrieval — FR-014)
```

`conflicted` and `downgraded` are not mutually exclusive with being cited historically — FR-011/FR-015 both
require a disputed or superseded entry to remain *inspectable*, just never presented as current settled
fact. Only `active` entries are eligible to be surfaced as established fact to the diagnosis agent (R8),
chat (R9), or the MCP brief (R9); `conflicted`/`downgraded`/`deleted` are visible only in the admin view
(Story 6) and, for `downgraded`, optionally noted as "previously believed, later corrected" history.

## Key Entities (spec.md cross-reference)

- **Memory Entry** → `org_memory_entries` row, as above.
- **Subject** → `(subject_type, subject_key)` on the entry; not a separate table in this increment — no
  requirement surfaced a need to manage subjects independently of the entries about them.
- **Extraction Event** → the set of `org_memory_events` rows with a given `source_incident_id`, plus the
  `memory.extraction.completed` marker appended to *that incident's own* timeline (R3) for idempotency —
  deliberately not a separate tracking table (R3's rationale).
- **Correction/Deletion Record** → `org_memory_events` rows with `actor = 'user:<id>'` and
  `event_type` in `(memory.entry.corrected, memory.entry.deleted)` — satisfies FR-014 (attributable,
  auditable) with no additional table.
- **Organization Memory Summary** (Story 7, FR-017) → **not a table** — a pure, computed roll-up over
  `org_memory_entries` (`status = 'active'` only), mirroring `libs/org-metrics`'s existing
  `computeOrgMetrics()` shape: `{ totalEntries, bySubjectType, byStatus, mostRecentUpdateAt }`. Computed
  on read, never stored, so it can never drift from the entries it summarizes.

## Relationships

- `org_memory_entries.tenant_id` / `org_memory_events.tenant_id` → `Organization` (existing), RLS-scoped.
- `org_memory_events.source_incident_id` → `Incident` (existing), soft reference only (no FK enforcing the
  incident still exists indefinitely — incidents are not deleted, but this stays a logical pointer,
  consistent with how other cross-referencing event payloads in this codebase work).
- No relationship to `User` beyond `actor` on manually-authored events (Story 6) — extraction and downgrade
  detection are system actors, not attributed to any human.
