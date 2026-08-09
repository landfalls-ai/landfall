# Phase 1 Data Model: Fingerprint Dedup — Re-Firing Alert Attaches, Never Duplicates

## New table: `alert_fingerprint_links`

Tenant-scoped, RLS-protected (`FORCE ROW LEVEL SECURITY`), same isolation shape as
`OpsgenieAlertLink` (migration `0029`) and every other tenant-scoped table in this codebase.

| Column | Type | Notes |
|---|---|---|
| `id` | UUID (v7) | PK |
| `tenant_id` | UUID | FK → `organizations.id`, `ON DELETE CASCADE` |
| `fingerprint` | TEXT | `sha256('<source>:<provider-native-identity>')`, per research.md R2 |
| `incident_id` | UUID | FK → `incidents.id` — the incident CURRENTLY representing this fingerprint (may be open or closed at read time; openness is always re-derived, never cached here) |
| `created_at` | TIMESTAMPTZ | When this fingerprint was first seen |
| `updated_at` | TIMESTAMPTZ | Bumped every time this row is repointed at a new incident (research.md R1) |

**Constraints**: `UNIQUE (tenant_id, fingerprint)` — this IS the upsert key.

**Indexes**: the unique constraint above serves the lookup query directly; no secondary index
needed.

**Unlike `OpsgenieAlertLink`**: this row is upserted, not write-once. On a fire whose linked
incident has closed, the existing row is updated to point at the new incident (research.md R1).

## New timeline event type: `trigger.refired`

Appended to the currently-linked-and-open incident's timeline on every re-fire (research.md R4).

| Field | Type | Notes |
|---|---|---|
| `fingerprint` | string | Matches the fingerprint that triggered this attach |
| `refiredAt` | string (ISO 8601) | When this re-fire was processed |

**Fold**: an incident's visible re-fire count = `1 + count(trigger.refired events on its
timeline)`.

## Additive fields on the existing `incident.triggered` payload (`IncidentTriggeredPayloadSchema`)

| Field | Type | Notes |
|---|---|---|
| `fingerprint` | string, optional | Mirrors `externalRef`'s optionality — every pre-existing payload stays valid unchanged |
| `previousIncidentId` | string, optional | Present only when this incident followed a closed prior incident for the same fingerprint (FR-007) |

## Decision table (attach-or-create, evaluated inside the advisory-locked transaction)

| `alert_fingerprint_links` row for this fingerprint | Linked incident's live status | Action |
|---|---|---|
| None | — | Create incident; insert link row; `trigger.refired` NOT appended (this is the opening fire, count starts at 1 per its existence) |
| Exists | Open | Attach: append `trigger.refired` to the linked incident; link row `updated_at` unchanged |
| Exists | Closed | Create a NEW incident, stamped with `previousIncidentId` = the old linked incident id; UPDATE the link row's `incident_id` to the new incident and bump `updated_at` |

## PagerDuty / Opsgenie integration (research.md R3)

Both keep their own existing attach mechanism (`PagerDutyWebhookService.decide()`,
`OpsgenieLinkService.findLink()`/`isIncidentOpen()`) unchanged. Both additionally:
1. Compute and pass a `fingerprint` alongside their existing `externalRef`/alert-id when opening
   an incident, so `incident.triggered.fingerprint` is populated for every source uniformly.
2. On their own `linked`/attach outcome, call the new shared re-fire-count step
   (`TriggersService.bumpRefireCount(incidentId)` — appends `trigger.refired`) instead of only
   recording an audit entry as today, so FR-005's visible-count requirement holds identically
   across every source (User Story 3, SC-002).
