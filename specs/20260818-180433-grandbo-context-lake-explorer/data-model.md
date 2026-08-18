# Data Model: Grandbo Context Lake Explorer

Extends feature 054's existing model (`specs/054-org-memory/data-model.md`) — no change to `org_memory_events`'
core shape, `org_memory_entries`' status state machine, or RLS pattern. Everything below is additive.
Migration `0042_org_memory_citations_and_manual`.

## `org_memory_entries` — two new nullable columns

| Column | Type | Notes |
|---|---|---|
| `created_by_user_id` | uuid, nullable | Set only on a manually-created entry (Story 3). `null` for every extracted entry — `sourceIncidentIds.length > 0` is the existing, sufficient signal that an entry came from extraction; this column is the signal for the opposite case. |
| `created_by_name` | text, nullable | Denormalized display label at creation time (`SessionUser.displayName ?? .email`) — same "resolve once at write time, never join later" choice `org_memory_events.actor` already makes for `user:<id>` vs `system:*`. Never joined against a live user table, so it reflects the name AS OF creation (acceptable: an org member's display name changing later doesn't retroactively need to rewrite historical provenance, same tradeoff every other actor-attribution field in this codebase already accepts). |

Provenance display rule (FR-011): an entry is "extracted from incident `<id>`" when `sourceIncidentIds.length >
0`; it is "added by `<name>`" when `createdByUserId` is set (mutually exclusive by construction — `createManual()`
never sets `sourceIncidentIds`, and extraction's `applyWrite()` never sets `createdByUserId`).

## `org_memory_events` — no schema change, new `event_type` value

`memory.entry.created` is reused verbatim for a manual creation (not a new event type) — the existing
`actor` column (`user:<id>` vs `system:extraction`) already carries the distinction event-sourcing needs;
`source_incident_id` (already nullable) is `NULL` for a manual creation. No migration needed for this table.

## `org_memory_citations` — new table (the Citation Record from spec.md's Key Entities)

Append-only, tenant-scoped, `FORCE ROW LEVEL SECURITY` — identical policy shape to `org_memory_events`
(`tenant_id = current_setting('app.tenant_id', true)::uuid` on `USING` and `WITH CHECK`), read/written
exclusively through `withTenant()`.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, PK | |
| `tenant_id` | uuid | RLS column |
| `entry_id` | uuid | The `org_memory_entries.id` that was cited. No enforced FK (matches this codebase's existing soft-reference convention for cross-referencing event payloads — 054's own `data-model.md` "Relationships" section states the same choice for `source_incident_id` → `Incident`). |
| `citing_incident_id` | uuid | The later incident whose investigation cited this entry. Soft reference, same reasoning. |
| `cited_at` | timestamptz | When the diagnosis agent's `query_org_memory` tool call matched this entry (R4's operational definition of "cited"). |

Unique on `(tenant_id, entry_id, citing_incident_id)` — a single incident citing the same entry more than once
(e.g. the model calls `query_org_memory` twice with overlapping topics during one investigation) is recorded
once, not duplicated; `recordCitation()` is an upsert-on-conflict-do-nothing, not an unconditional insert.

**Why not per-call**: FR-015 asks "which later incidents' investigations cited it" — the entity of interest is
the (entry, incident) relationship, not a count of how many times one investigation queried it. A dedup'd
unique pair is what Story 4's UI ("used in" list, linking to each cited incident) actually needs to render;
call-level granularity would be extra data nothing in this epic's scope reads.

## Key Entities (spec.md cross-reference, resolved)

- **Citation Record** → `org_memory_citations` row, as above.
- **Manual Contribution** → not a separate table; expressed as `org_memory_entries.created_by_user_id` /
  `.created_by_name` plus the corresponding `org_memory_events` row's `actor`/`source_incident_id = NULL`, per
  research.md R8.

## Relationships

- `org_memory_citations.tenant_id` → `Organization` (existing), RLS-scoped, same as every other org-memory
  table.
- `org_memory_citations.entry_id` → `org_memory_entries.id`, soft reference (no enforced FK — see above).
- `org_memory_citations.citing_incident_id` → `Incident` (existing), soft reference.
- `org_memory_entries.created_by_user_id` → `User` (existing), soft reference — the first `User` relationship
  this table has ever needed (054's own data-model.md noted "no relationship to User" was true only because
  Story 6 uses `actor` on events, never denormalized onto the entry itself; Story 3 is the first entry-level
  case).
