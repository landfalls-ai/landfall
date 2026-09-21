# Implementation Plan: Resource identity on every widget

**Branch**: `20260921-112107-widget-resource-identity` | **Date**: 2026-09-21 | **Spec**: [spec.md](spec.md)

## Summary

One `EntityRef` in `libs/contracts` (open kind vocabulary, canonical key) replaces the three
incompatible shapes; `WidgetBuildService` derives a widget's entity from its read with published
rules and stamps it (plus a flat `entityKey`) on the build record and render provenance; triggers
write the full entity (relations included) and the signal scope stops flattening kinds; a title
placeholder never gets a key; a partial expression index on `payload->>'entityKey'` read by
`$queryRaw` makes `GET /o/:slug/resources?key=` a handful of indexed queries; a Resources org tab
renders the page in both hosts; the info view shows an entity chip that links to it and, on hover,
dims unrelated cards.

## Technical Context

TypeScript/React/NestJS as before. **Storage**: one migration (`0068`, partial expression index; no
table). **Testing**: Jest across contracts, core-api, warroom-ui, org-ui; Playwright.
**Constraints**: `libs/warroom-ui` cannot import `libs/org-ui` (the chip lives in warroom-ui's `ds`);
`libs/triggers` must stay free of NestJS; `libs/signals` `EntityKind` widening must not break the
watcher's `monitoredForEntity`. **Scope**: fifty incidents per section, 500 rows per query.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No dependency; a Postgres expression index and Prisma Json filters (research R3), not a search engine. |
| II. Security & tenant isolation | PASS | New route under the incidents controller's guards; queries inside `withTenant` (RLS on `timeline_events`, `schema.prisma:1025`); the key is validated by `parseEntityKey` + `EntityRefSchema`; the migration adds an index only. |
| III. Stateless & N-up safe | PASS | No background work; derivation is pure and runs in the request that builds the widget. |
| IV. Event-sourced truth & provenance | PASS | No new event type; `entity`/`entityKey` are derived fields on existing events (a projection written alongside the fact it derives from); the page reads only recorded events; provenance gains the entity the read was about. |
| V. Suggest only | PASS | Read-only feature. |
| VI. Monorepo & NestJS | PASS | `libs/contracts`, `libs/signals`, `libs/triggers`, `libs/edge-consolidation`, `apps/core-api`, `libs/warroom-ui`, `libs/org-ui`, `apps/web`, `apps/edge`. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/`; unit tests per rule and per boundary (research R7); Playwright walkthrough. |

**Integration Definition of Done**: not applicable (no integration added).

**Mandatory senior design review**: run 2026-09-21 against `234ce556`, 13 findings, all folded in (research.md "Senior design review").

## Source Code

```text
libs/contracts/src/entity.ts                          NEW  EntityRefSchema, ENTITY_KINDS, entityKey, parseEntityKey
libs/contracts/src/trigger-events.ts                  EventEntityRefSchema = EntityRefSchema; incident.triggered entity optional
libs/contracts/src/dto/widget-detail.ts               +entity?
libs/contracts/src/dto/resources.ts                   NEW  ResourcePageViewSchema
libs/contracts/test/entity.spec.ts                    NEW
libs/signals/src/model/entity.ts                      EntityKind open; EntityRef = contracts shape
libs/triggers/src/provider.ts                         EntityRef = contracts type alias (resolveEntity stays non-null)
apps/core-api/src/architecture-map/postgres-architecture-map-store.ts  +findElementByKeys(tenantId, keys[])
apps/core-api/src/triggers/providers/shared.ts        resolveEntityFromHints marks derivedFrom title
apps/core-api/src/triggers/triggers.service.ts        writes full entity + entityKey (not for title placeholders)
apps/core-api/src/signals/signals.service.ts          coerceEntityKind removed
apps/core-api/src/incidents/incident-events.ts        readEntity via EntityRefSchema (label/relations kept)
apps/core-api/src/dashboards/widget-entity.ts         NEW  deriveWidgetEntity + spec
apps/core-api/src/dashboards/live-resource-catalog.ts +entityForCatalogKey
apps/core-api/src/dashboards/widget-build.service.ts  stamps entity + entityKey on validated, entity on provenance
apps/core-api/src/dashboards/widget-detail.ts         +entity
apps/core-api/src/resources/resources.{module,controller,service}.ts  NEW  GET /o/:slug/resources?key= via $queryRaw (+ spec)
apps/core-api/src/app.module.ts                       register ResourcesModule
libs/persistence/prisma/migrations/0068_timeline_entity_key/migration.sql  NEW
libs/edge-consolidation/src/events.ts                 edge.widget optional entity (validated)
libs/simulation/src/scenarios/*.ts                    real kinds instead of unknown
libs/warroom-ui/src/ds/EntityChip.tsx (+test)         NEW
libs/warroom-ui/src/host.ts                           WarRoomRoutes.resources? 
libs/warroom-ui/src/widgets/types.ts                  +WidgetVM.entity
libs/warroom-ui/src/widgets/projectWidgets.ts         provenance.entity → entity
libs/warroom-ui/src/widgets/projectEdgeWidgets.ts     payload.entity → entity
libs/warroom-ui/src/widgets/WidgetInfoPanel.tsx       chip / "no single entity"; onEntityHover
libs/warroom-ui/src/widgets/WidgetCard.tsx            data-entity, wg-card--dimmed
libs/warroom-ui/src/warroom/CanvasPanel.tsx           highlightEntity state
libs/org-ui/src/host.ts                               OrgRoutes.resources
libs/org-ui/src/api/resources.ts                      NEW
libs/org-ui/src/features/resources/ResourcePage.tsx   NEW (+ css)
libs/org-ui/src/pages/OrgDashboardPage.tsx            tab 'resources'; alert entity chip
apps/web/src/app/routes.ts, apps/web/src/app/warroomUiHost.ts, apps/web/src/shell/AppRail.tsx, apps/web/src/shell/railSection.ts
apps/edge/src/panel/ui/navigation.ts, org-host.ts, App.tsx (ORG_TAB/ORG_PAGES)
apps/web/test/e2e/widget-resource.e2e.ts              NEW
apps/docs/src/pages/reference/Widgets.tsx             paragraph
```

## Phases

A contracts + signals/triggers unification (+ tests). B derivation + stamping + detail (+ tests).
C migration + resources read + org page + routes in both hosts. D chip, dimming, incident-list chip.
E Playwright, docs, verification, PR.

## Complexity Tracking

None.
