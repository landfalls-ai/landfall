# Quickstart: verifying this feature

## App-side grouping (User Story 1)

1. `pnpm nx serve core-api` + `pnpm nx serve web` (or the existing dev workflow).
2. Sign in to an org with a few integrations configured, open the Integrations tab.
3. Confirm providers now render under labeled groups (Context sources / Paging & on-call / Chat /
   Source control) instead of one flat grid, and that a provider still opens its normal detail
   panel on click.
4. `pnpm nx test web --testFile=integrationGroups` (or the monorepo's equivalent unit-test
   invocation) for the grouping function's own coverage.

## docsPath wiring (User Story 3) + new guides (User Story 4)

1. In the same Integrations tab, open AWS, Datadog, PagerDuty — confirm each now shows a "view
   docs" link (previously silently absent).
2. Open Azure, GCP, Opsgenie, Slack, Teams, Telegram — confirm each also shows a "Setup docs" link
   once its guide is written.
3. `pnpm nx build docs` (or `apps/docs`'s build target) — confirms the site builds and
   `scripts/gen-sitemap.mjs`'s route-count floor (raised to 21) still passes.
4. Visit each new `/integrations/<provider>` route locally and confirm: the page renders (**not**
   the homepage — this is the specific failure mode a missing `App.tsx` `ROUTES` entry produces,
   silently, with a green build), the sidebar highlights it under "Integrations," prev/next footer
   links to its actual neighbors within the Integrations run (not across a section boundary), and
   it links to `/architecture/integrations`.
5. Visit `/integrations/cloudwatch-alerts` and `/integrations/alert-webhooks` and confirm their
   prev/next neighbors are now other `Triggering integrations` pages, not `Integrations` pages.

## Docs re-sectioning (User Story 2)

1. Visit the docs site locally, open the sidebar.
2. Confirm "CloudWatch alerts" and "Datadog & Coralogix alerts" now appear under "Triggering
   integrations" (alongside the existing GitHub triggering guide), not under "Integrations".
3. Confirm both pages' URLs are unchanged (`/integrations/cloudwatch-alerts`,
   `/integrations/alert-webhooks`) — only sidebar placement moved.

## Architecture page update (FR-013)

1. Visit `/architecture/integrations`, scroll to the per-integration summary table.
2. Confirm Azure, GCP, Opsgenie, Slack, Teams, Telegram now have rows, each honestly marked
   read/config-only (no fabricated "Yes" for triggering).

## Known gap

Real screenshot capture for the six new guides needs an actual configured dev/staging org per
provider (Azure, GCP, Opsgenie, Slack, Teams, Telegram) — not exercised by an automated test, the
same class of manual-verification gap the Grandbo and GitHub-integration features before this one
recorded rather than glossed over (see their plan.md files' own "Honest gaps" sections).
