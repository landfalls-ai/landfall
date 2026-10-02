# Tasks: Demo sandbox v1

## Track B (backend), branch `20261002-124029-practice-rooms`

- [x] B1 Library: card fields (level, kind, alertSource, available, guided, guidedSteps), `alert()`, `catalog.ts` with all fourteen cards and `GENERAL_EXPLANATION`, `index.ts`, root export; `one-bad-value` wrapper over the web-edge engine with a per-run bucket; cascade cleanup releases addresses; truth-table tests for both scenarios with a fake IO
- [x] B2 Scoped connection (R1 to R3): `scope_incident_id`, `ConfigStore.listScoped`, resolver, plugin registry, signals service, live scope, callers; resolver spec
- [x] B3 Migration `0069_practice_runs` + Prisma; config (`PRACTICE_ENABLED`, `PRACTICE_MAX_CONCURRENT`, `PRACTICE_ENGINE_ENDPOINT_URL`)
- [x] B4 `TriggersService.ingestPractice`; `IntegrationsService.configure` scope option that skips the bus publish
- [x] B5 `apps/core-api/src/practice/`: module, runs service (async start, end, hints), engine service, tick job, controller per `contracts/rest.md`; registered in app and worker modules; job registry spec updated
- [x] B6 Containment: resolved email, comms simulated, `similar()`, list fold `synthetic`, server-only event types, the three 036 readers narrowed, 036 seed skipped when practice is on
- [x] B7 Tests: lifecycle service spec, containment specs, member cannot post `demo.marked`; typecheck and unit suites green

## Track W (web), branch `20261002-practice-rooms-web`

- [x] W1 Host seam `incidentsExtra` in `libs/org-ui` + render on the Incidents tab; Edge leaves it unset
- [x] W2 `apps/web/src/features/practice/`: api client, `PracticeDemoButton`, `PracticeCatalogDialog` (explanation, cards by level, filters, start, progress, links and env block)
- [x] W3 `PracticeGuideCard` in the room (briefing, guided steps, hints, sandbox, agent link, vitals, debrief, End)
- [x] W4 Demo pill on incident rows; in-progress banner on the Incidents page
- [x] W5 Tests: component tests and a Playwright flow with a stubbed API

## Integration

- [x] I1 Merge track W into track B; typecheck
- [x] I2 Local run against LocalStack: start, fix, recover, debrief, end (see verification/README.md; the hard scenario ran through the engine smoke, not the product path)
- [ ] I3 PRs; deploy after 2026-10-04 with `PRACTICE_ENABLED=landfall`
