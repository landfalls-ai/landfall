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
its capabilities map to. No provider in the current 10 spans more than one group — verified: AWS
(`telemetry,cloud`), Azure (`cloud`), GCP (`cloud`), Coralogix (`telemetry`), Datadog (`telemetry`),
PagerDuty (`paging,oncall-read`), Opsgenie (`paging`), Slack/Teams/Telegram/mock (`chat`), GitHub
(`source-control`) — but the function must not assume this stays true, so a provider whose
capabilities map to two *different* groups appears in both, per FR-003's edge case.

**Validation rule**: every provider MUST appear in at least one group (edge case in spec.md); a
capability value that maps to no known group is a defensive no-op today (none exist) but the
function logs nothing and simply omits that capability from grouping rather than crashing — the
provider still appears if it has at least one other, recognized capability, and if genuinely none
of its capabilities map anywhere it still surfaces in a `context-source` fallback bucket rather
than vanishing (documented in the function's own comment, tested).

## DocPage (existing, `apps/docs/src/nav.ts`)

Unchanged shape. Changes are data-only:

- `CloudWatch alerts` (`/integrations/cloudwatch-alerts`) and `Datadog & Coralogix alerts`
  (`/integrations/alert-webhooks`): `section` changes from `'Integrations'` to
  `'Triggering integrations'`. No other field changes.
- Six new entries added, `section: 'Integrations'`:
  `/integrations/azure`, `/integrations/gcp`, `/integrations/opsgenie`, `/integrations/slack`,
  `/integrations/teams`, `/integrations/telegram` — each with its own `label`/`title`/
  `description` following the existing pattern (see `research.md` R4).

## IntegrationAdapter (existing, `libs/integrations/src/types.ts`)

Unchanged shape (`docsPath?: string` already exists). Nine adapter files gain a one-line
`docsPath` assignment; no adapter's `capabilities`, `configSchema`, or `verify()` changes.
