# Phase 0 Research: Integrations — data-source vs trigger navigation + docs linking

## R1: What does `nav.ts` actually look like today, and does it already solve part of this?

**Decision**: Reuse the existing `'Triggering integrations'` and `'Architecture'` sections rather
than inventing a new "Data source"/"Trigger" taxonomy.

**Finding (verified by reading `apps/docs/src/nav.ts` at current `origin/dev` HEAD, not assumed)**:
An earlier draft of this spec/plan was written against a stale read of `nav.ts` — the file at the
start of this session's exploration had a single `'Integrations'` section and 9 pages. Between
that read and planning, the GitHub source-control integration feature (PRs #1951/#1953,
`feat(github-integration)`) merged into `dev` and already added:
- `DocPage['section']` now includes `'Triggering integrations'` and `'Architecture'` (was just
  `'Get started' | 'Integrations' | 'Reference' | 'Legal'`).
- `/integrations/github` (section `'Integrations'`) — the read/connect guide.
- `/triggering/github` (section `'Triggering integrations'`) — the incident-triggering guide, a
  **separate page** from the connect guide (GitHub's dual-purpose nature is handled by splitting
  into two pages under two sections, not by one page listed in two places).
- `/architecture/integrations` (section `'Architecture'`) — one shared cross-integration page
  (`apps/docs/src/pages/architecture/Integrations.tsx`) describing the connector framework,
  dynamic agent access, and the incident-triggering pipeline, with a per-integration summary table
  (currently AWS, Datadog, Coralogix, PagerDuty, GitHub — 5 of the app's 10 real adapters).

**Rationale**: Building a second, parallel "Data source"/"Trigger" section pair when
`'Triggering integrations'`/`'Architecture'` already exist and already carry real content would
fragment the docs taxonomy into two competing schemes for the same concept. The existing scheme is
also more precise: it distinguishes *pages*, not *providers*, which matters because trigger setup
for CloudWatch/Datadog/Coralogix isn't tied to a `Provider` row at all (see R3).

**Alternatives considered**:
- Inventing `'Data source'` / `'Trigger'` sections (the original plan) — rejected: duplicates
  `'Triggering integrations'`'s purpose and would leave two different section names meaning
  overlapping things.
- Splitting Datadog/PagerDuty into two pages each, matching GitHub's pattern exactly — considered
  for consistency, but rejected as out of scope: it's a larger content restructuring not asked for
  by any of the four source monday.com tasks, and the existing single-page treatment already
  clearly narrates both directions. Left as a natural follow-up, not blocked by this feature.

## R2: Which adapters have `docsPath` set today, and which docs pages already exist unlinked?

**Decision**: Wire `docsPath` on AWS, Datadog, PagerDuty (existing pages, missing the one-line
field) as User Story 3; write six new pages + wire their `docsPath` as User Story 4.

**Finding (fresh grep against `libs/integrations/src/*.ts` at current HEAD)**:
```
coralogix-adapter.ts:  docsPath = 'integrations/coralogix'   (already wired)
github-adapter.ts:     docsPath = 'integrations/github'      (already wired, from the concurrent GitHub feature)
aws-adapter.ts:        no docsPath        — but apps/docs/src/pages/integrations/Aws.tsx exists and is published
datadog-adapter.ts:    no docsPath        — but apps/docs/src/pages/integrations/Datadog.tsx exists and is published
pagerduty-adapter.ts:  no docsPath        — but apps/docs/src/pages/integrations/PagerDuty.tsx exists and is published
azure-adapter.ts:      no docsPath        — no docs page exists
gcp-adapter.ts:        no docsPath        — no docs page exists
opsgenie-adapter.ts:   no docsPath        — no docs page exists
slack-adapter.ts:      no docsPath        — no docs page exists
teams-adapter.ts:      no docsPath        — no docs page exists
telegram-adapter.ts:   no docsPath        — no docs page exists
```
Of 10 real adapters, 2 already have working links (Coralogix, GitHub — GitHub just landed same-day
via the concurrent feature). 3 have a published guide with no link (the User Story 3 bug fix). 6
have neither (User Story 4).

**Rationale**: The link mechanism (`ProviderDetail.tsx` renders `provider.docsPath && <a
href={`${DOCS_BASE}/${provider.docsPath}`}>`) is unconditional and already correct — nothing to
build here, only data to fill in.

## R3: What does "capability shape" mean for the app-side grouping, given no `Capability` means "trigger"?

**Decision**: Group providers in the app by what capability values actually mean: context-source
capabilities (`telemetry`, `cloud`, `source-control`) vs paging/on-call (`paging`, `oncall-read`)
vs `chat`. Do not attempt a "trigger" group of providers, since no capability encodes that.

**Finding (verified against `libs/integrations/src/types.ts` and `libs/triggers/src/types.ts`)**:
`Capability = 'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' | 'source-control'`. None
of these means "can open an incident." Separately, `TriggerSource = 'datadog' | 'coralogix' |
'grafana' | 'pagerduty'` — a completely different, narrower enum used by `libs/triggers`, not
exposed on `IntegrationAdapter`/`Provider` at all. Opsgenie has `capabilities = ['paging']` (same
as part of PagerDuty's set) but is **not** in `TriggerSource` and is **not** in the architecture
page's per-integration table — confirming "paging-capable" and "can trigger" are unrelated facts
in this codebase today, not two views of the same thing. Additionally, CloudWatch alerts and the
Datadog/Coralogix alert-webhooks docs pages describe a **generic webhook URL** a tenant points a
third-party alerting rule at — this isn't configured through any `Provider` row in
`IntegrationsPanel.tsx` at all, so there is no provider-level "this is a trigger" fact to group by
even if one wanted to.

**Rationale**: A "Trigger" provider-group built from real data would today contain nothing (no
`Capability` value maps to it), which would either be an empty, confusing section or would require
fabricating a categorization not backed by the adapter's own declared capabilities — exactly the
kind of manually-maintained, drift-prone list FR-002 explicitly rules out.

**Alternatives considered**: Adding a new `canTrigger: boolean` (or similar) field to
`IntegrationAdapter` — rejected as out of scope: it's a real, larger modeling change (deciding
what "can trigger" means per-provider, keeping it in sync with `libs/triggers`) that this
feature's spec never asked for and that would need its own review, not a side effect of a nav/docs
polish feature.

## R4: What does the existing AWS/Coralogix docs-page pattern actually require for a new guide?

**Decision**: New guides (Azure, GCP, Opsgenie, Slack, Teams, Telegram) follow the same structural
pattern: page component under `apps/docs/src/pages/integrations/`, a `nav.ts` entry (`path`,
`label`, `section: 'Integrations'`, `title`, `description`), a `DocsIndex.tsx` card, and — per
constitution gate #1 — real annotated screenshots via `<figure><img .../><figcaption>` (verified:
both `Aws.tsx` and `Coralogix.tsx` use this pattern with real `src="/images/<provider>/..."`
assets, not placeholder text).

**Finding**: Neither `Aws.tsx`, `Datadog.tsx`, nor `PagerDuty.tsx` currently link to
`/architecture/integrations` (grepped, zero matches) — that page is new enough (same-day) that
even the existing guides haven't been retrofitted with the cross-link yet. This feature's new
guides will be the first to include it, and User Story 3's AWS/Datadog/PagerDuty docsPath fix does
**not** additionally require retrofitting those three pages with an architecture cross-link — that
would be scope creep beyond "wire the missing link field" and is left as a natural, low-priority
follow-up rather than folded in silently.

**Rationale**: Matches constitution gate #4's own language ("each integration's own setup guide
links back here for the shared parts") for genuinely new documentation (User Story 4), without
retroactively rewriting three already-published, already-correct pages as an unscoped side effect.

## R5: Screenshot assets for the six new guides

**Decision**: New guides need real product screenshots (per gate #1); this plan does not invent
UI that doesn't exist. Screenshot capture is a task-level activity (see tasks.md), following the
existing `/images/<provider>/*.jpg` convention (`public/images/aws/...`,
`public/images/coralogix/...` in `apps/docs`).

**Finding**: Confirmed the config wizard UI these screenshots would show (`ProviderDetail.tsx`'s
schema-driven form) is generic and already renders correctly for Azure/GCP/Opsgenie/Slack/Teams/
Telegram today (their `configSchema` fields already exist in each adapter) — so screenshot capture
is mechanical (configure each provider once in a dev/staging org, capture the wizard + the
resulting "Configured" state), not blocked on any other change in this feature.

## R6: Testing approach

**Decision**: Unit-test the new grouping function (`integrationGroups.ts`) directly — pure
function, no rendering needed. For the docs site, rely on the existing build (`vite build`) and
`gen-sitemap.mjs`'s route-count floor (already fails loudly on a shrunk sitemap — raise
`EXPECTED_MIN` to account for the 6 new pages, no other change needed since it already regexes
`nav.ts`'s `path:` literals directly and doesn't care about `section`).

**Finding**: `apps/docs` has no component-level test suite today (confirmed: no
`*.test.tsx`/`*.spec.tsx` under `apps/docs/src`) — verification there is build-clean + the sitemap
floor + manual/PR-description route-diff, matching how the existing AWS/Coralogix docs pages were
verified (PR #1051 "public docs site + Coralogix setup guide" and the AWS guide's own PR shipped
without a dedicated test suite). This feature does not introduce one, consistent with existing
practice, rather than unilaterally adding docs-site test infrastructure as a side effect.
