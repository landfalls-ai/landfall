# API query parameters

Both are optional and backward compatible: a request without them behaves exactly as today.

## `GET /o/:slug/incidents`

Schema: `ListIncidentsQuerySchema` in `libs/contracts/src/dto/incidents.ts` (zod; this is the
authoritative contract, validated by `ZodValidationPipe` in `incidents.controller.ts`).

```ts
export const ListIncidentsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().min(1).optional(),
  status: z.enum(['open', 'closed', 'all']).optional(),
  q: z.string().trim().max(120).optional().transform((s) => s || undefined),
});
```

Semantics in `IncidentsService.listIncidents`, using `ENDED_INCIDENT_STATUSES` exported from
`@landfall/contracts` (`['resolved', 'closed', 'mitigated', 'recovered', 'done', 'archived']`, the
org-metrics resolved set plus archived, identical to the room clock's set in
`libs/warroom-ui/src/lib/incidentEnd.ts`), matched case-insensitively because `status` is a free
string written verbatim from `status.changed`:
- `status=closed`: `OR` of `{ status: { equals: s, mode: 'insensitive' } }` for each ended status.
- `status=open`: `status is null`, or `AND` of `NOT { status: { equals: s, mode: 'insensitive' } }`.
- `q`: `title ILIKE %q%`, or `number = q` when `q` is all digits and fits the INT4 column (0 to 2,147,483,647;
  a longer digit string searches the title alone, since Prisma throws on an out-of-range integer). An empty or
  whitespace-only `q` means no search, not a 400.
- Combined with the existing tenant predicate and `number < cursor`. `nextCursor` is computed as today
  from the filtered page.

## `GET /o/:slug/audit`

Controller: `apps/core-api/src/audit/audit.controller.ts` (`list` and `exportFile`).

| Param | Values | Effect |
|---|---|---|
| `routine` | `hide` | adds `NOT (targetId ends with any of ROUTINE_AUDIT_TARGET_SUFFIXES)` to `AuditQueryService.where()` |

`ROUTINE_AUDIT_TARGET_SUFFIXES` is a server-owned constant in `audit-query.service.ts`:
`/edge/presence/heartbeat`, `/edge/heartbeat`, `/edge/presence/leave`, `/widgets/data`, plus the cluster
agent heartbeat path if it is audited under `/o/:slug`. Suffix matching is sound because the global
audit interceptor stores `targetId = request.originalUrl` and these clients send no query string.
Any other value of `routine` is a 400. Export accepts the same parameter so an export matches the view.
No `@landfall/contracts` or OpenAPI change: the controller takes raw `@Query` params, and the only
OpenAPI file is spec 001's historical artifact.
