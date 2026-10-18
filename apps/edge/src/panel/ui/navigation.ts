// navigation.ts — where the panel is (specs/20260914-090029-edge-desktop-parity,
// data-model §4; panel-navigation §2).
//
// A `Destination` is per-machine, per-viewer state — never a fact the daemon's
// mirror depends on, the same line `App.tsx`'s header draws around
// `firstRunDone`. The incident destination may coexist with a followed room
// the daemon keeps after the page is left: `⌘[` returns to the previous
// destination and the daemon goes on following (FR-016).
//
// The lib's `WarRoomRoutes` are turned into these rather than into URLs: a
// panel has no address bar, so `href.warroom(slug, id)` yields an in-app
// route string `handleLinkClick` intercepts (`main.tsx`), and every other link
// opens in the browser.
import type { IncidentTab } from '@landfall/warroom-ui';

/** A page's own query state — its section, a filter — the way the web keeps
 * `&section=` in the address (`OrgHost.readQuery`/`writeQuery`). */
export type DestinationQuery = Record<string, string>;

export type Destination = (
  | { page: 'home' }
  | { page: 'incidents' }
  | { page: 'integrations'; section?: 'catalog' | 'marketplace' | 'vendor-status' }
  | { page: 'grandbo' }
  | { page: 'architecture' }
  /** 20260921-112107: one entity's page; the key rides in `query.resource`. */
  | { page: 'resources' }
  /** specs/20261017-130858-native-oncall: the On-call tab. */
  | { page: 'oncall' }
  /** The section rides in `query.section` (`members`, `security`, `workflows`, `maintenance-windows`,
   * `governance`, `agent`, `audit`); `@landfall/org-ui` resolves it and the old names (`general`,
   * `beacon`, `instructions`, `billing`) itself, so this file keeps no list that can go stale. */
  | { page: 'settings' }
  | { page: 'me'; tab?: 'profile' | 'contact' | 'assistants' | 'api-keys' }
  | { page: 'attach' }
  /** Landfall Edge's own settings — this machine, the account (Settings… ⌘,). */
  | { page: 'app-settings' }
  | { page: 'incident'; slug: string; incidentId: string; tab: IncidentTab; sub?: string }
) & { query?: DestinationQuery };

export const HOME: Destination = { page: 'home' };

/** The in-app route scheme the lib's `href` builders produce. Not a URL the
 * document ever navigates to: `handleLinkClick` turns it back into a
 * `Destination` and the click goes no further. */
export const ROUTE_SCHEME = 'landfall-edge:';

export function routeFor(dest: Destination): string {
  const query = new URLSearchParams(dest.query ?? {});
  switch (dest.page) {
    case 'incident': {
      query.set('tab', dest.tab);
      if (dest.sub) query.set('sub', dest.sub);
      return `${ROUTE_SCHEME}//incident/${encodeURIComponent(dest.slug)}/${encodeURIComponent(dest.incidentId)}?${query}`;
    }
    default: {
      const q = query.toString();
      return `${ROUTE_SCHEME}//${dest.page}${q ? `?${q}` : ''}`;
    }
  }
}

// Four tabs (specs/20261018-ui-overhaul, T044): Status merged into Comms. A stored or pasted `status`
// route is still understood and lands on Comms' Sent view (see `destinationFromRoute`).
const TABS: ReadonlySet<string> = new Set(['canvas', 'context', 'postmortem', 'comms']);

/** Parse a route produced by {@link routeFor}; `undefined` for anything else
 * (a real URL a teammate pasted, which opens externally). */
export function destinationFromRoute(route: string): Destination | undefined {
  if (!route.startsWith(`${ROUTE_SCHEME}//`)) return undefined;
  const rest = route.slice(ROUTE_SCHEME.length + 2);
  // The lib appends `&tab=…` to `href.org()` for its back link; a page route
  // has no query of its own, so the first `?` OR `&` ends the path.
  const cut = rest.search(/[?&]/);
  const pathPart = cut === -1 ? rest : rest.slice(0, cut);
  const query = cut === -1 ? '' : rest.slice(cut + 1);
  const segments = pathPart.split('/').filter(Boolean);
  const q = new URLSearchParams(query);
  if (segments[0] === 'incident' && segments[1] && segments[2]) {
    const rawTab = q.get('tab') ?? 'canvas';
    // The retired Status tab is Comms, on its Sent view (an explicit `view` still wins).
    const tab = rawTab === 'status' ? 'comms' : rawTab;
    if (rawTab === 'status' && !q.get('view')) q.set('view', 'sent');
    const sub = q.get('sub');
    q.delete('tab');
    q.delete('sub');
    const rest = Object.fromEntries(q.entries());
    return {
      page: 'incident',
      slug: decodeURIComponent(segments[1]),
      incidentId: decodeURIComponent(segments[2]),
      tab: (TABS.has(tab) ? tab : 'canvas') as IncidentTab,
      ...(sub ? { sub } : {}),
      ...(Object.keys(rest).length ? { query: rest } : {}),
    };
  }
  // The web addresses the dashboard's tabs as `home&tab=…` (the lib's own
  // back link builds `href.org(slug) + '&tab=incidents'`); those are
  // destinations of their own here.
  const HOME_TABS: Record<string, Destination['page']> = {
    incidents: 'incidents',
    integrations: 'integrations',
    grandbo: 'grandbo',
    architecture: 'architecture',
    resources: 'resources',
    oncall: 'oncall',
    settings: 'settings',
  };
  if (segments[0] === 'home' && q.get('tab') && HOME_TABS[q.get('tab')!]) {
    const page = HOME_TABS[q.get('tab')!]!;
    q.delete('tab');
    segments[0] = page;
  }
  const pageQuery = Object.fromEntries(q.entries());
  const withQuery = (page: Destination['page']): Destination =>
    ({ page, ...(Object.keys(pageQuery).length ? { query: pageQuery } : {}) }) as Destination;
  switch (segments[0]) {
    case 'home':
    case 'incidents':
    case 'integrations':
    case 'grandbo':
    case 'architecture':
    case 'resources':
    case 'oncall':
    case 'settings':
    case 'me':
    case 'attach':
    case 'app-settings':
      return withQuery(segments[0]);
    default:
      return undefined;
  }
}

export function sameDestination(a: Destination, b: Destination): boolean {
  return routeFor(a) === routeFor(b);
}

const LAST_KEY = 'landfall-edge:last-destination';

/** Persisted per machine. Fails open to Home: a cleared profile means one
 * extra click, never a blank panel. An incident destination is NOT restored
 * on its own — the daemon may no longer follow that room — but its page is. */
export function readLastDestination(): Destination {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (!raw) return HOME;
    const parsed = destinationFromRoute(raw);
    if (!parsed || parsed.page === 'incident') return HOME;
    return parsed;
  } catch {
    return HOME;
  }
}

export function writeLastDestination(dest: Destination): void {
  try {
    localStorage.setItem(LAST_KEY, routeFor(dest));
  } catch {
    // Same fallback direction as the read: forgetting is a minor annoyance.
  }
}
