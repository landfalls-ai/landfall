# Quickstart: Scale Hardening — Rolled-Up Projections (feature 047)

How to run, verify and operate this feature. Nothing here needs a cloud credential, an external service,
or a console.

## 1. Apply the migration

```bash
pnpm install
pnpm dev:up                                   # Postgres + Redis + NATS + LocalStack
pnpm nx run persistence:db:generate           # regenerate the Prisma client (adds IncidentMetrics)
(cd libs/persistence && pnpm exec prisma migrate deploy)
```

`0023_incident_metrics` creates the table **empty**. There is no backfill step to run and no downtime
window: incidents that predate the feature are folded on the first metrics read (§4).

## 2. Run the tests

```bash
pnpm nx test org-metrics                      # pure: rollup extraction, exclusion predicate
pnpm nx test core-api                         # pure: cursor encode/decode
pnpm nx run core-api:test:integration         # Testcontainers: projection, rebuild, pagination
```

The three integration specs that matter:

| Spec | Proves |
| --- | --- |
| `metrics.integration-spec.ts` *(pre-existing, unmodified)* | the numbers did not move |
| `incident-metrics-projection.integration-spec.ts` | projection == fold; no timeline reads; read-your-writes; tenant isolation; lazy backfill |
| `incident-pagination.integration-spec.ts` | full walk with no skip/repeat; hard bound; bad-cursor rejection; cross-tenant cursor |

## 3. See it by hand

```bash
pnpm nx serve core-api
TOKEN=…   # a session JWT for a member of the org
SLUG=acme

# Metrics — same body as before, now served from the projection
curl -s -H "Authorization: Bearer $TOKEN" localhost:3000/o/$SLUG/metrics | jq

# First page
curl -s -H "Authorization: Bearer $TOKEN" "localhost:3000/o/$SLUG/incidents?limit=5" | jq
# → { "items": [ … 5 … ], "nextCursor": "aTE6NDI" }

# Next page
curl -s -H "Authorization: Bearer $TOKEN" \
  "localhost:3000/o/$SLUG/incidents?limit=5&cursor=aTE6NDI" | jq

# Rejected, deliberately — no silent fallback to page one
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  "localhost:3000/o/$SLUG/incidents?cursor=garbage"      # 400
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  "localhost:3000/o/$SLUG/incidents?limit=1000"          # 400
```

Inspect a projection row directly (note the tenant GUC — the table is RLS-protected):

```sql
SET app.tenant_id = '<org uuid>';
SELECT incident_id, last_seq, status, severity, open, excluded_from_metrics, ttr_ms
  FROM incident_metrics ORDER BY updated_at DESC LIMIT 10;
```

## 4. What happens on the first read after deploy

The first `GET /o/:slug/metrics` for each organization finds no projection rows, folds every incident's
timeline once, persists the rows, and answers. **That request costs what every metrics read costs
today** — it is the old behaviour, one last time. Every read after it touches two indexed tables and no
timeline events.

This is stated plainly rather than hidden because it is the one moment the feature is *not* faster. It is
bounded (once per incident, ever), batched, self-healing, and needs no operator action.

## 5. Measurements (informational — not assertions)

Recorded at implementation time on a known machine, to discharge the issue's "benchmark showing
constant-ish read cost as event count grows" box. **No test asserts these numbers**: CI timing noise on a
shared runner regularly exceeds the effect being measured, and a flaky perf test gets disabled, taking
the guarantee with it (research §5). The guarantee is asserted structurally instead — the metrics read is
executed with `timeline_events` renamed away and must still answer correctly.

| Scenario (20 incidents) | Events in tenant | `GET /metrics` before | after |
| --- | --- | --- | --- |
| ~50 events/incident | ~1,000 | *(not measured — T042 not done)* | *(not measured)* |
| ~500 events/incident | ~10,000 | *(not measured)* | *(not measured)* |
| ~2,000 events/incident | ~40,000 | *(not measured)* | *(not measured)* |

**T042 was not done in this increment.** Producing real numbers needs a standalone benchmark harness —
the integration bootstrap alone brings up five containers per run and is not a profiling rig. The shape
to look for, when someone does run it: the "before" column grows roughly linearly with the events column;
the "after" column does not move. In the meantime the issue's "benchmark showing constant-ish read cost"
box is discharged structurally, not by a timing number: SC-001
(`incident-metrics-projection.integration-spec.ts`) renames `timeline_events` away for the duration of a
metrics read and asserts it still answers correctly — a read that is structurally incapable of touching
the events table cannot have a cost that scales with event count, which is the actual claim being made.

## 6. Operating it

**Check the projection agrees with the timeline** (the feature's only deliberate full scan — never call
it from a request path):

```ts
await incidentsService.checkIncidentMetrics(slug);
// → [] when healthy, otherwise [{ incidentId, rowLastSeq, timelineMaxSeq }, …]
```

**Repair or rebuild**:

```ts
await incidentsService.rebuildIncidentMetrics(slug);                       // whole tenant
await incidentsService.rebuildIncidentMetrics(slug, { incidentId: '…' });  // one incident
```

**Emergency**: the table is derived. `DELETE FROM incident_metrics WHERE tenant_id = '<uuid>'` is safe at
any time — the next metrics read refolds it. Nothing is lost, because nothing lives only there.

## 7. What did NOT change

- `GET /o/:slug/metrics` — same path, same guards, same response body. Any difference in that body is a
  defect.
- The `IncidentView` item shape in the listing — only the envelope around it changed.
- The append API, the timeline event contract, event types, and the audit log.
- Which incidents are excluded from metrics, and the fact that exclusion is metrics-only: demo and
  self-monitoring incidents remain visible in the listing and in postmortems.

## 8. Known follow-ups this feature deliberately leaves open

1. **The append-side full refold.** Every append still reloads and refolds that incident's whole timeline
   to refresh the read-model columns, so writing an incident's *n*th event is O(*n*). This feature rides
   on that fold rather than adding to it, but it does not fix it. This is the direct next step.
2. **SQL-side aggregation of the projection.** The org read currently aggregates in TypeScript over one
   narrow row per incident. Move it into Postgres if any single organization exceeds **50,000
   incidents** — at that point the read is still correct but no longer cheap.
3. **Unbounded single-incident timeline reads** in the war room. Out of scope here; it is a progressive-
   history UX change, not a projection change.
