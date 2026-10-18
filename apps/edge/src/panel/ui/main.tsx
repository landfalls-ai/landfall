// main.tsx — the renderer entrypoint (Landfall Edge T053; revised
// specs/20260914-090029-edge-desktop-parity, T044).
//
// Three things happen here and each is a decision `libs/warroom-ui`'s host seam
// forced to be made explicitly rather than inherited:
//
//   1. `configureWarRoomUi` — SYNCHRONOUSLY, BEFORE THE FIRST RENDER, with no
//      bridge read at boot (analysis finding I1). `warRoomHost()` THROWS when
//      unconfigured rather than defaulting to `http://localhost:3001`, because
//      a default would let a host boot, render, and quietly talk to nothing
//      (`host.ts`'s header). The panel configures it HONESTLY: `apiBase` is
//      the SENTINEL origin `https://landfall-edge.invalid` — a name the lib
//      builds URLs against and `transport.ts` strips back off — and
//      `getAccessToken` returns null, because THE PANEL HAS NEITHER an origin
//      nor a token. The daemon owns both; every request the lib makes goes
//      through `transport` to the daemon's `api.request`, and the live feed
//      through `room.events`. The renderer's CSP (`connect-src 'none'`) is what
//      makes that a property of the document rather than a convention.
//   2. ONE `QueryClientProvider`. T015b kept the query client OFF the host
//      interface on purpose — it travels through React context and the host
//      supplies it — because naming it as a host input would invite a second
//      one, and two query clients in one tree is a cache that silently does not
//      invalidate.
//   3. `href`/`handleLinkClick` — a panel has no address bar. The lib's route
//      builders produce in-app `landfall-edge://` routes (`navigation.ts`);
//      `handleLinkClick` turns those back into a `Destination` for `App.tsx`
//      and lets every other link open in the browser through `panel/main.ts`'s
//      `setWindowOpenHandler`.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { configureWarRoomUi } from '@landfall/warroom-ui';
import { initTheme } from '@landfall/org-ui/src/theme/theme';
import '@landfall/warroom-ui/src/ds/base.css';
import '@landfall/warroom-ui/src/ds/tokens.css';
import '@landfall/warroom-ui/src/ds/ds.css';
import '@landfall/warroom-ui/src/ds/fonts.css';
import '@landfall/warroom-ui/src/warroom/warroom.css';
import '@landfall/warroom-ui/src/governance/governance.css';
import '@landfall/warroom-ui/src/findingText/findingText.css';

import { App } from './App';
import { call } from './daemon';
import { destinationFromRoute, routeFor, type Destination } from './navigation';
import { createEdgeTransport, EDGE_SENTINEL_ORIGIN } from './transport';
import { installEdgeOrgHost, orgHostBindings } from './org-host';
import './panel.css';

/** The one transport, shared by the lib (through the host) and the page
 * (for the stale badge). */
export const transport = createEdgeTransport(call);

/** In-app navigation requested by a lib link, delivered to `App.tsx`. A tiny
 * listener rather than a store: exactly one App mounts. */
const navListeners = new Set<(dest: Destination) => void>();
export function onLibNavigate(listener: (dest: Destination) => void): () => void {
  navListeners.add(listener);
  return () => navListeners.delete(listener);
}

configureWarRoomUi({
  apiBase: EDGE_SENTINEL_ORIGIN,
  getAccessToken: () => null,
  // No `refreshSession`: a 401 is the daemon's to refresh (transport-seam §2
  // rule 4); the lib's own refresh hook stays absent, byte-identical to the
  // pre-feature-114 behaviour.
  transport,
  // Feature 20260921-092354: the web origin arrives with the daemon's status
  // after sign-in; `App.tsx` keeps `orgHostBindings.webBase` current.
  webBase: () => orgHostBindings.webBase || undefined,
  href: {
    org: () => routeFor({ page: 'home' }),
    warroom: (slug, incident, sub) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'canvas', ...(sub ? { sub } : {}) }),
    postmortem: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'postmortem' }),
    comms: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms' }),
    // The retired Status tab is Comms on its Sent view (specs/20261018-ui-overhaul, T044).
    status: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms', query: { view: 'sent' } }),
    context: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'context' }),
    // 20260921-112107: entity chips in the war room link to the organisation's resource page.
    resources: (_slug, key) => routeFor({ page: 'resources', query: { resource: key } }),
    // 20261002-second-brain-learning-cycle: the room's "learned" card links to the second brain.
    grandbo: () => routeFor({ page: 'grandbo' }),
  },
  handleLinkClick: (event, href) => {
    const dest = href ? destinationFromRoute(href) : undefined;
    if (dest) {
      event.preventDefault();
      for (const l of navListeners) l(dest);
      return;
    }
    // Everything else — a teammate's pasted URL, a docs link — opens in the
    // browser; the document itself never navigates.
    event.preventDefault();
    if (href) window.open(href, '_blank', 'noopener');
  },
});

// The person's Light / Dark / System choice (Your settings), applied before the
// first render, as the web app's `main.tsx` does. Without it the choice took
// effect only when it was made: every launch, and every signed-out screen,
// followed the OS until Your settings was opened again (found live, 2026-10-18).
initTheme();

// The organization surface's host (`@landfall/org-ui`), configured before the
// first render like the war-room host; `App.tsx` keeps its live bindings
// current (`org-host.ts`).
installEdgeOrgHost();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // The lib's hooks fetch through the daemon; a failed call is the
      // daemon's honest answer, not a transient to retry into. Window focus
      // in a desktop app is not a signal that data changed either — the
      // long-poll is.
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

async function join(code: string): Promise<void> {
  const bridge = window.landfallEdge;
  if (!bridge) throw new Error('This window has no bridge to the Edge daemon.');
  const envelope = await bridge.call('join', { code });
  if (!envelope.ok) throw new Error(envelope.message);
}

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App onJoin={join} transport={transport} onLibNavigate={onLibNavigate} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
