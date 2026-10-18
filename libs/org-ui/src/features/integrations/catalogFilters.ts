// catalogFilters.ts: specs/20261018-ui-overhaul (T055, FR-023). The one
// Integrations catalog filters by a search box, a Status segment (All,
// Connected, Not connected) and a Type menu over the existing capability groups.
// All of it is derived from the provider list the page already has, so it is
// pure and unit tested without a DOM. The hidden-source helper turns a
// marketplace listing the server no longer lists as a provider into a card.
import type { MarketplaceListing, Provider } from '../../api';
import {
  groupIntegrations,
  type IntegrationGroup,
  type IntegrationGroupKey,
} from './integrationGroups';

export type StatusFilter = 'all' | 'connected' | 'not-connected';
export type TypeFilter = IntegrationGroupKey | 'all';

export interface CatalogFilters {
  query: string;
  status: StatusFilter;
  type: TypeFilter;
}

export const NO_FILTERS: CatalogFilters = { query: '', status: 'all', type: 'all' };

export function filtersActive(f: CatalogFilters): boolean {
  return f.query.trim() !== '' || f.status !== 'all' || f.type !== 'all';
}

/** "Connected" means a saved configuration exists. */
export function isConnected(p: Provider): boolean {
  return Boolean(p.configured);
}

export function connectedCount(providers: readonly Provider[]): number {
  return providers.filter(isConnected).length;
}

/** What a card's status dot says. `hidden` is a source turned off for investigations. */
export type CardState = 'hidden' | 'failing' | 'connected' | 'off';

export function cardState(p: Provider, hidden: boolean): CardState {
  if (hidden) return 'hidden';
  if (!isConnected(p)) return 'off';
  return p.lastHealthStatus === 'failed' ? 'failing' : 'connected';
}

export const CARD_STATE_LABEL: Record<CardState, string> = {
  hidden: 'Hidden from investigations',
  failing: 'Failing',
  connected: 'Connected',
  off: 'Not connected',
};

function groupLabelsOf(p: Provider): string[] {
  return groupIntegrations([p]).map((g) => g.label);
}

/** Search (name, id, group name) and Status. Type is applied to groups, not providers. */
export function matchesFilters(p: Provider, f: CatalogFilters): boolean {
  if (f.status === 'connected' && !isConnected(p)) return false;
  if (f.status === 'not-connected' && isConnected(p)) return false;
  const q = f.query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [p.name, p.id, ...groupLabelsOf(p)].join(' ').toLowerCase();
  return haystack.includes(q);
}

/** The groups that have at least one provider, for the Type menu. */
export function typeOptions(providers: readonly Provider[]): Array<{ id: IntegrationGroupKey; label: string }> {
  return groupIntegrations([...providers]).map((g) => ({ id: g.key, label: g.label }));
}

/**
 * The catalog as groups. With a Type chosen only that group shows, and a
 * provider that belongs to several groups shows there. With no Type each
 * provider shows once, in the first group (in the fixed group order) it
 * belongs to: FR-023, "each provider appears once".
 */
export function catalogGroups(providers: readonly Provider[], f: CatalogFilters): IntegrationGroup[] {
  const kept = providers.filter((p) => matchesFilters(p, f));
  const groups = groupIntegrations(kept);
  if (f.type !== 'all') return groups.filter((g) => g.key === f.type);
  const seen = new Set<string>();
  return groups
    .map((g) => ({
      ...g,
      providers: g.providers.filter((p) => {
        if (seen.has(p.id)) return false;
        seen.add(p.id);
        return true;
      }),
    }))
    .filter((g) => g.providers.length > 0);
}

/**
 * Marketplace listings the provider list no longer carries. Core-api drops a
 * telemetry source an administrator turned off from `listProviders`, so
 * without these the switch that turned it off would vanish with the card and
 * nobody could turn it back on. Each becomes an ordinary, unconfigured card.
 */
export function hiddenSourceProviders(
  providers: readonly Provider[],
  listings: readonly MarketplaceListing[],
): Provider[] {
  const known = new Set(providers.map((p) => p.id));
  return listings
    .filter((l) => !l.installed && !known.has(l.id))
    .map((l) => ({
      id: l.id,
      name: l.name,
      capabilities: ['telemetry'],
      configSchema: { fields: [] },
      ...(l.docsPath ? { docsPath: l.docsPath } : {}),
      configured: false,
    }));
}

/** The provider id of Vendor Status Watch in the catalog. */
export const VENDOR_STATUS_ID = 'vendor-status';

/**
 * The cards a member (not an administrator) can see. The provider list is an
 * admin-only read, so a member's catalog is built from the marketplace
 * listings, which any member may read: each installed source becomes a
 * read-only card, "connected" when the organization has a connection of it.
 * Vendor Status Watch is always there, even when the listing read has not
 * answered: its inbox and Declare incident are member-level routes and
 * `?section=vendor-status` must reach them. A source an administrator turned
 * off is left out here and comes back as a hidden card, the way it does for
 * an administrator (`hiddenSourceProviders`).
 */
export function memberProviders(listings: readonly MarketplaceListing[]): Provider[] {
  const cards: Provider[] = listings
    .filter((l) => l.installed)
    .map((l) => ({
      id: l.id,
      name: l.name,
      capabilities: ['telemetry'],
      configSchema: { fields: [] },
      ...(l.docsPath ? { docsPath: l.docsPath } : {}),
      configured: l.connectionCount > 0,
    }));
  if (!listings.some((l) => l.id === VENDOR_STATUS_ID)) {
    cards.push({
      id: VENDOR_STATUS_ID,
      name: 'Vendor Status Watch',
      capabilities: ['telemetry'],
      configSchema: { fields: [] },
      docsPath: 'integrations/vendor-status',
      configured: false,
    });
  }
  return cards;
}
