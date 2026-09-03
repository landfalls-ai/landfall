// main.tsx — the renderer entrypoint (Landfall Edge T053).
//
// Three things happen here and each is a decision `libs/warroom-ui`'s host seam
// forced to be made explicitly rather than inherited:
//
//   1. `configureWarRoomUi` — `warRoomHost()` THROWS when unconfigured rather
//      than defaulting to `http://localhost:3001`, because a default would let a
//      host boot, render, and quietly talk to nothing (`host.ts`'s header). So
//      the panel configures it, and configures it HONESTLY: `apiBase` is empty
//      and `getAccessToken` returns null, because THE PANEL HAS NEITHER. The
//      daemon owns the edge session; the panel authenticates to the daemon by
//      filesystem permission and reads only the local mirror (Appendix A6,
//      `contracts/panel-daemon-ipc.md`). Any warroom-ui code path that tried to
//      fetch would therefore fail loudly rather than reaching the network from a
//      renderer whose CSP says `connect-src 'none'` anyway.
//   2. ONE `QueryClientProvider`. T015b kept the query client OFF the host
//      interface on purpose — it travels through React context and the host
//      supplies it — because naming it as a host input would invite a second
//      one, and two query clients in one tree is a cache that silently does not
//      invalidate.
//   3. `href`/`handleLinkClick` — a panel has no address bar and no Back
//      button, so in-app navigation is not a thing it can do. Every link goes to
//      the browser (`panel/main.ts`'s `setWindowOpenHandler`), which is why
//      these are the identity/no-op pair rather than history-pushing versions of
//      `apps/web`'s.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { configureWarRoomUi } from '@landfall/warroom-ui';
import '@landfall/warroom-ui/src/ds/base.css';
import '@landfall/warroom-ui/src/ds/tokens.css';
import '@landfall/warroom-ui/src/ds/ds.css';
import '@landfall/warroom-ui/src/ds/fonts.css';

import { App } from './App';
import './panel.css';

configureWarRoomUi({
  // Empty and null, deliberately. See point 1 above — this is the honest
  // description of a process that holds no token and makes no network call, not
  // a placeholder waiting to be filled in.
  apiBase: '',
  getAccessToken: () => null,
  href: {
    org: () => '#',
    warroom: () => '#',
    postmortem: () => '#',
    comms: () => '#',
    status: () => '#',
    context: () => '#',
  },
  handleLinkClick: (event) => {
    // A panel cannot navigate. Swallow the click rather than letting the
    // document follow an href — a renderer that navigated away from its own
    // bundle would need a way back, and it has no address bar to give it one.
    // (`handleLinkClick` is OPTIONAL on the host, and omitting it means native
    // anchor behaviour, which here would be exactly that navigation.)
    event.preventDefault();
  },
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Nothing in the panel fetches over the network; every read comes from the
      // daemon over the Unix socket on the App's own interval. Retries and
      // window-focus refetches would be machinery for traffic that does not
      // exist, and a refetch-on-focus in a NON-ACTIVATING panel is a refetch
      // that fires at the wrong moments by construction.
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
        <App onJoin={join} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
