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

export type OrgSettingsSection = 'general' | 'members' | 'governance' | 'security' | 'billing';

export type Destination =
  | { page: 'home' }
  | { page: 'incidents' }
  | { page: 'integrations'; section?: 'catalog' | 'marketplace' | 'vendor-status' }
  | { page: 'grandbo' }
  | { page: 'architecture' }
  | { page: 'settings'; section?: OrgSettingsSection }
  | { page: 'me'; tab?: 'profile' | 'assistants' | 'api-keys' }
  | { page: 'attach' }
  | { page: 'incident'; slug: string; incidentId: string; tab: IncidentTab; sub?: string };

export const HOME: Destination = { page: 'home' };

/** The in-app route scheme the lib's `href` builders produce. Not a URL the
 * document ever navigates to: `handleLinkClick` turns it back into a
 * `Destination` and the click goes no further. */
export const ROUTE_SCHEME = 'landfall-edge:';

export function routeFor(dest: Destination): string {
  switch (dest.page) {
    case 'incident': {
      const q = new URLSearchParams({ tab: dest.tab, ...(dest.sub ? { sub: dest.sub } : {}) });
      return `${ROUTE_SCHEME}//incident/${encodeURIComponent(dest.slug)}/${encodeURIComponent(dest.incidentId)}?${q}`;
    }
    default:
      return `${ROUTE_SCHEME}//${dest.page}`;
  }
}

const TABS: ReadonlySet<string> = new Set(['canvas', 'context', 'postmortem', 'comms', 'status']);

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
  if (segments[0] === 'incident' && segments[1] && segments[2]) {
    const q = new URLSearchParams(query);
    const tab = q.get('tab') ?? 'canvas';
    const sub = q.get('sub');
    return {
      page: 'incident',
      slug: decodeURIComponent(segments[1]),
      incidentId: decodeURIComponent(segments[2]),
      tab: (TABS.has(tab) ? tab : 'canvas') as IncidentTab,
      ...(sub ? { sub } : {}),
    };
  }
  switch (segments[0]) {
    case 'home':
    case 'incidents':
    case 'integrations':
    case 'grandbo':
    case 'architecture':
    case 'settings':
    case 'me':
    case 'attach':
      return { page: segments[0] } as Destination;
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
