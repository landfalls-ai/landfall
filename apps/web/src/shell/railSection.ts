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

export function railSectionFor(route: Route): RailSection {
  switch (route.kind) {
    case 'org': {
      const tab = new URLSearchParams(window.location.search).get('tab') ?? 'overview';
      return TAB_SECTION[tab] ?? 'home';
    }
    case 'warroom':
    case 'context':
    case 'postmortem':
    case 'comms':
    case 'status':
      return 'incidents';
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
