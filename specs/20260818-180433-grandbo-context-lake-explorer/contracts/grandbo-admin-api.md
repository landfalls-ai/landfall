# Contract: Grandbo admin/read API additions

Extends `specs/054-org-memory/contracts/admin-api.md`'s existing `o/:slug/memory` surface. All routes below
sit in the same `OrgMemoryAdminController`/`OrgMemorySummaryController` files (research.md R3), same guard
chains as their existing neighbors.

## `POST /o/:slug/memory` (new — Story 3)

**Guard**: `SessionAuthGuard`, `PoliciesGuard`, `RequirePermission('admin', { objectType: 'organization', param: 'slug' })`
— identical to `PATCH`/`DELETE` on this same controller.

**Body** (`CreateMemoryEntrySchema`, new export in `libs/contracts/src/dto/org-memory.ts`, `.strict()`):

```ts
{
  subjectType: 'service' | 'dependency' | 'alert_pattern' | 'vendor' | 'runbook' | 'other'; // z.enum, required
  subjectKey: string;   // 1-200 chars, required — reuses 054's existing free-text convention
  title: string;        // 1-200 chars, required — same bound as CorrectMemoryEntrySchema
  summary: string;      // 1-4000 chars, required — same bound as CorrectMemoryEntrySchema
}
```

**Response**: `201`, the created `MemoryEntry` (same shape `GET /o/:slug/memory` already returns, now
including `createdByUserId`/`createdByName`).

**Behavior**: `confidence: 'established'`, `status: 'active'` always (FR-010's Clarifications-confirmed
default — a direct admin assertion, not extraction). Appends `memory.entry.created` with
`actor: 'user:<req.user.sub>'`, `sourceIncidentId: null`. Non-admin: `403`, identical shape to the existing
`PATCH`/`DELETE` 403 (no new error format).

## `GET /o/:slug/memory/:entryId/citations` (new — Story 4)

**Guard**: `SessionAuthGuard`, `PoliciesGuard`, `RequirePermission('member', { objectType: 'organization', param: 'slug' })`
— read-only, every member (not admin-gated) — matches `OrgMemorySummaryController`'s existing member-level
guard for read access to memory content.

**Response**: `200`

```ts
{ citations: Array<{ citingIncidentId: string; citedAt: string }> }
```

incident ids returned as **display ids** (same `toIncidentDisplayIds()` conversion
`OrgMemoryIncidentHistoryController` already applies — 054 PR #464's review finding: "never leave a raw
incident id in a response this surface hands back to a caller"), sorted `citedAt` descending.

Unknown/non-existent `entryId`: `200` with `{ citations: [] }` (matches this module's existing "absence looks
like nothing on record, never an error" convention — FR-016), not a `404` — an entry a caller can't see (wrong
tenant) is already impossible to reach since `entryId` lookups are `withTenant`-scoped.

## `GET /o/:slug/memory` — response shape extended, no route/guard change

Existing route (Story 1/6). `MemoryEntry` gains two optional fields in the JSON response:
`createdByUserId?: string`, `createdByName?: string` — present only on a manually-created entry, absent
(never `null` over the wire — `undefined`/omitted, matching this codebase's existing convention of omitting
rather than nulling absent optional API fields) on an extracted one.
