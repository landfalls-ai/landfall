# Feature Specification: Org Dashboard & UX

**Branch**: `019-org-dashboard-ux` | **Created**: 2026-07-23 | **Status**: In progress (019b metrics core)
**Input**: See BRIEF.md. Landfall as the one-stop-shop organization war room — a fully-functional org
dashboard + reorganized onboarding, built to the design ALREADY in the project (`DESIGN_PROMPT.md` +
`Landfall demo build and fixes/`). On login the user lands in an explorable org home (seeded test
incidents/war rooms), sees MTTR/MTTA + war-room metrics, and reaches an Integrations tab (feature 018).
Light + dark theme defaulting from the OS.

## User Scenarios
### US1 — Org dashboard home (P1)
On login the user lands on an org dashboard (not a single incident) with operational metrics up top and
navigation to incidents/war rooms, postmortems, integrations, settings. **Acceptance**: a dashboard
route renders MTTR/MTTA + incident counts + severity mix from real projections; nav drills into a war
room and back.
### US2 — Operational metrics (P1, this increment 019b)
MTTR (mean time to resolve), MTTA (mean time to acknowledge), open/active counts, severity + status mix
— all computed from the event-sourced incident timeline (no new store). **Acceptance**: pure calculators
unit-tested; a read-only projection endpoint exposes the org rollup.
### US3 — Explorable seeded data (P2)
A new org has seeded test incidents/war rooms to explore on day one, via the existing sim/scenario
harness. **Acceptance**: onboarding lands in the dashboard with demo incidents present.
### US4 — Integrations tab (P2)
The dashboard surfaces feature 018's Integrations page as a tab. **Acceptance**: the tab lists providers
+ status and opens the wizard; per-integration health re-check + staleness surfacing.
### US5 — Theming (P1, part of 019a)
Light + dark theme defaulting from `prefers-color-scheme`, with a toggle, applied consistently.

## Requirements
- FR-001 (019b): a pure `@landfall/org-metrics` lib computing per-incident TTA/TTR + an org rollup
  (MTTA/MTTR means, open/resolved counts, by-severity, by-status) as read-only folds over the timeline.
  Status/severity values are NOT normalized — raw strings pass through; only "resolved-like" is
  classified via an overridable set.
- FR-002 (019b): a read-only core-api projection endpoint returning the org metrics rollup for a tenant.
- FR-003 (019a): the web dashboard shell + routing + OS-inherited light/dark theme with a toggle.
- FR-004 (019c): incidents/war-rooms explorer over existing endpoints + seeded demo data via the sim
  harness; reorganized onboarding lands here.
- FR-005 (019d): Integrations tab wiring + periodic health re-check + staleness surfacing (Azure/GCP
  secrets/keys expire — see 018h/018i).
- FR-006 (follow-up): durable VAULT-backed ConfigStore (non-secrets→Postgres RLS; secret VALUES→External
  Secrets/Vault; never a plaintext DB column) — carried from 018.

## Success Criteria
- SC-001 (019b): MTTA/MTTR + aggregate calculators unit-tested; empty org yields null means (no
  divide-by-zero); no telemetry/status normalization.
- SC-002: the dashboard renders real metrics + drills into a war room and back; theme follows the OS.
- SC-003: a newly onboarded org has explorable seeded incidents/war rooms.

## Assumptions
- Frontend-heavy over existing core-api endpoints (incidents timeline, dashboards, edge presence,
  postmortem, comms). Read-only projections only — no new write paths. Design palette/typography/layout
  extracted from the in-project assets. Tenant-scoped; event store is the single source of truth.
