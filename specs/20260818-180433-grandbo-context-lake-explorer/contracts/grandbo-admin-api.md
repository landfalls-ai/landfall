# Contract: Grandbo admin/read API additions

Extends `specs/054-org-memory/contracts/admin-api.md`'s existing `o/:slug/memory` surface. Routes sit in the
same `OrgMemoryAdminController`/`OrgMemorySummaryController` files (research.md R3), same guard chains as
their existing neighbors, **except** the new member-level read route below (research.md R14, senior review
M1 fix), which is new precisely because no member-level read of the entries list existed before this epic.

## `GET /o/:slug/memory/entries` (new — Stories 1/2, senior review M1 fix)

**Guard**: `SessionAuthGuard`, `PoliciesGuard`, `RequirePermission('member', { objectType: 'organization', param: 'slug' })`
— same guard `OrgMemorySummaryController`'s existing `summary` route already uses. This is the route
`GrandboPage.tsx` actually calls for its general (non-mutation) view; the existing admin-gated `GET
/o/:slug/memory` is unchanged and untouched by this epic.

**Response**: `200`

```ts
{
  entries: Array<{
    id: string;
    subjectType: string;
    subjectKey: string;
    tags: string[];
    title: string;
    summary: string;
    confidence: 'established' | 'unconfirmed';
    status: 'active' | 'conflicted' | 'downgraded'; // never 'deleted' — excluded server-side
    revision: number;
    sourceIncidents: Array<{ incidentId: string; incidentDisplayId: string }>; // paired, not raw-only (S9 fix)
    createdByName?: string; // present only on a manually-created entry; createdByUserId NEVER on the wire (R13/S6 fix)
    createdAt: string;
    updatedAt: string;
  }>;
  canAdminister: boolean; // this caller's own admin status, computed server-side (FR-020) — drives whether
                           // the client renders Story 3's add-entry action and the edit/delete controls
}
```

**Behavior**: returns every entry with `status != 'deleted'` (`active`/`conflicted`/`downgraded` — FR-006's
documented widening). `canAdminister` is computed by running the same permission check
`RequirePermission('admin', ...)` would enforce, but as a query rather than a gate — never used to hide a
403, only to decide what optional UI the client shows; the server-side refusal on `POST`/`PATCH`/`DELETE`
below is unconditional and does not depend on this field.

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

**Response**: `201`, the created entry in the same shape `GET .../entries` returns (including
`createdByName`, `tags` — computed server-side, not client-supplied — and `sourceIncidents: []`).

**Behavior**: `confidence: 'established'`, `status: 'active'` always (FR-010's Clarifications-confirmed
default). Appends `memory.entry.created` with `actor: 'user:<req.user.sub>'`, `sourceIncidentId: null`.
`tags` computed via `computeTags()` over `title`+`summary`+`subjectKey` (research.md R11 — required for the
entry to ever be retrievable/citable). `createdByName` resolved from the `User` row by `actorUserId`
(research.md R12 — never `req.user.displayName`, which is Keycloak-only). Non-admin: `403`, identical shape
to the existing `PATCH`/`DELETE` 403.

## `GET /o/:slug/memory/:entryId/citations` (new — Story 4)

**Guard**: `SessionAuthGuard`, `PoliciesGuard`, `RequirePermission('member', { objectType: 'organization', param: 'slug' })`
— read-only, every member, matching the new entries route above.

**Response**: `200`

```ts
{ citations: Array<{ citingIncidentId: string; citingIncidentDisplayId: string; citedAt: string }> }
```

Paired raw + display id (senior review S9 fix — a display-id-only response can't build a link), sorted
`citedAt` descending. Unknown/non-existent `entryId`: `200` with `{ citations: [] }` (matches this module's
existing "absence looks like nothing on record, never an error" convention — FR-016), not a `404`.

## `OrgMemoryRepository` export (senior review S5 fix)

`OrgMemoryModule`'s `exports` array gains `OrgMemoryRepository` (previously only `OrgMemoryReadService` was
exported) — required so `DiagnosisModule` (which already imports `OrgMemoryModule`) can inject it for the
citation write in `diagnosis.service.ts`'s `ports.orgMemory.query` (contracts/grandbo-agent-tool.md).

## `GET /o/:slug/memory` (existing admin route) — unchanged

Stays admin-only, unchanged behavior, still returns every status including `deleted` for Story 6's audit
need. Grandbo's general page does not call this route (it calls `GET .../entries` above); it remains
available for whatever future full-audit surface wants it.
