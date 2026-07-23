# Tasks: Org Dashboard & UX (019)

## 019a — dashboard shell + routing + theme (next)
- [x] T001 web dashboard shell: org-home route (not straight to an incident) + tab nav (Overview / Incidents & War Rooms / Postmortems / Integrations / Settings), per the in-project design
- [x] T002 OS-inherited light/dark theme: CSS variables driven by `prefers-color-scheme` + a manual toggle (data-theme override), applied SPA-wide
- [x] T003 extract palette/typography/layout tokens from `Landfall demo build and fixes/` + `DESIGN_PROMPT.md`

## 019b — operational metrics core (THIS increment)
- [x] T004 Scaffold libs/org-metrics (jest lib) + @landfall/org-metrics path
- [x] T005 types.ts — MetricEvent, IncidentTimeline, IncidentMetrics, OrgMetrics, StatusClassification (+ DEFAULT_RESOLVED_STATUSES)
- [x] T006 metrics.ts — pure computeIncidentMetrics (TTA/TTR) + computeOrgMetrics (MTTA/MTTR means, open/resolved counts, by-severity, by-status); status values NOT normalized; negative durations dropped; empty org → null means
- [x] T007 test/metrics.spec.ts — 8 tests (TTA/TTR, open incident, immediate-resolve, no-normalization, custom classification, negative-duration, org rollup, empty org)
- [x] T008 core-api read-only projection endpoint: GET /o/:slug/metrics → OrgMetrics folded from the incident timelines (feeds each incident's events to computeOrgMetrics); admin/member-gated, tenant-scoped
- [x] T009 booted integration test: seed a couple of incidents → GET /o/:slug/metrics returns expected counts + non-null MTTR/MTTA

## 019c — explorer + seeded data + onboarding
- [x] T010 incidents/war-rooms explorer (web): GET /o/:slug/incidents list endpoint + dashboard explorer tab (drill-in to war room). Booted test. [019c-1]
- [x] T011 seed demo incidents on org creation via @landfall/simulation buildDemoIncidents (config-gated SEED_DEMO_INCIDENTS); onboarding lands in the populated dashboard. Booted tests. [019c-2]

## 019d — Integrations tab + health freshness
- [x] T012 Integrations tab in the dashboard nav (summary of configured providers + Open Integrations link) [019d]
- [x] T013 per-integration health freshness (record lastHealthStatus/At on check; never/fresh/stale) + dashboard staleness flag + Re-check [019d]

## Follow-up (carried from 018)
- [ ] T014 durable VAULT-backed ConfigStore (non-secrets→Postgres RLS; secret VALUES→External Secrets/Vault; never a plaintext DB column)
