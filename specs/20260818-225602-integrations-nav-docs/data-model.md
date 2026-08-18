# Phase 1 Data Model: Integrations — data-source vs trigger navigation + docs linking

No persisted schema changes. Two existing client-side/static entities are extended with data
(not new fields), plus one new pure derived view.

## Provider (existing, `apps/web/src/api/integrations.ts`)

Unchanged shape:

```ts
export interface Provider {
  id: string;
  name: string;
  capabilities: string[];
  configSchema: IntegrationConfigSchema;
  docsPath?: string;
  configured?: boolean;
  secretKeys?: string[];
  nonSecrets?: Record<string, unknown>;
  lastHealthStatus?: 'connected' | 'failed';
  healthFreshness?: string;
}
```

**Change**: no field added. `docsPath` goes from set on 2 of 10 real adapters (Coralogix, GitHub)
to set on all 10 (AWS/Datadog/PagerDuty wired as a bug fix; Azure/GCP/Opsgenie/Slack/Teams/
Telegram wired alongside their new guides).

## IntegrationGroup (new, derived — `apps/web/src/features/integrations/integrationGroups.ts`)

A pure, client-side derived view over `Provider[]`. Not persisted, not an API shape — computed on
every render from the same `providers` list `IntegrationsPanel` already has.

```ts
export type IntegrationGroupKey = 'context-source' | 'paging' | 'chat' | 'source-control';

export interface IntegrationGroup {
  key: IntegrationGroupKey;
  label: string;       // "Context sources", "Paging & on-call", "Chat", "Source control"
  providers: Provider[];
}

// groupIntegrations(providers: Provider[]): IntegrationGroup[]
```

**Mapping rule** (FR-001/FR-002/FR-003), derived from `Capability`, not a separate maintained list:

| Capability values present | Group(s) the provider appears in |
|---|---|
| `telemetry`, `cloud` | `context-source` |
| `source-control` | `context-source` |
| `paging`, `oncall-read` | `paging` |
| `chat` | `chat` |

A provider with multiple capabilities spanning groups (e.g. PagerDuty: `paging` + `oncall-read`,
both map to the same `paging` group so it appears once there) appears once per **distinct group**
its capabilities map to. **Corrected count** (senior review M4): 12 adapters are registered in
`apps/core-api/src/integrations/integrations.service.ts`, not 10 — 11 real + `mock`. No real
provider spans more than one group — verified exact capability arrays: AWS (`telemetry,cloud`),
Azure (`cloud`), GCP (`cloud`), Coralogix (`telemetry`), Datadog (`telemetry`), PagerDuty
(`paging,oncall-read`), Opsgenie (`paging`), Slack/Teams/Telegram (`chat`), GitHub
(`source-control`) — but the function must not assume this stays true, so a provider whose
capabilities map to two *different* groups appears in both, per FR-003's edge case. `mock`
(`capabilities: ['chat']`) is not filtered out by the app today and will render in the `chat`
group like any other `chat`-capable provider — that's pre-existing, unrelated behavior; this
feature does not add filtering for it, only excludes it from Success Criteria counts and docs
(spec.md Assumptions).

**Validation rule**: every provider MUST appear in at least one group (edge case in spec.md); a
capability value that maps to no known group is a defensive no-op today (none exist) but the
function logs nothing and simply omits that capability from grouping rather than crashing — the
provider still appears if it has at least one other, recognized capability, and if genuinely none
of its capabilities map anywhere it still surfaces in a `context-source` fallback bucket rather
than vanishing (documented in the function's own comment, tested).

## DocPage (existing, `apps/docs/src/nav.ts`)

Unchanged shape. Changes are data-only, but include **array position**, not just `section`
(senior review M5: prev/next is array-order-based and section-blind — see `research.md` R8).

**Target array order** (Get started pages unchanged; only the `Integrations` →
`Triggering integrations` run is affected):

```
Get started:              /, /getting-started, /claude-code                    (unchanged)
Integrations:              /integrations/aws
                            /integrations/azure                                 (NEW)
                            /integrations/gcp                                   (NEW)
                            /integrations/coralogix
                            /integrations/datadog
                            /integrations/pagerduty
                            /integrations/opsgenie                              (NEW)
                            /integrations/slack                                 (NEW)
                            /integrations/teams                                 (NEW)
                            /integrations/telegram                              (NEW)
                            /integrations/manager-connector
                            /integrations/github
Triggering integrations:   /integrations/cloudwatch-alerts     (MOVED here, section + position)
                            /integrations/alert-webhooks        (MOVED here, section + position)
                            /triggering/github
Architecture:               /architecture/integrations                          (unchanged)
Reference:                  /cli                                                (unchanged)
Legal:                      /privacy                                            (unchanged)
```

New/cloud providers (Azure, GCP) sit next to AWS; new paging provider (Opsgenie) sits next to
PagerDuty; new chat providers (Slack, Teams, Telegram) sit together — grouping thematically
similar entries within the section run, matching the existing organic (not strictly alphabetical)
ordering already present. `CloudWatch alerts`/`Datadog & Coralogix alerts` keep their existing
`path` (FR-007) — only `section` and array position change.

## App.tsx ROUTES registry (existing, `apps/docs/src/App.tsx`)

A second, separately-maintained `Record<string, () => React.ReactElement>` — found by senior
review (M1/R7), not part of the original design. Every path added to `nav.ts`'s `PAGES` under
`Integrations` in this feature (6 new) MUST get a matching `ROUTES` entry + import, or it silently
renders the homepage body under the new URL/title/canonical instead of failing the build.

## Architecture page summary table (existing, `apps/docs/src/pages/architecture/Integrations.tsx`)

Currently a `Integration | Credential shape | Can trigger?` table with 5 rows (AWS, Datadog,
Coralogix, PagerDuty, GitHub, all "Yes"). This feature:
- Adds 6 rows (Azure, GCP, Opsgenie, Slack, Teams, Telegram) with **honest, verified** trigger
  status (FR-014) — Opsgenie "Yes" (`POST /triggers/opsgenie`, feature 052), the other five "No."
- Adds a 4th column (or footnote) for agent-read/dynamic-discovery access (FR-015), since the
  page's own prose claims universal automatic agent access that isn't true even for the
  pre-existing PagerDuty row (verified: `libs/signals/src/proxy/proxy.ts` registers only
  AWS/Datadog/Coralogix/GitHub plugins) — the new column states this honestly for every row, not
  only the six new ones.

## IntegrationAdapter (existing, `libs/integrations/src/types.ts`)

Unchanged shape (`docsPath?: string` already exists). Nine adapter files gain a one-line
`docsPath` assignment; no adapter's `capabilities`, `configSchema`, or `verify()` changes.
