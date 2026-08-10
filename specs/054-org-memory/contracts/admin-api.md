# Contract: Org Memory admin API (Story 6)

All routes live on a new `@Controller('o/:slug/memory')`, guarded exactly like every other admin-only
mutation surface in the platform: `SessionAuthGuard` + `RolesGuard` (organization-admin) +
`PoliciesGuard` (`@RequirePermission('admin', { objectType: 'organization', param: 'slug' })`) — no new
permission tier (R11). The actor is always the verified session subject.

---

## `GET /o/:slug/memory`

Lists the organization's current memory. Admin-only (view, not just correct/delete — FR-012).

**Response 200:**

```jsonc
{
  "entries": [
    {
      "id": "0199c4a1-…",
      "subjectType": "service",
      "subjectKey": "checkout-api",
      "title": "checkout-api intermittent 5xx under load",
      "summary": "…established content…",
      "confidence": "established",
      "status": "active",
      "revision": 3,
      "sourceIncidentIds": ["…", "…"],
      "updatedAt": "2026-08-01T10:00:00.000Z"
    }
  ]
}
```

`status: "downgraded"` entries are included, with their history intact (FR-015) — this endpoint is the one
place they remain fully visible regardless of status.

---

## `PATCH /o/:slug/memory/:entryId`

Corrects an entry's content. Appends `memory.entry.corrected` (actor `user:<id>`) and projects the change
onto `org_memory_entries` (FR-014).

**Request:**

```jsonc
{ "title": "…", "summary": "…" }
```

**Response 200:** the updated entry, same shape as the list item above.

A correction on a `conflicted` entry resolves the conflict (transitions `status` back to `active`) — this is
the only way a conflict is ever resolved (FR-011: never automatic).

`404` if `entryId` does not belong to the caller's organization — byte-identical to an unknown id, never
distinguishing "not yours" from "doesn't exist" (consistent with this codebase's existing enumeration-oracle
avoidance, e.g. feature 041's unknown-org-slug fix).

---

## `DELETE /o/:slug/memory/:entryId`

Appends `memory.entry.deleted` (actor `user:<id>`). The row is retained (event-sourced, never a hard
delete) but excluded from every retrieval path (diagnosis ports, chat, MCP brief) from this point on
(FR-014).

**Response 204.** Same `404` behavior as `PATCH` for a foreign/unknown id.

---

## Refusal shape

A non-admin member hitting any of the three routes gets the platform's standard `403` from
`PoliciesGuard` — no Org-Memory-specific error shape (FR-013).
