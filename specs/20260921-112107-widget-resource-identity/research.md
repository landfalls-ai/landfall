# Research: Resource identity on every widget

Checked against `dev` at `54557fc9`.

## R1. Three entity shapes today; the contracts one becomes the source of truth

- `libs/signals/src/model/entity.ts:6-22`: closed `EntityKind` (four members) + recursive
  `relations`; only consumers are `signals.service.ts` (`coerceEntityKind` at `:348-356` flattens
  anything else to `unknown`), the watcher (`watcher.types.ts:117-128`, only `cloudfront_distribution`
  wired) and the six simulation scenarios (five of which already use `unknown` for the real subject).
- `libs/triggers/src/provider.ts:133-137`: stringly kind, one-level relations; every provider's
  `resolveEntity` is `resolveEntityFromHints` (`apps/core-api/src/triggers/providers/shared.ts:
  141-174`), whose fallback is `{ kind: 'unknown', id: trigger.title }` (`:173`).
  `apps/core-api/src/triggers/resolve.ts:70,95` mint `external_dependency` and `heartbeat`, which
  `coerceEntityKind` then flattens.
- `libs/contracts/src/trigger-events.ts:88-92`: `EventEntityRefSchema { kind, id }`, no relations,
  mirrored structurally (not imported) by `incident-events.ts:218-237 readEntity`, `context-frame/
  types.ts:30`, `warroom-ui/api/incidents.ts:43,95`, `edge/room-state.port.ts:335`.

**Decision**: `libs/contracts/src/entity.ts` exports `EntityRefSchema = { kind: string (lower-case,
1–40), id: string (1–512), label?: string, relations?: [{kind,id}] }`, `ENTITY_KINDS` (the named
vocabulary, open), `entityKey(ref) = \`${kind.toLowerCase()}:${id.trim()}\``, and
`parseEntityKey`. `EventEntityRefSchema` becomes an alias of `EntityRefSchema` (additive: label and
relations optional). `libs/signals` `EntityKind` becomes `KnownEntityKind | (string & {})` re-using
`ENTITY_KINDS`; `libs/triggers` `EntityRef` becomes a type alias of the contracts shape (`libs/
triggers` already depends on `@landfall/contracts` for `TriggerSource`). `coerceEntityKind` is
deleted: the kind passes through. `resolveEntityFromHints` returns `null` when no hint parses, and
`resolve.ts` records no entity in that case (`incident.triggered.entity` is already optional on the
wire? verify: `IncidentTriggeredPayloadSchema.entity` at `trigger-events.ts:115`; if required, make
it `.optional()` and update `readEntity`'s null handling, which already returns null on malformed).

## R2. Deriving a widget's entity: from the read, at build time, once

`resource` is `<source>/query` for almost every real org (`opening-context.ts:116-118,179-193`); the
identity lives in `params` (`widget-request.ts:33`). The catalogue path (`live-resource-catalog.ts`)
maps demo keys to a fixed distribution `E123ABC` and log groups.

**Decision**: `apps/core-api/src/dashboards/widget-entity.ts` exports pure
`deriveWidgetEntity({ source, operation, resource, params }): EntityRef | null` with ordered rules:
1. ARN anywhere in `resource` or in a top-level string param → parsed by service: `cloudfront`
   distribution → `cloudfront_distribution`/id; `elasticloadbalancing` targetgroup →
   `alb_target_group`/name; loadbalancer → `load_balancer`; `logs` log-group → `log_group`; `rds` →
   `database`; `elasticache` → `cache`; `sqs` → `queue`; `dynamodb` table → `table`; `s3` → `bucket`;
   `lambda` function → `function`; `ecs` service → `service`; else `unknown` with the ARN.
2. `params.logGroupName` (string) → `log_group`.
3. CloudWatch dimensions (`params.Dimensions[]` or `MetricDataQueries[0].MetricStat.Metric.Dimensions`):
   `DistributionId` → `cloudfront_distribution`; `TargetGroup` → `alb_target_group`;
   `LoadBalancer` → `load_balancer`; `ServiceName`|`service` → `service`; `FunctionName` →
   `function`; `TableName` → `table`; `QueueName` → `queue`; `DBInstanceIdentifier` → `database`;
   `CacheClusterId` → `cache`; `InstanceId` → `host`.
4. Generic params: `service`|`serviceName`|`app` → `service`; `host`|`hostname` → `host`; `pod` →
   `pod`; `namespace` alone → none.
5. Catalogue keys: `live-resource-catalog.ts` exposes `entityForCatalogKey(key)` (the METRICS and
   LOGS maps already know the distribution/log group) → used when `resource` is a catalogue key.
6. A `resource` that is not `<source>/query` and matched nothing → `{ kind: 'unknown', id: resource }`
   (so `cloudfront/5xxErrorRate`-style fixture keys still group); `<source>/query` with nothing →
   `null`.

Stamped by `WidgetBuildService.buildAndRender`: onto `agent.widget.validated` (`entity`) and the
render `provenance` (`entity`) at `widget-build.service.ts:86-104`; `foldWidgetDetail` returns it;
`projectWidgets.ts` reads `provenance.entity` into `WidgetVM.entity`. Edge widgets: `payload.entity`
if present (the contribution allow-list in `libs/edge-consolidation/src/events.ts:113-133` gains an
optional validated `entity`), else none. Nothing re-derives on read (spec Assumption).

## R3. The resource page read: one Json-path query per section

No cross-incident index exists (research report §5). `TimelineEvent.payload` is `Json`
(`schema.prisma:1018`) and Prisma supports `where: { payload: { path: [...], equals } }` on
Postgres. Inside `withTenant` (RLS), two queries:
- widgets: `timelineEvent.findMany({ where: { tenantId, type: 'agent.widget.validated', payload: {
  path: ['entityKey'], equals: key } }, orderBy: { occurredAt: 'desc' }, take: 500 })` → group by
  `incidentId`, then `incident.findMany({ where: { id: { in } } })` for titles/status.
- triggered: same with `type: 'incident.triggered'` and `path: ['entityKey']`.

To make the Json filter cheap and exact, the build service and the trigger path write a flat
`entityKey` string next to `entity` on those two payloads (the key is derived, so it is a
projection field, not new truth). A partial index is added by migration `0058`:
`CREATE INDEX timeline_events_entity_key ON timeline_events (tenant_id, (payload->>'entityKey'))
WHERE payload ? 'entityKey'`. RLS is already on the table. Fifty most recent incidents returned,
`total` counts the rest.

**Alternatives**: a projection table (`widget_entity_refs`) — more machinery for the same answer;
scanning N timelines — the fan-out FR-008 forbids; org memory `findRelevant` — topic-string based.

## R4. Architecture element match and memory link

`findElementByKey(tenantId, elementType, elementKey)` (`libs/architecture-map/src/ports.ts:54`) and a
type-agnostic `findAnyType` (`postgres-architecture-map-write-port.ts:80-90`) exist; `normalizeElementKey`
(`libs/architecture-map/src/matching.ts:15`). The page tries `normalizeElementKey(entity.id)` and,
for `service`, the id itself. Memory: `subjectKey` is the element key (`relevance-adapter.ts:43`), so
the page links to the Grandbo tab with `?q=<entity.id>` rather than querying memory itself.

## R5. Routes and pages

- `OrgRoutes.resources(slug, key?)` (`libs/org-ui/src/host.ts:44-52`, delegating const `:123-137`);
  web `routes.ts` gains `resources: (slug, key) => q({ org: '1', slug, tab: 'resources', resource: key })`;
  Edge `navigation.ts` gains the `resources` destination in `HOME_TABS` and the segment allow-list;
  `org-host.ts` gains the sibling line. Tab union in `OrgDashboardPage.tsx:85-100,120-122`, the
  render chain `:521-605`, `AppRail.tsx:64`, `railSection.ts:9-16`.
- Page: `libs/org-ui/src/features/resources/ResourcePage.tsx` reads `resource` from the host's
  `readQuery`, calls `GET /o/:slug/resources/:key`, renders the sections. Without a key it lists
  nothing (a resource page is reached by link, not browsed; a later item may add an index).
- Chips: `libs/org-ui/src/features/shared/EntityChip.tsx` (kind badge + id, links to the page) used
  by the info view (through a host-provided href, since `warroom-ui` cannot import `org-ui`: the
  chip lives in `libs/warroom-ui/src/ds/EntityChip.tsx` and both libs use it) and by the incident
  list's alert line.

## R6. Cross-highlight

`WidgetCard` renders `data-entity={entityKey}` (from `WidgetVM.entity`); `CanvasPanel` keeps
`highlightEntity: string | null` in component state, set by the info view's chip `onMouseEnter/Leave`
(a prop, `onEntityHover`); when set, the wall root gets `data-highlight-entity` and CSS dims
`.wg-card:not([data-entity="<key>"])` via a class the panel computes per card
(`wg-card--dimmed`, `opacity: .45`, `transition` guarded by reduced motion). No store field needed:
the hover and the cards are in the same component tree.

## R7. Tests

New: `libs/contracts/test/entity.spec.ts` (schema, key, parse); `apps/core-api/src/dashboards/
widget-entity.spec.ts` (each rule, the null case, the fixture-key case); `resources.service.spec.ts`
(grouping, cap, architecture match); `resolve.spec.ts` gains "no hint → no entity" and "kind kept";
`signals.service.spec` loses `coerceEntityKind`; simulation scenarios updated to real kinds;
`libs/warroom-ui`: `EntityChip.test.tsx`, `WidgetInfoPanel.test.tsx` chip/none cases, `CanvasPanel.test.tsx`
dimming; Playwright `widget-resource.e2e.ts` (info chip → dimming; resource page render with a
stubbed `GET resources/:key`).
