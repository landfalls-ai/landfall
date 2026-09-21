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

**Decision** (revised after the design review, findings 3, 4, 7, 8, 9): `libs/contracts/src/entity.ts`
exports `EntityRefSchema = { kind: string (lower-case, 1–40), id: string (1–512), label?: string,
relations?: [{kind,id}] (≤20) }`, `ENTITY_KINDS` (the named vocabulary, open), `entityKey(ref)` =
`${kind}:${id.trim()}` and `parseEntityKey`. `EventEntityRefSchema` becomes `EntityRefSchema`
(additive; `label`/`relations` optional) and `IncidentTriggeredPayloadSchema.entity` becomes
`.optional()` (nothing parses it on write; `readEntity` already returns null on absence; every
`alertEntity` consumer accepts null). `libs/signals` keeps its RECURSIVE `relations` (two simulation
fixtures nest two deep) and re-types `kind` as `KnownEntityKind | (string & {})` from the contracts
vocabulary; `libs/triggers` `EntityRef` becomes the contracts type alias (both libs already import
`@landfall/contracts`; contracts imports only `@landfall/widget-catalog`; no cycle).

**What was wrong in the spec's first draft**: kinds are NOT flattened on the record
(`triggers.service.ts:1077` writes `entity.kind` verbatim); the flattening is read-side, in
`signals.service.ts:246 coerceEntityKind` (deleted; the watcher's `===` literal check survives an
open kind). What the wire does lose is `relations` (`:1077` writes `{kind, id}` only): it now writes
the full `EntityRef`. **The title-as-id fallback stays non-null** (`shared.ts:173`): `TriggerResolution.
entity` is non-null and dereferenced in eight places of `triggers.service.ts` plus the
maintenance-window match, and four provider contract assertions pin it; changing that is a separate
feature. Instead, `entityKey` is written on `incident.triggered` ONLY when the entity did not come
from the title fallback (`resolveEntityFromHints` marks that result `derivedFrom: 'title'`), so a
title placeholder can never reach a resource page or form a key. FR-003 is worded accordingly.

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

No cross-incident index exists (research report §5). `timeline_events.payload` is `JSONB`
(`0001_init/migration.sql:149`). The build service and the trigger path write a flat `entityKey`
string next to `entity` (a projection field derived from the fact beside it). Migration
`0068_timeline_entity_key` (the latest is `0067`):

```sql
CREATE INDEX IF NOT EXISTS timeline_events_entity_key
  ON timeline_events (tenant_id, type, (payload->>'entityKey'), occurred_at DESC)
  WHERE (payload->>'entityKey') IS NOT NULL;
```

**Read with the identical expression** (design review finding 2: Prisma's Json `path` filter emits
a different form the planner cannot match to the index, and a `payload ? 'entityKey'` predicate is
not provable from `->>`): `prisma.$queryRaw` inside `withTenant`, the pattern
`triggers.service.ts:617-635` already uses for payload lookups:

```sql
SELECT incident_id, seq, occurred_at, payload
FROM timeline_events
WHERE tenant_id = ${tenantId} AND type = ${type} AND payload->>'entityKey' = ${key}
ORDER BY occurred_at DESC LIMIT 500
```

plus `SELECT COUNT(DISTINCT incident_id) … same WHERE` for the section total (finding 11): four
indexed queries per page (two sections × rows + count), then one `incident.findMany({ id: { in } })`
for titles. FR-008 says "a bounded number of indexed queries, never per-incident fan-out".
Verification records an `EXPLAIN` showing the index. CI and local dev use `db push`, so the index is
absent there and the queries stay correct; production applies the migration at container boot
(`deploy/docker/core-api-entrypoint.sh:22`). No `CONCURRENTLY` inside a Prisma migration.

**Alternatives**: a projection table (`widget_entity_refs`) — more machinery for the same answer;
scanning N timelines — the fan-out FR-008 forbids; org memory `findRelevant` — topic-string based.

## R4. Architecture element match and memory link

`findElementByKey(tenantId, elementType, elementKey)` (`libs/architecture-map/src/ports.ts:54`) needs
a type and `findAnyType` is private to the write port, so four types × two key forms would fan out
(finding 10). The store gains one `findElementByKeys(tenantId, keys: string[])` (`elementKey: { in }`,
active only) and the page passes `[entity.id, normalizeElementKey(entity.id)]`
(`matching.ts:15` lower-cases, so `E123ABC` → `e123abc`; derived elements store their key verbatim).
Memory: `subjectKey` is the element key (`relevance-adapter.ts:43`), so the page links to the
Grandbo tab with the entity id as the query rather than querying memory itself.

## R5. Routes and pages

- `OrgRoutes.resources(slug, key?)` (`libs/org-ui/src/host.ts:44-52`, delegating const `:123-137`);
  web `apps/web/src/app/routes.ts` gains `resources: (slug, key) => q({ org: '1', slug, tab:
  'resources', resource: key })`; `apps/web/src/shell/AppRail.tsx:64` (`RailSection`) and
  `apps/web/src/shell/railSection.ts:9-16` (`TAB_SECTION.resources = null`: a resource page lights no
  rail section); Edge `apps/edge/src/panel/ui/navigation.ts:90-96 HOME_TABS` and the segment switch
  `:105-115`, `apps/edge/src/panel/ui/App.tsx:92 ORG_TAB` / `:100 ORG_PAGES`, `org-host.ts:63`
  sibling line. `OrgDashboardPage.tsx:85-86` `Tab`/`TAB_IDS`, `:91-99 TAB_TITLE`, `:120-122 coerceTab`,
  the render chain `:521-605`, and the `OrgDashboardTab` export (`libs/org-ui/src/index.ts:17`).
- The read is `GET /o/:slug/resources?key=<encoded>` (finding 6: a log-group id contains `/` and
  cannot ride a path segment through Caddy and Express). The page reads `resource` from the host's
  `readQuery` (web `warroomUiHost.ts:102`, Edge `org-host.ts:83`). Without a key it lists nothing.
- The chip lives ONLY in `libs/warroom-ui/src/ds/EntityChip.tsx` (org-ui depends on warroom-ui,
  never the reverse); the info view and the incident list both use it.

## R6. Cross-highlight

`WidgetCard` renders `data-entity={entityKey}` (from `WidgetVM.entity`); `CanvasPanel` keeps
`highlightEntity: string | null` in component state, set by the info view's chip `onMouseEnter/Leave`
(a prop, `onEntityHover`); when set, the wall root gets `data-highlight-entity` and CSS dims
`.wg-card:not([data-entity="<key>"])` via a class the panel computes per card
(`wg-card--dimmed`, `opacity: .45`, `transition` guarded by reduced motion). No store field needed:
the hover and the cards are in the same component tree.

## R8. Edge widgets and the detail schema (findings 12, 13)

`libs/edge-consolidation/src/events.ts:120-133` gains an optional `entity` validated by
`EntityRefSchema`, added with a conditional spread so the exact-key-set assertion in
`agent-no-widget-mutation.spec.ts:68-70` holds. No producer sends one today (the Edge daemon and the
Go CLI do not); a `landfall-cli` follow-up is filed. `WidgetDetailSchema` is `.strict()`, so
`entity?: EntityRefSchema` is added there or the detail read fails validation.

## Senior design review (constitution v1.3.0)

Run 2026-09-21 against `234ce556`: 13 findings (6 must-fix, 7 should-fix) plus verified notes. All
folded in: migration `0068`; index expression matched by a `$queryRaw` read; the null-entity change
withdrawn in favour of "no key for a title placeholder" (R1); signals keeps recursive relations;
route edits re-pointed at the real files; the read is a query parameter; US2 rewritten around the
read-side flatten and the lost `relations`; `findElementByKeys`; section totals by `COUNT(DISTINCT)`;
edge `entity` conditional; detail schema strict. Verified as claimed: the stamping spot, unvalidated
append, `chrome.card` data-*, RLS via `withTenant`, migrations applied at container boot.

## R7. Tests

New: `libs/contracts/test/entity.spec.ts` (schema, key, parse); `apps/core-api/src/dashboards/
widget-entity.spec.ts` (each rule, the null case, the fixture-key case); `resources.service.spec.ts`
(grouping, cap, architecture match); `resolve.spec.ts` gains "no hint → no entity" and "kind kept";
`signals.service.spec` loses `coerceEntityKind`; simulation scenarios updated to real kinds;
`libs/warroom-ui`: `EntityChip.test.tsx`, `WidgetInfoPanel.test.tsx` chip/none cases, `CanvasPanel.test.tsx`
dimming; Playwright `widget-resource.e2e.ts` (info chip → dimming; resource page render with a
stubbed `GET resources/:key`).
