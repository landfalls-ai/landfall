# API query parameters

Every parameter here is optional and backward compatible: a request without them behaves exactly as today, and an unknown parameter name is ignored, not rejected.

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

## `GET /o/:slug/postmortems`

Schema: `ListPostmortemsQuerySchema` in `libs/contracts/src/dto/postmortems.ts`, validated by
`ZodValidationPipe` in `postmortems.controller.ts`. It is the incident schema's `limit` and `cursor`
(`ListIncidentsQuerySchema.pick`, so the bounds cannot drift) and nothing else. It is not strict: the
route has no Open / Closed view and no search, and `status` or `q` is dropped like any unknown key, so
the response is the same unfiltered list and never a 400. (It used to reuse `ListIncidentsQuerySchema`
whole, which accepted both and dropped them; a `.strict()` narrowing was tried and reverted, because a
caller that sends them should not start failing. The only caller, the Edge daemon, sends neither.)

## `GET /o/:slug/audit`

Controller: `apps/core-api/src/audit/audit.controller.ts` (`list` and `exportFile`).

| Param | Values | Effect |
|---|---|---|
| `routine` | `hide` | adds `outcome = denied OR targetId is null OR NOT (targetId ends with any of ROUTINE_AUDIT_TARGET_SUFFIXES)` to `auditWhere()` (`AuditQueryService.where()`) |

`ROUTINE_AUDIT_TARGET_SUFFIXES` is a server-owned constant in `audit-query.service.ts`, the paths
clients call on a timer, so their rows are machine traffic rather than something a person did. Nine
suffixes (it was written as seven; `/ping` was added in the phase 4 review, finding 5, and
`/widget-data` in the follow-up to finding 37):

| Suffix | Who calls it, and why it is routine |
|---|---|
| `/edge/heartbeat` | an edge agent's keep-alive (~54k rows in the local distribution alone) |
| `/edge/presence/heartbeat` | a browser tab's presence beat, every 30 s |
| `/edge/presence/leave` | the same tab's leave beacon on unload |
| `/widgets/data` | a widget's polled data refresh |
| `/widget-data` | the org-less, token-authenticated route sandboxed widget code refreshes through (`POST /widget-data`) |
| `/agents/v1/heartbeat` | a cluster agent's keep-alive |
| `/agents/v1/poll` | a cluster agent's command poll |
| `/oncall/schedule-resolution` | the room's polled "who is on call" lookup |
| `/ping` | a heartbeat monitor's own check-in, `POST /o/:slug/heartbeats/:name/ping` (the only route that ends so) |

**A refusal is never hidden.** `routine=hide` hides a routine-suffix row only when its outcome is not
`denied`: every denied row stays visible whatever its path, because a probe of a routine path (a
revoked token polling a heartbeat in a loop) looks like routine traffic in everything but its outcome.
The global audit interceptor writes a request that threw (a refusal, a validation error, a missing
resource) as `denied`, so a failed heartbeat also stays; that is the intent, not noise to filter. The
audit log's "Show routine activity" tip says so.

Three of these are not under `/o/:slug`: `/agents/v1/heartbeat` and `/agents/v1/poll` carry no slug, but
the agent-token guard puts the tenant on the request (`req.tenantId`), so the interceptor still
attributes the row and it appears in that organization's log. `/widget-data` is the other way round:
it is authenticated by a capability token, not a session, so today the interceptor's row for it carries
no tenant and lands on the platform chain, outside any organization's log; the suffix keeps it routine
should a tenant ever be threaded onto it. The tenant-scoped row that route writes itself
(`widget.data.fetch`, `targetId` = `source:operation`, always allowed) is not a path row and is not
matched by any suffix. `/oncall/schedule-resolution` also hides its POST, which appends
`oncall.schedule.resolved` (`useOnCallSchedule.ts` fires it on every room mount): that is machine
traffic too, and the audit entry for it is the interceptor's, not a decision. `/ping` hides only rows
that reached the handler; a ping the guard refuses never reaches the interceptor (the guard writes
`heartbeat.ping.rejected` itself). Token issuance and signal reads are NOT here: they are
security-relevant even when frequent.

Suffix matching is sound because the global audit interceptor stores `targetId = request.originalUrl`
and these clients send no query string. Rows with no `targetId` at all (signal reads, mapping passes)
are kept, since `NOT endsWith` compares null as unknown. Any other value of `routine` is a 400, on the
list and on the export, which accepts the same parameter so an export matches the view. The behaviour
is covered against real rows (Prisma `endsWith`, the paged cursor, the export, the 400, and a denied
row on a routine path staying visible) by the `routine=hide` cases in
`apps/core-api/test/integration/audit.integration-spec.ts`; the `where` shape and the denied
carve-out by `audit-where.spec.ts`.

No `@landfall/contracts` or OpenAPI change: the controller takes raw `@Query` params, and the only
OpenAPI file is spec 001's historical artifact.
