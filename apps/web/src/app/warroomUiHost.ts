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
import React from 'react';
import { configureWarRoomUi, warroomApi } from '@landfall/warroom-ui';
import { configureOrgUi, type DocFrameProps } from '@landfall/org-ui';

import { API_BASE, DOCS_BASE, SANDBOX_BASE, getAccessToken, refreshSession } from '../api/client';

/**
 * Mark a tab away during unload (feature 20260921-101054, research R1).
 *
 * The leave route is bearer-guarded like every member route, and this app's
 * session is a bearer in `localStorage`, not a cookie — so `navigator.
 * sendBeacon`, which cannot carry an `Authorization` header, would reach the
 * server as an anonymous 401 every time. A `keepalive` fetch is the request
 * the browser lets outlive the page AND lets us sign, so it is the primary
 * path; the beacon is the fallback only where `fetch` itself is missing, and
 * then it is a best effort the server may refuse.
 */
function leavePresenceOnUnload(slug: string, incident: string, tabId: string): void {
  const url = `${API_BASE.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/incidents/${encodeURIComponent(incident)}/edge/presence/leave`;
  const body = JSON.stringify({ tabId });
  if (typeof fetch === 'function') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    void fetch(url, { method: 'POST', headers, body, keepalive: true }).catch(() => undefined);
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
  }
}
import { handleLinkClick, navigate } from './navigate';
import { track } from '../analytics/client';
import { WarRoomDocFrame } from '../pages/WarRoomDocFrame';
import { PracticeDemoButton } from '../features/practice/PracticeDemoButton';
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
    // Feature 20260921-092354: a widget card's "Copy link" mints a browser URL.
    webBase: () => window.location.origin,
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
      // 20260921-112107: an entity chip in a widget's Info view links to the
      // organisation's page for that entity.
      resources: (slug, key) => href.resources(slug, key),
      // 20261002-second-brain-learning-cycle: the room's "learned" card and the
      // lessons offered at room open link into the company second brain.
      grandbo: href.grandbo,
    },
    handleLinkClick,
    // Feature 20260921-101054 (R1, FR-002): a member with the room open in a
    // browser is present. The Edge panel omits this — its viewer is the
    // daemon's own join — so it is a capability, not a lib default.
    presence: {
      heartbeat: (slug, incident, tabId) => warroomApi.heartbeatPresence(slug, incident, tabId),
      leave: leavePresenceOnUnload,
    },
    // FR-034: the host-wide answer is that this app writes. A member whose role
    // is `viewer` does not, and that is per organization, so it cannot live in
    // this once-at-startup host: `WarRoomPage` reads the role and passes
    // `readOnly` to the parts of the room that write (landfalls-ai/landfall#2408).
    // A read-only host sets `false` here and loses every control everywhere.
    canWrite: true,
  });
}

/** Which page views have been reported this session — `useViewOnce`'s
 * claim-once rule, now behind the host's `onView` (P3c). */
const viewed = new Set<string>();

/**
 * The organization surface's host (specs/20260914-090029-edge-desktop-parity,
 * research R4). Everything `@landfall/org-ui`'s pages used to reach for in
 * this app's shell — routes, `navigate`, the URL, the stored session, the
 * analytics client, the war room around a document tab — supplied here, once, at startup.
 */
export function installOrgUiHost(): void {
  configureOrgUi({
    href: {
      org: href.org,
      warroom: href.warroom,
      postmortem: href.postmortem,
      comms: href.comms,
      status: href.status,
      context: href.context,
      incidents: href.incidents,
      integrations: (slug, section) => href.integrations(slug, section),
      grandbo: href.grandbo,
      architecture: href.architecture,
      resources: (slug, key) => href.resources(slug, key),
      settings: (slug, section) => href.settings(slug, section),
      me: (slug, tab) => href.me(slug, tab),
      signIn: href.signIn,
    },
    handleLinkClick,
    navigate: (to, options) => navigate(to, options),
    openExternal: (url) => {
      window.location.href = url;
    },
    readQuery: (key) => new URLSearchParams(window.location.search).get(key) ?? undefined,
    readSearch: () => window.location.search.replace(/^\?/, ''),
    writeQuery: (patch) => {
      // Without a navigation (which would remount the page), the way the
      // pages always wrote their section and filters.
      const p = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '') p.delete(k);
        else p.set(k, v);
      }
      window.history.replaceState(window.history.state, '', `${window.location.pathname}?${p.toString()}`);
    },
    appOrigin: () => window.location.origin,
    sessionAvailable: () => Boolean(getAccessToken()),
    onSessionExpired: () => {
      // Sign in again from the current page, so authenticating returns the
      // reader exactly here.
      const destination = window.location.pathname + window.location.search;
      window.location.href = href.signIn(destination);
    },
    docFrame: (props: DocFrameProps) => React.createElement(WarRoomDocFrame, props),
    // specs/20261002-124029-practice-rooms: the Demo sandbox is reached from the
    // Incidents tab and from nowhere else (no side-menu entry). The header
    // answer is the "Demo" button and its catalog; the empty-state answer is a
    // sentence pointing at the same catalog. Both render nothing when the
    // feature is off for the organization.
    incidentsExtra: ({ slug, placement }) => React.createElement(PracticeDemoButton, { slug, placement }),
    track,
    onView: (page, props) => {
      const key = `${page}:${String(props?.incidentId ?? '')}`;
      if (viewed.has(key)) return;
      viewed.add(key);
      if (page === 'postmortem') track('postmortem.viewed', {});
    },
  });
}
