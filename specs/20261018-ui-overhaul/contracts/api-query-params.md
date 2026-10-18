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

`ROUTINE_AUDIT_TARGET_SUFFIXES` is a server-owned constant in `audit-query.service.ts`, the paths
clients call on a timer, so their rows are machine traffic rather than something a person did. Eight
suffixes (it was written as seven; `/ping` was added in the phase 4 review, finding 5):

| Suffix | Who calls it, and why it is routine |
|---|---|
| `/edge/heartbeat` | an edge agent's keep-alive (~54k rows in the local distribution alone) |
| `/edge/presence/heartbeat` | a browser tab's presence beat, every 30 s |
| `/edge/presence/leave` | the same tab's leave beacon on unload |
| `/widgets/data` | a widget's polled data refresh |
| `/agents/v1/heartbeat` | a cluster agent's keep-alive |
| `/agents/v1/poll` | a cluster agent's command poll |
| `/oncall/schedule-resolution` | the room's polled "who is on call" lookup |
| `/ping` | a heartbeat monitor's own check-in, `POST /o/:slug/heartbeats/:name/ping` (the only route that ends so) |

Two of these are not under `/o/:slug`: `/agents/v1/heartbeat` and `/agents/v1/poll` carry no slug, but
the agent-token guard puts the tenant on the request (`req.tenantId`), so the interceptor still
attributes the row and it appears in that organization's log. `/oncall/schedule-resolution` also hides
its POST, which appends `oncall.schedule.resolved` (`useOnCallSchedule.ts` fires it on every room
mount): that is machine traffic too, and the audit entry for it is the interceptor's, not a decision.
`/ping` hides only rows that reached the handler; a ping the guard refuses never reaches the
interceptor (the guard writes `heartbeat.ping.rejected` itself), so no refusal is hidden. Token
issuance and signal reads are NOT here: they are security-relevant even when frequent.

Suffix matching is sound because the global audit interceptor stores `targetId = request.originalUrl`
and these clients send no query string. Rows with no `targetId` at all (signal reads, mapping passes)
are kept, since `NOT endsWith` compares null as unknown. Any other value of `routine` is a 400, on the
list and on the export, which accepts the same parameter so an export matches the view. The behaviour
is covered against real rows (Prisma `endsWith`, the paged cursor, the export and the 400) by the
`routine=hide` cases in `apps/core-api/test/integration/audit.integration-spec.ts`; the `where` shape
by `audit-where.spec.ts`.

No `@landfall/contracts` or OpenAPI change: the controller takes raw `@Query` params, and the only
OpenAPI file is spec 001's historical artifact.
