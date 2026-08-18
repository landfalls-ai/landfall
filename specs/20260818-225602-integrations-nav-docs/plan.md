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
**Constraints**: Zero existing docs page URLs may change (FR-007); every new docs page needs BOTH a `nav.ts` entry and an `App.tsx` `ROUTES` entry or it silently prerenders as the homepage under the wrong URL (FR-008); the "Setup docs" link must never appear for a provider without a real `docsPath` (FR-013) — no dead links at any point during incremental rollout; the architecture page's per-integration table must not state a false trigger/agent-access status for any row (FR-014/FR-015)
**Scale/Scope**: 12 registered `IntegrationAdapter`s (`apps/core-api/src/integrations/integrations.service.ts`), 11 real + 1 test/demo fixture (`mock`, excluded from this feature's scope, see spec.md Assumptions); 9 existing docs pages under `apps/docs/src/pages/` + their `nav.ts` entries + their `App.tsx` `ROUTES` entries; 6 new docs pages to add (each needing all three: page component, `nav.ts` entry, `App.tsx` route)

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
  3. *Incident triggering*: **MOSTLY out of scope, corrected after senior review** — the plan
     originally cited `libs/triggers/src/types.ts`'s `TriggerSource` (`'datadog' | 'coralogix' |
     'grafana' | 'pagerduty'`) as authority for "which providers can trigger," concluding all six
     new providers were read/config-only. That was **the wrong enum**: `libs/contracts/src/
     trigger-events.ts`'s `TriggerSourceSchema` is the one that actually types
     `incident.triggered` (confirmed via `NormalizedTrigger.source`'s own import in
     `apps/core-api/src/triggers/triggers.types.ts`), and its own code comment explicitly warns
     against citing the other one. Under the correct enum, **Opsgenie already has a shipped
     trigger webhook** (`POST /triggers/opsgenie`, `apps/core-api/src/triggers/
     opsgenie-webhook.controller.ts`, feature 052) — so FR-014 requires Opsgenie's architecture-
     table row to say "Yes," not "read/config-only." Azure, GCP, Slack, and Teams and Telegram
     remain genuinely absent from `TriggerSourceSchema` and stay "No." This feature still does not
     *add* triggering for any of the six (Opsgenie's already existed) and does not split
     Opsgenie's guide into a dedicated `Triggering integrations` page (spec.md Assumptions records
     this as a deliberate, bounded deviation from gate 3's letter, alongside the pre-existing same
     deviation for PagerDuty — not a claim that gate 3 doesn't apply to either).
     The "separately tracked as story #320" claim in the plan's first draft was also wrong and is
     now corrected in spec.md: #320 is specifically the two-`TriggerSource`-vocabularies
     reconciliation (confirmed via `specs/052-opsgenie-webhook-ingest/spec.md` and
     `trigger-events.ts`'s own comment), a different problem from the broader
     bring-every-integration-to-parity backlog, which the constitution's own v1.2.0 Sync Impact
     Report records as real but does not assign an issue number to. Recorded plainly as untracked
     rather than misattributed.
  4. *"Integrations Architecture" page*: **The page already exists** (`/architecture/integrations`, added by the GitHub feature) — this plan does not create it, but FR-010 requires every new guide to link back to it (matching the established "each integration's own setup guide links back here for the shared parts" pattern already used by the architecture page's own text), FR-014 requires the architecture page's per-integration summary table to gain honest per-provider trigger rows (see point 3 above — not a blanket "read/config-only"), and FR-015 requires a new agent-access column/footnote so the table doesn't silently overstate what six config-only rows (plus the pre-existing PagerDuty row) actually get, given the page's own prose currently claims universal automatic agent access.

  **Rationale for scoping decision**: This feature's spec (User Stories 1–4) bounds itself to navigation grouping + `docsPath`/routing wiring + filling a documentation gap for existing, already-shipped integrations — it never proposes adding agent-read capability to any provider, and Opsgenie's triggering already shipped under a different feature (052) rather than being added by this one. Applying gate 2 in full, or retroactively splitting every dual-purpose provider's docs to satisfy gate 3's letter, would silently balloon the feature into "bring every integration to full parity," a different and much larger feature neither the spec nor monday.com's four source tasks scope for. Gates 1 and 4 are engaged and honored in full, including the screenshot requirement, the architecture-page cross-links/table update, and — after senior review — an honest (not optimistically-scoped) accounting of gate 3's actual state.

## Constitution Check (post-design re-check, after Phase 1)

Re-verified after `data-model.md`/`contracts/`/`quickstart.md`: no new gate is engaged by the
Phase 1 design that wasn't already addressed above. `groupIntegrations` stays pure/client-side
(no new service, no new authz surface); the `nav.ts`/adapter changes remain data-only. **PASS, no
new deviations.**

## Senior Design Review (constitution v1.3.0, 2026-08-18)

Reviewed by a more capable model (Opus) against real source, per the mandatory gate. **First pass:
NOT PASS — 6 must-fix findings**, all now fixed (see the corrected FR list, Assumptions, Source
Code block, and Constitution Check gate-3 text above, which carry the fixes inline rather than
duplicating them here):

1. **`apps/docs/src/App.tsx`'s `ROUTES` map is a second, hand-maintained routing table `nav.ts`
   does not drive** — omitted from the original plan entirely. A page in `nav.ts` but not in
   `ROUTES` silently prerenders as the homepage under the new URL/title/canonical, with a green
   build (`prerender.mjs`'s only check is "does the body contain an `<h1>`," which the homepage
   satisfies). **Fixed**: FR-008, added to Source Code, added to quickstart verification.
2. **Opsgenie already has a shipped incident-triggering path** (`POST /triggers/opsgenie`, feature
   052) — the original plan's "all six new providers are read/config-only" claim was false for
   Opsgenie specifically. **Fixed**: FR-014 now requires an honest "Yes" row for Opsgenie; spec.md
   Assumptions records the guide narrating both directions in one page rather than being split.
3. **Wrong `TriggerSource` enum cited** — the plan's gate-3 reasoning used
   `libs/triggers/src/types.ts`'s `TriggerSource`, a narrower, differently-scoped enum; the
   authoritative one for "does this provider's trigger reach `incident.triggered`" is
   `libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema`, whose own code comment warns
   against exactly this confusion. **Fixed**: all citations corrected (Constitution Check gate 3,
   spec.md US1 AC2/FR-014).
4. **Adapter count was wrong** — plan said "10 adapters," `12` are actually registered (11 real +
   `mock`), and the plan's own `2+3+6` arithmetic didn't sum to its stated total. **Fixed**:
   Technical Context, Scale/Scope, and every Success Criterion recount against the verified 12/11
   split; `mock`'s exclusion is now an explicit, named Assumption rather than an implicit gap.
5. **Prev/next navigation is array-order-based and section-blind** (`PrevNext.tsx`) —
   re-sectioning the two trigger-mechanism pages without also reordering them in the `PAGES` array
   would desynchronize the footer walk from the sidebar groups, the exact disorientation User
   Story 2 exists to fix. **Fixed**: FR-006 now requires reordering, not just re-sectioning;
   Source Code block states the target array position explicitly.
6. **"Story #320" was the wrong citation** for the deferred integration-compliance gap — #320 is
   specifically the two-`TriggerSource`-vocabulary reconciliation (confirmed via
   `specs/052-opsgenie-webhook-ingest/spec.md` and `trigger-events.ts`'s own comment), a narrower,
   different problem. **Fixed**: spec.md Assumptions now states plainly that the broader
   bring-every-integration-to-parity gap is real but currently untracked by issue number, rather
   than misattributing it.

**Should-fix findings, addressed** (not deferred): architecture-table agent-access column
(FR-015); the "App rail split" task's reinterpretation recorded as a named Assumption rather than
silently substituted; SC-004 restated against a route-list diff instead of overstating what
`gen-sitemap.mjs`'s floor check verifies (plus the floor itself raised, a real if small fix);
User Story 1 AC2 widened to name all five providers with existing trigger docs, not just two;
`ProviderDetail.tsx` corrected from "MODIFIED" to "UNCHANGED" (no code change needed there) with
`GitHubConnection.tsx` added as the real, already-shipped precedent; "view docs" wording corrected
to the actual shipped label, "Setup docs," throughout (nit N1, folded in while touching these
sections).

**Should-fix / nit findings, explicitly deferred with reason**: `CAP_LABEL`'s incomplete capability
labels (N2 — pre-existing, cosmetic, no FR depends on it, separate small fix); the constitution's
own v1.2.0 Sync Impact Report naming AWS as lacking a triggering path when it demonstrably has one
today (N5 — a constitution-content staleness issue, not something this feature's code or docs can
fix). Neither blocks or is touched by this feature's tasks.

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
├── ProviderDetail.tsx         # UNCHANGED — its docsPath link render (line 107) is already unconditional; AWS/Datadog/PagerDuty/new-six start showing it purely because their adapters gain docsPath (data-only fix, no code here)
├── GitHubConnection.tsx       # REFERENCE ONLY, not modified — already renders its own docsPath + a /triggering/github link; the precedent User Story 1 AC2 points to for other trigger-documented providers
├── integrationGroups.ts       # NEW — pure fn: Provider[] -> named capability-shape groups (context-source / paging / chat / source-control); mock adapter naturally lands in 'chat', explicitly untested/uncounted as "real"
└── integrationGroups.test.ts  # NEW — unit coverage for the grouping fn incl. multi-capability providers (PagerDuty) and the "every provider appears somewhere" invariant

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
├── nav.ts                     # MODIFIED — CloudwatchAlerts/AlertWebhooks entries change section AND move array position (FR-006) to sit adjacent to /triggering/github; 6 new entries added, positioned within the Integrations run (not appended); EXPECTED_MIN-adjacent note: see scripts/gen-sitemap.mjs below
├── App.tsx                    # MODIFIED — 6 new ROUTES entries (FR-008) — the hardcoded routing map nav.ts does NOT drive; missing this silently prerenders the homepage under the new URL
├── pages/DocsIndex.tsx         # MODIFIED — new cards for the six new guides; drive-by fix: also add the pre-existing, still-missing /triggering/github card (N4) while touching this file for consistency
├── pages/architecture/Integrations.tsx  # MODIFIED — per-integration summary table gains 6 new rows with honest per-provider trigger status (FR-014, Opsgenie = Yes) plus a new agent-access column/footnote (FR-015)
└── pages/integrations/
    ├── Azure.tsx               # NEW
    ├── Gcp.tsx                  # NEW
    ├── Opsgenie.tsx              # NEW — narrates both its config/read connection AND its already-shipped POST /triggers/opsgenie webhook in one page (PagerDuty's existing pattern), not split into two pages
    ├── Slack.tsx                 # NEW
    ├── Teams.tsx                  # NEW
    └── Telegram.tsx                # NEW

apps/docs/scripts/gen-sitemap.mjs
                                 # MODIFIED — EXPECTED_MIN raised from 12 to 21 (15 real pages today, the constant was already stale/unmaintained per the GitHub feature's 3 additions; +6 from this feature = 21). One-line mechanical fix, not a new mechanism.
```

**Structure Decision**: Existing `apps/web` (React SPA) + `apps/docs` (React SPA) + `libs/integrations`
(shared TypeScript library) — no new app or service. This feature only adds files inside the
existing `features/integrations` (web) and `pages/integrations` (docs) directories, following the
established per-feature/per-page file pattern already in both, and reuses `nav.ts`'s existing
`'Triggering integrations'`/`'Architecture'` sections rather than adding new ones.

## Implementation Status (2026-08-18)

**CODE COMPLETE, 28/30 tasks done.** All four user stories shipped on branch
`20260818-225602-integrations-nav-docs` (worktree: main checkout, detached from `origin/dev`).
Verified: `apps/web` 42/42 suites / 257/257 tests (9 new, `integrationGroups.test.ts`); `libs/integrations`
16/16 suites / 105/105 tests, unaffected by the 9 adapters' one-line `docsPath` additions; clean `tsc`
for `web`/`docs`/`integrations`; clean `docs` build — prerender wrote 21/21 routes, `gen-sitemap.mjs`
wrote 21/21 URLs. Directly re-verified the exact M1 failure mode is fixed: grepped each new page's
prerendered output for its own `<h1>` (not the homepage's) — all six pass — and confirmed
`nav.ts`'s 21 paths and `App.tsx`'s 21 `ROUTES` keys are byte-identical sets (T030). Confirmed via
the prerendered `cloudwatch-alerts` page's JSON-LD breadcrumb and `prevnext` nav that it now sits
under "Triggering integrations" with GitHub/alert-webhooks as its array neighbors, not crossing
back into "Integrations" (the specific M5 failure this feature exists to fix).

Honest gaps, recorded rather than glossed over — same class as the Grandbo and GitHub-integration
features' own recorded gaps:
- **T020 (screenshot capture)**: needs a real configured dev/staging org per provider (Azure, GCP,
  Opsgenie, Slack, Teams, Telegram); not done this pass. All six guides ship with real `<figure>`
  markup and clearly-labeled placeholder `src`/`alt` text ("Placeholder... Real screenshot
  pending") rather than fabricated or omitted imagery.
- **T029 (live quickstart.md walkthrough)**: not run against an actual running dev server/browser
  session. Substituted with equivalent build-time verification (prerendered HTML inspection,
  route-set diff, JSON-LD breadcrumb/prevnext inspection) covering every claim quickstart.md makes
  except the literal in-app grouping UI and provider-detail "Setup docs" link, which are verified
  by `integrationGroups.test.ts` + a direct read of `ProviderDetail.tsx`'s existing render logic
  rather than a live click-through.

## Complexity Tracking

> No unjustified Constitution Check violations. The four scoping decisions above are recorded
> deviations from a *literal, maximal* reading of the v1.2.0 Integration Requirements gate, not
> deviations from a Core Principle — each is justified inline in the Constitution Check section
> rather than in this table, per the same pattern the v1.2.0 Sync Impact Report itself used for
> the pre-existing AWS/Azure/GCP/Slack/Teams/Telegram triggering gap.
