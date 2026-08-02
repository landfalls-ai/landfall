# Contract: `GET /o/:slug/incidents` — paginated (feature 047)

The only REST contract change in this feature. `GET /o/:slug/metrics` is **unchanged** in every respect
(same path, same guards, same `OrgMetrics` body) — see §4.

## 1. Request

```
GET /o/{slug}/incidents?limit={1..200}&cursor={opaque}
Authorization: Bearer <session JWT>
```

Guards are unchanged: `SessionAuthGuard` then `PoliciesGuard` with
`@RequirePermission('member', { objectType: 'organization', param: 'slug' })`. Any organization member
may list incidents.

| Parameter | Type | Default | Rules |
| --- | --- | --- | --- |
| `limit` | integer | `50` | Must be an integer in `[1, 200]`. Non-integer, `<1`, or `>200` → **400**. Not clamped — a silently different page size is a silently different answer. |
| `cursor` | opaque string | *(absent — first page)* | As returned in a previous response's `nextCursor`. Undecodable, wrong version, or non-positive → **400**. |

There is deliberately **no** parameter that returns the whole collection, and no `offset`/`page`
parameter (research §4: offset paging skips and repeats records whenever a row is inserted ahead of the
offset, which happens on every incident creation because new incidents sort to the head).

## 2. Response — `200 OK`

```jsonc
{
  "items": [
    {
      "id": "0192f0c2-…",          // unchanged IncidentView
      "createdAt": "2026-08-02T09:14:03.221Z",
      "number": 42,
      "displayId": "Acme 42",
      "title": "CloudFront 5xx spike",
      "status": "open",
      "severity": "SEV-2"
    }
  ],
  "nextCursor": "aTE6NDI"          // or null on the last page
}
```

- `items` — at most `limit` entries, ordered by `number` **descending** (newest first). The element shape
  is the existing `IncidentView`, byte-for-byte: this contract changes the envelope, never the item.
- `nextCursor` — an opaque token naming the position **after** the last returned item, or `null`.
  `null` is the sole end-of-list signal; a client stops when and only when it is `null`.

### Ordering change

Previously `createdAt` descending. Now `number` descending. The two agree in practice (the number is
allocated at creation, feature 031), and `number` is `@@unique([tenantId, number])` — a **total** order,
where `createdAt` ties on same-millisecond creation. A cursor over a non-total order is not stable, so
this change is a precondition of the feature, not a side effect of it.

## 3. Errors

| Status | When | Body |
| --- | --- | --- |
| `400` | `limit` out of range or not an integer; `cursor` undecodable / wrong version / non-positive | Standard Nest validation error shape, as every other 400 on this controller |
| `401` | No/invalid session | unchanged |
| `403` | Caller is not a member of the organization | unchanged |
| `404` | Unknown organization slug | unchanged |

An invalid cursor is **not** silently treated as "start from the beginning": a paging client that
mis-encodes a cursor would then loop over page one forever, and the loop is far harder to diagnose than
the 400 that prevents it.

## 4. `GET /o/:slug/metrics` — explicitly unchanged

Same path, same guards, same response body (`OrgMetrics`: `totalIncidents`, `openIncidents`,
`resolvedIncidents`, `mttaMs`, `mttrMs`, `bySeverity`, `byStatus`). This feature changes *where the
numbers come from*, never what they are. Any diff in this response is a defect, and the equivalence test
(SC-003) is the gate that says so.

## 5. Client impact

One consumer: `apps/web/src/api/incidents.ts` → `listIncidents()` → `OrgDashboardPage`'s Incidents tab.

```ts
// before
listIncidents(slug): Promise<Incident[]>
// after
listIncidents(slug, opts?: { limit?: number; cursor?: string }):
  Promise<{ items: Incident[]; nextCursor: string | null }>
```

The dashboard moves from `useQuery` to `useInfiniteQuery` (TanStack Query v5 is already a dependency)
with `getNextPageParam: (last) => last.nextCursor ?? undefined`, and renders a "Load more" control while
`hasNextPage`. This is required, not cosmetic: without it, pagination would make previously visible
incidents unreachable in the UI (FR-023 / SC-009).

Non-consumers, verified by search and listed so the "one client" claim is checkable: the manager
connector and mobile MCP gateway read through `McpIncidentReader` (its own bounded query), the edge
bridge and `landfall` CLI read timelines rather than listings, and `MultiSourceService.similar()` queries
the table directly with its own `take: 200`.
