# Roadmap seed — 019 org-dashboard-ux

**Landfall as the one-stop-shop organization war room.** A fully-functional org dashboard + reorganized
onboarding, following the design ALREADY IN THE PROJECT (`DESIGN_PROMPT.md` + the mockups in
`Landfall demo build and fixes/` — `War Room.dc.html` etc.). Implement to that design; do not invent a
new visual language.

## When a user logs into their organization
- Land on an **org dashboard** (not straight into a single incident). It must let them **explore test
  incidents + test war rooms** (seeded demo data) so the product is explorable immediately.
- **Operational metrics up top**: **MTTR** (mean time to recover), **MTTA/MTTR-respond** (mean time to
  respond/acknowledge), plus war-room-related data (open/active incidents, severity mix, participants,
  recent activity). Computed from the event-sourced incident timeline (no new store).
- Then an **Integrations tab** (surfaces feature 018's integrations page) and other tabs as the design
  dictates (incidents/war rooms, postmortems, settings, …).

## Reorganize onboarding
- Rework the onboarding flows to land users in this dashboard with seeded test incidents/war rooms, so a
  new org has something to explore on day one. Follow the design's onboarding screens.

## UX + theming
- Organize the whole UI for best UX as a one-stop-shop war-room platform — deeply consider the
  information architecture (nav, dashboard cards, drill-down to a war room, back to org view).
- **Light + dark theme**, defaulting from the OS/computer state (`prefers-color-scheme`), with a toggle.
  Apply consistently across the SPA.

## Scope / approach
- Frontend-heavy (`apps/web`), reading existing core-api endpoints (incidents timeline, dashboards,
  edge presence/summary, postmortem, comms). Add read-only projection endpoints where a metric (MTTR/
  MTTA) isn't already derivable. Seed test incidents/war rooms via the existing sim/scenario harness.
- Follow the in-project design assets; extract palette/typography/layout from them.
- Gate: component/projection unit tests (MTTR/MTTA calculators are pure → jest) + typecheck; the visual
  polish is validated against the design mockups.

Depends on / surfaces: 018 (Integrations tab), 006 (presence in the war room), 008 (postmortems).
