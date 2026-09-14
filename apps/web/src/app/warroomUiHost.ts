// warroomUiHost.ts — this app's answers to `@landfall/warroom-ui`'s host seam
// (Landfall Edge T015b).
//
// The war-room surface moved into `libs/warroom-ui` so the Electron panel can
// render the SAME code instead of reimplementing a Socket.IO client and its
// resync/dedupe protocol. What it could not take with it is the four things it
// used to reach for through `apps/web`'s shell — the API origin, the access
// token, the routing helpers and the realtime endpoint. Every one of those has
// a genuinely different answer in the panel, so the lib asks and this file
// answers.
//
// ⚠️ CALLED FROM `main.tsx` BEFORE ANYTHING RENDERS. `warRoomHost()` throws when
// unconfigured rather than defaulting, deliberately — a default would let the
// app boot, render, and quietly talk to nothing, which surfaces as an empty war
// room during an incident.
//
// The TanStack query client is deliberately NOT here: it travels through React
// context, and `main.tsx`'s existing `QueryClientProvider` is what supplies it.
// Passing it through this seam as well would invite a second client, and two
// query clients in one tree is a cache that silently does not invalidate.
import { configureWarRoomUi } from '@landfall/warroom-ui';

import { API_BASE, DOCS_BASE, SANDBOX_BASE, getAccessToken, refreshSession } from '../api/client';
import { handleLinkClick } from './navigate';
import { href } from './routes';

/** Install this app as the war-room surface's host. Idempotent. */
export function installWarRoomUiHost(): void {
  configureWarRoomUi({
    apiBase: API_BASE,
    // A FUNCTION, not the token's current value: it is read per request, so a
    // silent refresh in another tab is picked up without reconfiguring.
    getAccessToken,
    // Feature 114's cross-tab, single-use-token-safe refresh, handed over
    // whole. The lib calls it on a 401 and retries once. A host with nothing to
    // refresh (the Edge panel, whose token is the daemon's problem) omits this
    // and gets the pre-114 behaviour, which is the correct answer there.
    refreshSession,
    // `import.meta.env` access stays in this app: these are build-time
    // deployment facts about where THIS bundle's edge routes the WebSocket, and
    // the panel learns its endpoint at sign-in instead.
    wsBase: (import.meta.env.VITE_WS_BASE as string | undefined) ?? API_BASE,
    wsPath: import.meta.env.VITE_WS_PATH as string | undefined,
    // specs/20260914-090029-edge-desktop-parity (P3a): the org surfaces that
    // link to the docs site and the LocalStack sandbox read these from the
    // host now, not from `import.meta.env` — which the Edge panel has none of.
    docsBase: DOCS_BASE,
    sandboxBase: SANDBOX_BASE,
    // Narrowed to the five routes the war room links to — see `WarRoomRoutes`.
    // Passing the whole `href` object would let the lib link to sign-in or
    // billing, which is not its business.
    href: {
      org: href.org,
      warroom: href.warroom,
      postmortem: href.postmortem,
      comms: href.comms,
      status: href.status,
      context: href.context,
    },
    handleLinkClick,
  });
}
