// integrationGroups.ts — feature 20260818 (US1, T002): groups the Integrations
// catalog by capability shape (context-source / paging / chat / source-control)
// instead of one flat grid. Pure, derived, client-side — computed fresh from
// the same `providers` list IntegrationsPanel already has; not persisted, not
// an API shape. See specs/20260818-225602-integrations-nav-docs/data-model.md
// for the mapping table and contracts/integration-groups.md for the contract.
//
// Deliberately NOT a "data source vs trigger" split: no `Capability` value
// means "can open an incident" (verified against libs/contracts's
// TriggerSourceSchema, the enum that actually types incident.triggered — see
// this feature's research.md R3/M3), and most trigger setup (CloudWatch
// alerts, Datadog/Coralogix alert webhooks) isn't tied to a Provider row at
// all. Grouping by what a provider's capabilities actually say about it keeps
// this derived from real data rather than a second, drift-prone list.
import type { Provider } from '../../api';

export type IntegrationGroupKey = 'context-source' | 'paging' | 'chat' | 'source-control' | 'ticketing';

export interface IntegrationGroup {
  key: IntegrationGroupKey;
  label: string;
  providers: Provider[];
}

const GROUP_LABELS: Record<IntegrationGroupKey, string> = {
  'context-source': 'Context sources',
  paging: 'Paging & on-call',
  chat: 'Chat',
  'source-control': 'Source control',
  ticketing: 'Work tracking',
};

// Fixed output order regardless of input order, so the UI's group order never
// depends on API response ordering.
const GROUP_ORDER: IntegrationGroupKey[] = ['context-source', 'paging', 'chat', 'source-control', 'ticketing'];

// Which capability values map to which group. A capability not present here
// is a defensive no-op (none exist among real adapters today) rather than a
// crash — see groupIntegrations's fallback below.
const CAPABILITY_TO_GROUP: Record<string, IntegrationGroupKey> = {
  telemetry: 'context-source',
  cloud: 'context-source',
  'source-control': 'source-control',
  paging: 'paging',
  'oncall-read': 'paging',
  chat: 'chat',
  // specs/20261017-120818-jira-follow-ups: Jira, where follow-ups are pushed.
  ticketing: 'ticketing',
};

/**
 * Group providers by capability shape. Every provider appears in at least one
 * group (falling back to 'context-source' if none of its capabilities are
 * recognized, rather than vanishing); a provider whose capabilities span more
 * than one group appears once per distinct group. A group with zero matching
 * providers is omitted from the result — no empty-state headings to render.
 */
export function groupIntegrations(providers: Provider[]): IntegrationGroup[] {
  const buckets = new Map<IntegrationGroupKey, Provider[]>();

  for (const provider of providers) {
    const keys = new Set<IntegrationGroupKey>();
    for (const capability of provider.capabilities) {
      const key = CAPABILITY_TO_GROUP[capability];
      if (key) keys.add(key);
    }
    if (keys.size === 0) keys.add('context-source'); // unrecognized capability set — surface it, don't drop it

    for (const key of keys) {
      const bucket = buckets.get(key) ?? [];
      bucket.push(provider);
      buckets.set(key, bucket);
    }
  }

  return GROUP_ORDER.filter((key) => buckets.has(key)).map((key) => ({
    key,
    label: GROUP_LABELS[key],
    providers: buckets.get(key)!,
  }));
}
