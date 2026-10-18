// catalogFilters.test.ts: specs/20261018-ui-overhaul (T055, T057). One catalog,
// each provider once, and a way back for a source turned off.
import type { MarketplaceListing, Provider } from '../../api';
import {
  CARD_STATE_LABEL,
  NO_FILTERS,
  cardState,
  catalogGroups,
  connectedCount,
  filtersActive,
  hiddenSourceProviders,
  matchesFilters,
  memberProviders,
  typeOptions,
} from './catalogFilters';

const provider = (id: string, name: string, capabilities: string[], extra: Partial<Provider> = {}): Provider => ({
  id,
  name,
  capabilities,
  configSchema: { fields: [] },
  ...extra,
});

const datadog = provider('datadog', 'Datadog', ['telemetry'], { configured: true, lastHealthStatus: 'connected' });
const sentry = provider('sentry', 'Sentry', ['telemetry'], { configured: false });
const slack = provider('slack', 'Slack', ['chat'], { configured: true, lastHealthStatus: 'failed' });
const pagerduty = provider('pagerduty', 'PagerDuty', ['paging'], { configured: true });
// Paging and chat at once: one card, not two.
const both = provider('both', 'Both Tool', ['chat', 'paging'], { configured: false });
const all = [datadog, sentry, slack, pagerduty, both];

describe('status and search', () => {
  it('counts what is connected', () => {
    expect(connectedCount(all)).toBe(3);
  });

  it('filters by status', () => {
    expect(all.filter((p) => matchesFilters(p, { ...NO_FILTERS, status: 'connected' })).map((p) => p.id)).toEqual([
      'datadog',
      'slack',
      'pagerduty',
    ]);
    expect(all.filter((p) => matchesFilters(p, { ...NO_FILTERS, status: 'not-connected' })).map((p) => p.id)).toEqual([
      'sentry',
      'both',
    ]);
  });

  it('searches the name, the id and the group name, ignoring case', () => {
    expect(matchesFilters(datadog, { ...NO_FILTERS, query: 'DATA' })).toBe(true);
    expect(matchesFilters(datadog, { ...NO_FILTERS, query: 'context' })).toBe(true);
    expect(matchesFilters(slack, { ...NO_FILTERS, query: 'chat' })).toBe(true);
    expect(matchesFilters(slack, { ...NO_FILTERS, query: 'datadog' })).toBe(false);
  });

  it('reports when any filter is active', () => {
    expect(filtersActive(NO_FILTERS)).toBe(false);
    expect(filtersActive({ ...NO_FILTERS, query: ' ' })).toBe(false);
    expect(filtersActive({ ...NO_FILTERS, status: 'connected' })).toBe(true);
    expect(filtersActive({ ...NO_FILTERS, type: 'chat' })).toBe(true);
  });
});

describe('catalogGroups', () => {
  it('shows every provider once when no type is chosen', () => {
    const groups = catalogGroups(all, NO_FILTERS);
    const ids = groups.flatMap((g) => g.providers.map((p) => p.id));
    expect(ids.sort()).toEqual(['both', 'datadog', 'pagerduty', 'sentry', 'slack']);
    expect(new Set(ids).size).toBe(ids.length);
    // `both` lands in the first group of its kind (paging comes before chat).
    expect(groups.find((g) => g.key === 'paging')?.providers.map((p) => p.id)).toContain('both');
    expect(groups.find((g) => g.key === 'chat')?.providers.map((p) => p.id)).toEqual(['slack']);
  });

  it('shows only the chosen type, with a multi-group provider in it', () => {
    const groups = catalogGroups(all, { ...NO_FILTERS, type: 'chat' });
    expect(groups.map((g) => g.key)).toEqual(['chat']);
    expect(groups[0].providers.map((p) => p.id)).toEqual(['slack', 'both']);
  });

  it('applies status and search before grouping', () => {
    const groups = catalogGroups(all, { query: '', status: 'not-connected', type: 'all' });
    expect(groups.flatMap((g) => g.providers.map((p) => p.id)).sort()).toEqual(['both', 'sentry']);
    expect(catalogGroups(all, { ...NO_FILTERS, query: 'zzz' })).toEqual([]);
  });

  it('offers a type option for each group that has a provider', () => {
    expect(typeOptions(all).map((o) => o.id)).toEqual(['context-source', 'paging', 'chat']);
    expect(typeOptions([])).toEqual([]);
  });
});

describe('card state', () => {
  it('reads hidden, off, failing and connected, in that order of precedence', () => {
    expect(cardState(sentry, true)).toBe('hidden');
    expect(cardState(sentry, false)).toBe('off');
    expect(cardState(slack, false)).toBe('failing');
    expect(cardState(datadog, false)).toBe('connected');
    expect(Object.keys(CARD_STATE_LABEL).sort()).toEqual(['connected', 'failing', 'hidden', 'off']);
  });
});

describe('hiddenSourceProviders', () => {
  const listing = (id: string, installed: boolean): MarketplaceListing => ({
    id,
    name: id.toUpperCase(),
    kinds: ['metrics'],
    transport: 'bundled',
    docsPath: `integrations/${id}`,
    installed,
    connectionCount: 0,
  });

  it('turns an uninstalled listing with no provider into an unconfigured card', () => {
    const hidden = hiddenSourceProviders([datadog], [listing('datadog', false), listing('loki', false)]);
    expect(hidden.map((p) => p.id)).toEqual(['loki']);
    expect(hidden[0]).toMatchObject({ name: 'LOKI', configured: false, docsPath: 'integrations/loki', capabilities: ['telemetry'] });
  });

  it('adds nothing for an installed listing, with or without a provider', () => {
    expect(hiddenSourceProviders([datadog], [listing('datadog', true), listing('loki', true)])).toEqual([]);
  });
});

describe('memberProviders', () => {
  const listing = (id: string, installed: boolean, connectionCount = 0): MarketplaceListing => ({
    id,
    name: id.toUpperCase(),
    kinds: ['metrics'],
    transport: 'bundled',
    docsPath: `integrations/${id}`,
    installed,
    connectionCount,
  });

  it('makes a read-only card of each installed listing, connected when a connection exists', () => {
    const cards = memberProviders([listing('datadog', true, 2), listing('sentry', true), listing('loki', false)]);
    expect(cards.map((p) => p.id)).toEqual(['datadog', 'sentry', 'vendor-status']);
    expect(cards[0]).toMatchObject({ name: 'DATADOG', configured: true, docsPath: 'integrations/datadog', capabilities: ['telemetry'] });
    expect(cards[1]).toMatchObject({ configured: false });
    expect(cards.every((p) => p.configSchema.fields.length === 0)).toBe(true);
  });

  it('always carries Vendor Status Watch, so its inbox is reachable before the listings answer', () => {
    expect(memberProviders([]).map((p) => p.id)).toEqual(['vendor-status']);
    expect(memberProviders([])[0]).toMatchObject({ name: 'Vendor Status Watch', docsPath: 'integrations/vendor-status' });
  });

  it('does not add a second Vendor Status Watch, and leaves it to the hidden cards when it is turned off', () => {
    expect(memberProviders([listing('vendor-status', true)]).filter((p) => p.id === 'vendor-status')).toHaveLength(1);
    expect(memberProviders([listing('vendor-status', false)])).toEqual([]);
  });
});
