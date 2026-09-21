# Data model: Resource identity on every widget

## 1. `EntityRef` (`libs/contracts/src/entity.ts`)

```
EntityRefSchema = z.object({
  kind: z.string().min(1).max(40).regex(/^[a-z][a-z0-9_]*$/),
  id: z.string().min(1).max(512),
  label: z.string().max(200).optional(),
  relations: z.array(z.object({ kind, id })).max(20).optional(),
}).strict()
ENTITY_KINDS = ['service','host','pod','container','cloudfront_distribution','alb_target_group',
  'load_balancer','log_group','metric_namespace','database','cache','queue','table','bucket',
  'function','repo','external_dependency','heartbeat','vendor','unknown'] as const
entityKey(ref) = `${kind}:${id.trim()}`          // kind already lower-case by schema
parseEntityKey(key) → { kind, id } | null         // split on the first ':'
```

`EventEntityRefSchema` (trigger-events) = `EntityRefSchema`. `libs/signals` `EntityKind` =
`KnownEntityKind | (string & {})`; `EntityRef` there = contracts shape (relations one level).
`libs/triggers` `EntityRef` = contracts type alias.

## 2. Payload additions (existing event types; optional fields)

| Event | Field | Value |
|---|---|---|
| `agent.widget.validated` | `entity?`, `entityKey?` | derived at build |
| `agent.widget.executed` | `provenance.entity?` | same object |
| `incident.triggered` | `entity?` (now optional), `entityKey?` | provider's resolver, or absent |
| `edge.widget` | `entity?` | contributor-supplied, validated by `EntityRefSchema` |

`entityKey` is a projection field (derivable from `entity`), written for the index.

## 3. Migration `0068_timeline_entity_key`

```sql
CREATE INDEX IF NOT EXISTS timeline_events_entity_key
  ON timeline_events (tenant_id, type, (payload->>'entityKey'), occurred_at DESC)
  WHERE (payload->>'entityKey') IS NOT NULL;
```

No table change; RLS unchanged.

## 4. `WidgetDetail.entity?: EntityRef` (contracts) and `WidgetVM.entity?: EntityRef` (client)

## 5. Resource page view (`libs/contracts/src/dto/resources.ts`)

```
ResourcePageView {
  entity: EntityRef
  key: string
  architecture: { id, elementType, title, summary?, confidence, href } | null
  triggered: IncidentRef[]                       // incidents whose incident.triggered names the key
  widgets: Array<{ incident: IncidentRef; widgets: Array<{ widgetId, title, type, builtAt }> }>
  totals: { triggered: number; widgets: number } // beyond the 50 shown
}
IncidentRef { id, number, displayId, title, status, severity, createdAt }
```

`GET /o/:slug/resources?key=<entityKey, URL-encoded>` (key URL-encoded). 400 when `parseEntityKey` fails.

## 6. Routes

Web: `?org=1&slug=<slug>&tab=resources&resource=<key>`. Edge destination `{ page: 'resources', query: { resource } }`.

## 7. Cross-highlight state

`CanvasPanel` component state `highlightEntity: string | null`; cards render `data-entity` and
`wg-card--dimmed` when a highlight is set and the card's key differs (or is absent).
