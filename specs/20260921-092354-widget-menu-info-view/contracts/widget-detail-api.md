# Contract: widget detail read

`GET /o/:slug/incidents/:incidentId/widgets/:widgetId/detail`

Guards: `SessionAuthGuard`, `PoliciesGuard`, `@RequirePermission('member', { objectType: 'organization',
param: 'slug' })`, identical to every route on `DashboardsController`. Tenant resolved by
`resolveTenantIdBySlug`; the timeline read is `getTimelineByTenant` (RLS-scoped).

Read-only: never builds, renders, refreshes or queries a source. Not audited as a mutation (the global
`AuditInterceptor` treats GET as a read, as it does for `widgets/:id/data`).

## Response `200`

```json
{
  "widgetId": "w-5xx-eu",
  "type": "chart",
  "title": "5xx rate · eu-west-1",
  "rationale": "The alert names CloudFront 5xx in eu-west-1; chart it against the deploy marker.",
  "query": {
    "source": "cloudwatch",
    "operation": "getMetricData",
    "resource": "arn:aws:cloudfront::123456789012:distribution/E1ABC",
    "params": { "namespace": "AWS/CloudFront", "metricName": "5xxErrorRate", "stat": "Average" },
    "connection": "conn_01H…",
    "account": "123456789012",
    "window": { "lookback": "3h" },
    "groupBy": "Region"
  },
  "window": { "lookback": "3h" },
  "moduleId": "mod_9f2…",
  "sha256": "3b1c…",
  "executor": { "kind": "sandbox-worker" },
  "seqs": { "requested": 41, "validated": 44, "executed": 46 },
  "requestedAt": "2026-09-21T09:01:12.000Z",
  "validatedAt": "2026-09-21T09:01:14.200Z",
  "executedAt": "2026-09-21T09:01:15.900Z",
  "firstRender": {
    "status": "rendered",
    "fetchedAt": "2026-09-21T09:01:15.900Z",
    "window": { "from": "2026-09-21T06:01:15.000Z", "to": "2026-09-21T09:01:15.000Z" },
    "provenance": { "source": "cloudwatch", "operation": "getMetricData", "resource": "arn:…", "moduleId": "mod_9f2…", "sha256": "3b1c…", "connectionId": "conn_01H…" }
  }
}
```

Fields absent when not recorded: `rationale`, `query`, `window`, `moduleId`, `sha256`, `firstRender`,
`failure`, each `*At`, each `seqs.*`. There is no `sourceSeqs` field: `WidgetBuildService` never writes
one (design review finding 8); the status and remediation widgets that do carry `sourceSeqs` already
reach the client through `projectWidgets` (`WidgetVM.sourceSeqs`). `query.params` is returned exactly as signed (no
redaction, no reformatting), because it is the audit record and is already readable on the timeline.

## Errors

| Status | When |
|---|---|
| 400 | `widgetId` fails `[A-Za-z0-9_.:-]{1,128}` |
| 401 / 403 | no session / not a member of the organisation |
| 404 | no `agent.widget.*` event on this incident names `widgetId` (includes edge widgets, which have no build record; the client does not call detail for them) |

## Zod schema (`libs/contracts/src/dto/widget-detail.ts`)

`WidgetDetailSchema` as above; `WidgetDetail = z.infer<…>`; `WIDGET_ID_PARAM = /^[A-Za-z0-9_.:-]{1,128}$/`.

## Client (`libs/warroom-ui/src/api/warroom.ts`)

`getWidgetDetail(slug, incident, widgetId): Promise<WidgetDetail>` via `fetchJson`, so the Edge panel
reaches it through the host transport unchanged. Queried with TanStack `useQuery` keyed
`['widget-detail', slug, incident, widgetId]`, `staleTime: 5 min` (build inputs do not change; a
re-upserted widget with the same id gets a new `validated` event and the panel refetches on
`moduleId` change).
