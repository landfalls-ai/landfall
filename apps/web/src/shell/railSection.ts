// Which rail destination a route lights up — used by `App.tsx` now that the
// rail is mounted ONCE at the app level (so it survives navigation) instead of
// once per page. The org dashboard's `?tab=` mapping mirrors
// `OrgDashboardPage`'s own `readTabFromUrl`: the rail's nav links point at
// exactly `?tab=…`, and this is the other half of that contract.
import type { Route } from '../app/routes';
import type { RailSection } from './AppRail';

const TAB_SECTION: Record<string, RailSection> = {
  overview: 'home',
  incidents: 'incidents',
  oncall: 'oncall',
  integrations: 'integrations',
  settings: 'settings',
  grandbo: 'grandbo',
  architecture: 'architecture',
  // 20260921-112107: a resource page is reached by link and belongs to no rail section.
  resources: 'home',
};

/**
 * The route is one of an incident's views (the war room and its siblings), where the canvas needs the
 * width and an automatic rail stays collapsed until 1600 px (specs/20261018-ui-overhaul, T031). The same
 * four kinds `railSectionFor` maps to Incidents (Status merged into Comms, T044: `?status=1` parses as
 * `comms`), and the query parameters `railWidth.isRoomUrl` reads at boot, which still name `status` so an
 * old link counts as a room URL before it is parsed.
 */
export function isRoomRoute(route: Route): boolean {
  switch (route.kind) {
    case 'warroom':
    case 'context':
    case 'postmortem':
    case 'comms':
      return true;
    default:
      return false;
  }
}

export function railSectionFor(route: Route): RailSection {
  if (isRoomRoute(route)) return 'incidents';
  switch (route.kind) {
    case 'org': {
      const tab = new URLSearchParams(window.location.search).get('tab') ?? 'overview';
      return TAB_SECTION[tab] ?? 'home';
    }
    case 'integrations':
      return 'integrations';
    case 'security':
      return 'settings';
    case 'me':
      return 'me';
    default:
      return null;
  }
}
