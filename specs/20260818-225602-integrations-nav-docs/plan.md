# Implementation Plan: Integrations — data-source vs trigger navigation + docs linking

**Branch**: `20260818-225602-integrations-nav-docs` | **Date**: 2026-08-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260818-225602-integrations-nav-docs/spec.md`

## Summary

Group the app's Integrations area by each provider's existing `Capability` shape (no new field;
revised from an earlier "Data source"/"Trigger" binary — see spec.md's Revision Note, since no
`Capability` value means "can trigger" and most trigger setup isn't a `Provider` row at all), move
the two pre-existing trigger-mechanism docs pages (CloudWatch alerts, Datadog/Coralogix alert
webhooks) into the docs site's already-existing `'Triggering integrations'` section, wire the
already-built `docsPath` → "view docs" link mechanism onto the three adapters that have it missing
despite already having published guides (AWS, Datadog, PagerDuty), and write the six still-missing
setup guides (Azure, GCP, Opsgenie, Slack, Teams, Telegram) following the existing AWS/Coralogix
page pattern (including the required screenshot walkthrough and a link back to
`/architecture/integrations`), wiring their `docsPath` too. Presentation-layer + content only — no
schema, API, or `Capability`/`IntegrationAdapter` type change.

## Technical Context

**Language/Version**: TypeScript (monorepo-wide), React 18 (Vite) for both `apps/web` and `apps/docs`
**Primary Dependencies**: React Router (docs site routing derives from `nav.ts`), existing `libs/integrations` adapter/registry framework, no new dependency
**Storage**: N/A — no persisted data changes; `docsPath` is a static string on each adapter, already a first-class field
**Testing**: Vitest (unit) for `apps/web` and `libs/integrations`; the existing throwaway Vite-SSR composed-render smoke pattern (see `[[web-ssr-smoke-render]]` precedent, PR #1943) available if a jsdom-free rendering check of the regrouped Integrations panel is useful; `apps/docs` has no existing automated test suite beyond its build + the sitemap generator script, so verification there is build + manual route/sitemap diff
**Target Platform**: Web (both apps are Vite SPAs deployed to Vercel)
**Project Type**: Web application (existing `apps/web` + `apps/docs` monorepo apps — no new project)
**Performance Goals**: N/A — static grouping of an already-small list (10 providers today); no measurable perf target beyond "no regression"
**Constraints**: Zero existing docs page URLs may change (FR-008); the "view docs" link must never appear for a provider without a real `docsPath` (FR-013) — no dead links at any point during incremental rollout
**Scale/Scope**: 10 existing `IntegrationAdapter`s in `libs/integrations/src`, 9 existing docs pages in `apps/docs/src/pages/integrations/` + `nav.ts` entries, 6 new docs pages to add

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure; reuses the existing adapter/registry/`docsPath` mechanism and the existing docs-page/`nav.ts` registry pattern exactly as built for AWS/Coralogix.
- **II. Security & Multi-Tenant Isolation** — PASS / N/A. No new authz surface; grouping is a client-side presentation change over data the UI already receives (capabilities), and docs pages are public/unauthenticated by design already.
- **III. Scale & Statelessness** — PASS / N/A. Purely static/presentational; no new state, no new service.
- **IV. Event-Sourced Truth & Auditability** — N/A. No incident-timeline or audit-relevant state is touched.
- **V. Human-in-the-Loop** — N/A. No state-changing action is introduced; this is read-only navigation and documentation.
- **VI. Monorepo & Framework Discipline** — PASS. Changes live entirely inside the existing `apps/web`, `apps/docs`, and `libs/integrations` — no new service, no new framework.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS, this plan is that process. Unit coverage added per task (see tasks.md) for the new grouping logic and the docsPath wiring; docs-site changes verified by build + the existing `scripts/gen-sitemap.mjs`.
- **Integration requirements (v1.2.0, four-part gate)** — see explicit scoping note below; **NOT fully triggered** by this feature (it documents/links existing integrations rather than adding new ones), with justification recorded rather than silently skipped. **Corrected from an earlier draft of this plan**, which was written against a stale read of `apps/docs`: `dev` had already moved past that state by the time planning happened (the concurrently-merged GitHub source-control integration feature, #1951/#1953, already built the `'Triggering integrations'` section and the `/architecture/integrations` page this gate calls for — verified fresh against current `nav.ts` and `apps/docs/src/pages/architecture/Integrations.tsx`, not assumed from the earlier read):
  1. *Dedicated setup documentation with visual walkthrough*: **APPLIES** to the six new guides (Azure, GCP, Opsgenie, Slack, Teams, Telegram) added by User Story 4 — each MUST include an annotated-screenshot walkthrough of its connection flow, matching the AWS/Coralogix precedent, not text alone. Carried as FR-009/FR-010 in spec.md; task-level detail in tasks.md.
  2. *Dynamic agent access via the signal/plugin catalog*: **OUT OF SCOPE.** This feature adds no new read/query capability to any adapter — the six providers already have whatever agent-access wiring they had before (docs and nav are additive, not a capability change). Nothing here requires or forecloses future dynamic-discovery work.
  3. *Incident triggering*: **OUT OF SCOPE, and explicitly a known, already-recorded gap** — constitution v1.2.0's own Sync Impact Report names Azure, Slack, Teams, and Telegram by name as integrations without an incident-triggering path today, tracked separately as story #320, "not blocked on or by" the v1.2.0 amendment. Verified directly against source: `libs/triggers/src/types.ts`'s `TriggerSource` union is `'datadog' | 'coralogix' | 'grafana' | 'pagerduty'` only — GCP and Opsgenie are absent too (Opsgenie carries the `paging` capability like PagerDuty but has no `TriggerSource` entry and is absent from `/architecture/integrations`'s own per-integration table, so "paging-capable" and "can open an incident" are not the same thing in this codebase today). This feature does not add or claim incident-triggering for any of the six; it only documents and links what already exists (a config/read connection).
  4. *"Integrations Architecture" page*: **The page already exists** (`/architecture/integrations`, added by the GitHub feature) — this plan does not create it, but FR-009 requires every new guide to link back to it (matching the established "each integration's own setup guide links back here for the shared parts" pattern already used by the architecture page's own text), and FR-013 requires the architecture page's per-integration summary table to gain honest rows for the six new providers (read/config-only, not "Yes" for triggering) rather than silently omitting them from a table that otherwise claims to summarize every integration.

  **Rationale for scoping decision**: This feature's spec (User Stories 1–4) bounds itself to navigation grouping + `docsPath` wiring + filling a documentation gap for existing, already-shipped integrations — it never proposes adding agent-read or incident-triggering capability to any provider. Applying gate 2/3 in full would silently balloon the feature into "bring six integrations to full parity," a different and much larger feature neither the spec nor monday.com's four source tasks scope for. Gates 1 and 4 are engaged and honored in full, including the screenshot requirement and the architecture-page cross-links/table update.

## Constitution Check (post-design re-check, after Phase 1)

Re-verified after `data-model.md`/`contracts/`/`quickstart.md`: no new gate is engaged by the
Phase 1 design that wasn't already addressed above. `groupIntegrations` stays pure/client-side
(no new service, no new authz surface); the `nav.ts`/adapter changes remain data-only. **PASS, no
new deviations.**

## Project Structure

### Documentation (this feature)

```text
specs/20260818-225602-integrations-nav-docs/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (grouping contract only — no network API changes)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/web/src/features/integrations/
├── IntegrationsPanel.tsx      # MODIFIED — group CatalogCards by capability shape instead of one flat grid
├── ProviderDetail.tsx         # MODIFIED — AWS/Datadog/PagerDuty/new-six start rendering the existing docsPath link
├── integrationGroups.ts       # NEW — pure fn: Provider[] -> named capability-shape groups (source-context / paging / chat / source-control)
└── integrationGroups.test.ts  # NEW — unit coverage for the grouping fn incl. multi-capability providers (PagerDuty)

libs/integrations/src/
├── aws-adapter.ts             # MODIFIED — add docsPath = 'integrations/aws'
├── datadog-adapter.ts         # MODIFIED — add docsPath = 'integrations/datadog'
├── pagerduty-adapter.ts       # MODIFIED — add docsPath = 'integrations/pagerduty'
├── azure-adapter.ts           # MODIFIED — add docsPath = 'integrations/azure'
├── gcp-adapter.ts             # MODIFIED — add docsPath = 'integrations/gcp'
├── opsgenie-adapter.ts        # MODIFIED — add docsPath = 'integrations/opsgenie'
├── slack-adapter.ts           # MODIFIED — add docsPath = 'integrations/slack'
├── teams-adapter.ts           # MODIFIED — add docsPath = 'integrations/teams'
└── telegram-adapter.ts        # MODIFIED — add docsPath = 'integrations/telegram'

apps/docs/src/
├── nav.ts                     # MODIFIED — CloudwatchAlerts/AlertWebhooks entries change section: 'Integrations' -> 'Triggering integrations'; 6 new entries added under 'Integrations'
├── pages/DocsIndex.tsx         # MODIFIED — new cards for the six new guides
├── pages/architecture/Integrations.tsx  # MODIFIED — per-integration summary table gains 6 honest new rows (FR-013)
└── pages/integrations/
    ├── Azure.tsx               # NEW
    ├── Gcp.tsx                  # NEW
    ├── Opsgenie.tsx              # NEW
    ├── Slack.tsx                 # NEW
    ├── Teams.tsx                  # NEW
    └── Telegram.tsx                # NEW
```

**Structure Decision**: Existing `apps/web` (React SPA) + `apps/docs` (React SPA) + `libs/integrations`
(shared TypeScript library) — no new app or service. This feature only adds files inside the
existing `features/integrations` (web) and `pages/integrations` (docs) directories, following the
established per-feature/per-page file pattern already in both, and reuses `nav.ts`'s existing
`'Triggering integrations'`/`'Architecture'` sections rather than adding new ones.

## Complexity Tracking

> No unjustified Constitution Check violations. The four scoping decisions above are recorded
> deviations from a *literal, maximal* reading of the v1.2.0 Integration Requirements gate, not
> deviations from a Core Principle — each is justified inline in the Constitution Check section
> rather than in this table, per the same pattern the v1.2.0 Sync Impact Report itself used for
> the pre-existing AWS/Azure/GCP/Slack/Teams/Telegram triggering gap.
