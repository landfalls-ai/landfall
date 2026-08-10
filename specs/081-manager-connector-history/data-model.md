# Data Model: Manager Connector — Closed-Investigation History & Org-Wide Memory Access

**Feature**: 081 | **Date**: 2026-08-10

**No stored entities are added or changed.** Zero migrations. Every shape below is a
view (a projection assembled per request), defined in `libs/mcp-gateway/src/types.ts`
alongside 042's existing views. The identity guardrail applies to all of them: no raw
UUID ever appears — incidents by display id (`{org name} {number}`), memory entries by
`subjectKey`.

## Changed type

### `IncidentLifecycle` (types.ts — widened)

```
'ongoing' | 'resolved' | 'closed' | 'archived'    // 'archived' is new
```

`lifecycleOf(status)` order of checks: `archived` → `closed` → `resolved` → else
`ongoing`. Only 036's demo paths produce `archived` today, so the new value doubles as
a synthetic marker (research D3).

## New views

### `ClosedIncidentView`

| Field | Type | Source | Notes |
|---|---|---|---|
| `incident` | string | `formatIncidentDisplayId(orgName, number)` | display id only |
| `title` | string | Incident.title | `'Untitled incident'` fallback, as elsewhere |
| `lifecycle` | `'resolved' \| 'closed' \| 'archived'` | `lifecycleOf(status)` | never `'ongoing'` in this view |
| `severity?` | string | Incident.severity | omitted when null |
| `startedAt` | ISO string | Incident.createdAt | |
| `closedAt?` | ISO string | folded from latest closing `status.changed` event | absent ⇒ `closureNote` explains |
| `duration?` | string | `formatElapsed(startedAt, closedAt)` | absent when `closedAt` absent |
| `closureNote` | string | closing event's reason/how, or `'close time not recorded'` | fixed vocabulary, no free interpolation of event payloads beyond the existing sanitization path |

### `ClosedIncidentListView`

| Field | Type | Notes |
|---|---|---|
| `incidents` | `ClosedIncidentView[]` | newest-`closedAt` first (unrecorded close times sort last); max `CLOSED_LIST_LIMIT = 20` |
| `window` | `{ days?: number; from?: string; to?: string }` | echo of the applied window (default `{ days: 90 }`) |
| `moreBeyondBound?` | true | present only when candidates exceeded the bound; paired `note` invites a narrower window (FR-003) |
| `note?` | string | `'No closed incidents in this window.'` when empty |

### `MemoryMatchView` (one entry from `query_org_memory`)

| Field | Type | Source (054 `MemoryEntry`) | Notes |
|---|---|---|---|
| `subjectKey` | string | `subjectKey` | |
| `title` | string | `title` | |
| `summary` | string | `summary` | |
| `confidence` | `'established' \| 'working-theory'` | `confidence` mapped exactly as `getOrgHistory` maps it today | `unconfirmed` ⇒ `working-theory` |
| `sourceIncidents` | string[] | `sourceIncidentIds` → display ids via `toIncidentDisplayIds` | same conversion `getOrgHistory` already performs (PR #464 guardrail) |

Wrapper: `{ topic: string, entries: MemoryMatchView[], note?: string }` — `note` is
`'Nothing on record for this topic.'` when empty, and the same honest-empty text when
the memory store errored (FR-010; indistinguishable by design, matching 054's
"empty beats an error" contract).

### `MemoryOverviewView`

054's `OrgMemorySummary` shape passed through verbatim (counts by status, notable
subjects) — no field added, none removed, no raw ids present in it (verified: it
aggregates counts and subject keys only).

## New pure fold

### `deriveClosures(rows, events)` (`libs/mcp-gateway/src/closed-list.ts`)

Input: candidate incident rows + their `status.changed` timeline events.
Output: per incident, the latest event whose payload status maps (via `lifecycleOf`)
to a non-ongoing lifecycle → `{ closedAt, closureNote }`; absent when no such event.
Pure, clock-free, exhaustively unit-tested (out-of-order events, multiple
close/reopen/close cycles — latest closing transition wins; reopened-and-still-open
incidents are excluded by the caller's status filter, not by this fold).

## Reader interface additions (`IncidentReader`, types.ts)

```
listClosed(scope, window): Promise<ClosedIncidentListView>
queryMemory(scope, topic): Promise<{ topic, entries: MemoryMatchView[], note? }>
memoryOverview(scope): Promise<MemoryOverviewView>
```

All three implemented in `apps/core-api/src/mcp-gateway/incident-reader.ts`;
`queryMemory`/`memoryOverview` delegate to the untouched `OrgMemoryReadService`
(`findRelevant` / `getSummary`), inheriting 054's admission chokepoint (FR-009).

## Input validation (dispatcher, pure)

- `days`: integer 1–365; `from`/`to`: ISO date-time strings, `from ≤ to`; `days`
  and an explicit range are mutually exclusive → fixed `err()` text on violation.
- `topic`: string, trimmed length 2–200 → fixed `err()` text on violation. Treated as
  data end-to-end (054's matcher is keyword-overlap; no interpolation anywhere).
- `includeArchived`: boolean, default false.
