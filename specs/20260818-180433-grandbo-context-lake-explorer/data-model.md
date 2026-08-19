# Data Model: Grandbo Context Lake Explorer

Extends feature 054's existing model (`specs/054-org-memory/data-model.md`) — no change to `org_memory_events`'
core shape, `org_memory_entries`' status state machine, or RLS pattern. Everything below is additive.
Migration `0042_org_memory_citations_and_manual`.

## `org_memory_entries` — two new nullable columns

| Column | Type | Notes |
|---|---|---|
| `created_by_user_id` | uuid, nullable | Set only on a manually-created entry (Story 3). `null` for every extracted entry — `sourceIncidentIds.length > 0` is the existing, sufficient signal that an entry came from extraction; this column is the signal for the opposite case. **Server-side only** (research.md R13, senior review S6) — never included in the `MemoryEntry` API/DTO shape, so it never reaches a client, including the broader-scoped Edge Bridge route. Used only for the one-time name resolution below and for a possible future admin audit need. |
| `created_by_name` | text, nullable | Resolved from the `User` row at creation time (research.md R12, senior review M4 fix — **not** `SessionUser.displayName`, which is Keycloak-token-only and `undefined` for a native session, which would have rendered as a raw email address for most admins). Same "resolve once at write time, never re-join later" choice `org_memory_events.actor` already makes for `user:<id>` vs `system:*` — reflects the name AS OF creation, same tradeoff every other actor-attribution field in this codebase already accepts. This IS part of the `MemoryEntry` wire shape (name only, never the id). |

Provenance display rule (FR-011): an entry is "extracted from incident `<id>`" when `sourceIncidentIds.length >
0`; it is "added by `<name>`" when `createdByName` is set (mutually exclusive by construction — `createManual()`
never sets `sourceIncidentIds`, and extraction's `applyWrite()` never sets `createdByUserId`/`createdByName`).
The frontend renders it through the existing shared `attributionLabel()` helper (`apps/web/src/lib/attribution.ts`),
not a bespoke string (research.md R13).

## `org_memory_entries.tags` — no schema change, new write-time behavior for manual entries

Not a new column (`tags` already exists — feature 054). **Fix (senior review M2, must-fix)**: `createManual()`
MUST compute and persist `tags` via the existing `computeTags()` pure function
(`@landfall/org-memory`), exactly as extraction's `applyWrite()` already does — omitted from the original
draft. Without this, a manually-created entry has `tags: []` and `matchRelevantEntries()`
(`libs/org-memory/src/relevance.ts`, tag-overlap-only scoring) can never return it, making it permanently
unreachable by the diagnosis agent, the chat lookup, or the MCP tool — and therefore permanently uncitable,
contradicting spec.md Story 4 acceptance scenario 5. See research.md R11.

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

**Why a new table and not one more `org_memory_events` row**: considered and rejected — see research.md R16
(senior review S8): `org_memory_events` allocates a per-entry monotonic `seq` via a read-then-insert-with-retry
loop, which a citation (no revision semantics, potentially frequent, many-per-entry) would needlessly contend
on alongside genuine content revisions.

**API shape (senior review S9 fix)**: `citing_incident_id` is exposed over the wire as a `{ incidentId,
incidentDisplayId }` pair — the raw id for building a link, the display id (`toIncidentDisplayIds()`, already
used elsewhere in this module) for the human-readable label — never the display id alone (which cannot be
linked) and never the raw id alone (which cannot be read). `org_memory_entries.sourceIncidentIds`, exposed
through the new member-facing entries route (below), is corrected to the same paired shape for consistency —
the original draft left it as a bare raw-id array on that route while converting citations to display-id-only,
an inconsistent pair of provenance formats on one entry card.

## Read visibility (senior review M1 fix, research.md R14) — no schema change, new query shape

`org_memory_entries` gains no new status value, but this epic changes who may **read** which statuses:
`active`/`conflicted`/`downgraded` become readable by any org member (previously admin-view-only in practice,
since the only entries-list route was admin-gated); `deleted` stays excluded from every non-admin-audit read
path, unchanged (FR-007). This is a new query (`listVisible(tenantId)`: `WHERE tenant_id = $1 AND status !=
'deleted'`), not a new column — see spec.md FR-006's amended text for the product-level rationale.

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
