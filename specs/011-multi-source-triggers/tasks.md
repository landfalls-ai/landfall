# Tasks: Multi-Source Triggers (011) — LAST backlog feature
MVP = US1 (normalize). Gate = triggers lib spec + typecheck.
## Phase 1: Setup
- [x] T001 Scaffold `libs/triggers`; add `@landfall/triggers` to tsconfig.base.json.
## Phase 2: Foundational (US1) 🎯 MVP
- [x] T002 `src/types.ts` (CanonicalTrigger, SimilarIncident, PageDraft) + `src/normalize.ts`
      (Datadog/Coralogix/Grafana mappers + dispatcher; unknown → throw).
- [x] T003 `src/similarity.ts` (findSimilarIncidents) + `src/page.ts` (buildPageDraft). Barrel index.
- [x] T004 [P] `test/triggers.spec.ts` — 3 providers normalize; unknown rejected; similarity ranking +
      empty; page draft has entity/severity/join link.
## Phase 3: US2/US3 — core-api
- [x] T005 `apps/core-api/src/triggers/*` — normalize + similar + page-draft endpoints; register module.
## Phase 4: Polish
- [x] T006 [P] Docs: real provider/paging adapters are creds-gated follow-ups; loop completes after this.
## Gate: `pnpm nx run triggers:test` + `pnpm nx run-many -t typecheck`.
