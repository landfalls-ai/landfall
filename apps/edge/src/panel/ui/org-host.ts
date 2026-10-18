// org-host.ts — the Edge panel's `OrgHost`
// (specs/20260914-090029-edge-desktop-parity, T078; research R4).
//
// `@landfall/org-ui`'s pages reach the shell through `orgHost()`. On the web
// that is the URL, `history`, a stored token and `WarRoomPage`; here it is
// the panel's destination state, the daemon's session, and `IncidentPage`.
// Configured SYNCHRONOUSLY before the first render (`main.tsx`), like the
// war-room host, with the parts that change at runtime — the destination,
// the org session, the web origin — read through a small mutable binding
// `App.tsx` keeps current. No bridge read happens at boot.
import type React from 'react';

import { configureOrgUi, type DocFrameProps } from '@landfall/org-ui';

import { destinationFromRoute, routeFor, type Destination } from './navigation';

export interface OrgHostBindings {
  /** Where the panel is; the pages' `readQuery` reads its `query`. */
  destination: Destination;
  /** Merge a query patch into the current destination (no navigation). */
  patchQuery(patch: Record<string, string | undefined>): void;
  /** Go to a destination a lib link or page asked for. */
  navigate(dest: Destination): void;
  /** Is the daemon signed in to an organization? */
  signedIn: boolean;
  /** The web app's origin from `status.config.webBase`; empty until known. */
  webBase: string;
  /** The daemon's browser-handoff sign-in. */
  signIn(): void;
  /** The page around a document view: `IncidentPage` with `doc`. */
  docFrame(props: DocFrameProps): React.ReactElement;
}

/** The live binding. `App.tsx` writes; the host below reads per call. */
export const orgHostBindings: OrgHostBindings = {
  destination: { page: 'home' },
  patchQuery: () => undefined,
  navigate: () => undefined,
  signedIn: false,
  webBase: '',
  signIn: () => undefined,
  docFrame: () => {
    throw new Error('IncidentPage is not mounted yet');
  },
};

const withQuery = (dest: Destination, query?: Record<string, string>): Destination =>
  query && Object.keys(query).length > 0 ? { ...dest, query } : dest;

export function installEdgeOrgHost(): void {
  const b = orgHostBindings;
  configureOrgUi({
    href: {
      org: () => routeFor({ page: 'home' }),
      warroom: (slug, incident, sub) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'canvas', ...(sub ? { sub } : {}) }),
      postmortem: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'postmortem' }),
      comms: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms' }),
      // The retired Status tab is Comms on its Sent view (specs/20261018-ui-overhaul, T044).
      status: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms', query: { view: 'sent' } }),
      context: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'context' }),
      incidents: () => routeFor({ page: 'incidents' }),
      integrations: (_slug, section) => routeFor(withQuery({ page: 'integrations' }, section ? { section } : undefined)),
      grandbo: () => routeFor({ page: 'grandbo' }),
      architecture: () => routeFor({ page: 'architecture' }),
      resources: (_slug, key) => routeFor(withQuery({ page: 'resources' }, key ? { resource: key } : undefined)),
      settings: (_slug, section) => routeFor(withQuery({ page: 'settings' }, section ? { section } : undefined)),
      me: (_slug, tab) => routeFor(withQuery({ page: 'me' }, tab ? { tab } : undefined)),
      // A signed-out person in the panel signs in through the daemon; the
      // route is the home page, and `onSessionExpired` below does the rest.
      signIn: () => routeFor({ page: 'home' }),
    },
    handleLinkClick: (event, href) => {
      const dest = href ? destinationFromRoute(href) : undefined;
      event.preventDefault();
      if (dest) b.navigate(dest);
      else if (href) window.open(href, '_blank', 'noopener');
    },
    // `options.replace` is ignored: the panel keeps no history to leave a Back stop in.
    navigate: (href) => {
      const dest = destinationFromRoute(href);
      if (dest) b.navigate(dest);
    },
    openExternal: (url) => {
      window.open(url, '_blank', 'noopener');
    },
    readQuery: (key) => b.destination.query?.[key],
    readSearch: () => new URLSearchParams(b.destination.query ?? {}).toString(),
    writeQuery: (patch) => b.patchQuery(patch),
    appOrigin: () => b.webBase,
    sessionAvailable: () => b.signedIn,
    onSessionExpired: () => b.signIn(),
    docFrame: (props) => b.docFrame(props),
    // No analytics and no guided-demo card in the panel.
  });
}
