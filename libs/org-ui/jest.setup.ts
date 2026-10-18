// Test setup for @landfall/org-ui: the same minimal browser globals and the
// same fake war-room host `libs/warroom-ui/jest.setup.ts` installs, because
// every page here reaches the API through warroom-ui's host seam and
// `warRoomHost()` throws when unconfigured — deliberately (see
// libs/warroom-ui/src/host.ts). A test is a host like any other.
class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.has(k) ? (this.store.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, String(v));
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
  clear(): void {
    this.store.clear();
  }
}

const g = globalThis as unknown as {
  window?: { localStorage: MemoryStorage; innerWidth: number };
  localStorage?: MemoryStorage;
};
if (!g.window) {
  g.window = { localStorage: new MemoryStorage(), innerWidth: 1440 };
}
if (!g.localStorage) {
  g.localStorage = g.window.localStorage;
}

import { configureWarRoomUi } from '@landfall/warroom-ui';

const q = (params: Record<string, string | undefined>): string =>
  `/?${Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')}`;

configureWarRoomUi({
  apiBase: 'http://org-ui.test',
  getAccessToken: () => null,
  href: {
    org: (slug) => q({ org: '1', slug }),
    warroom: (slug, incident, sub) =>
      q(sub ? { warroom: '1', slug, incident, sub } : { warroom: '1', slug, incident }),
    postmortem: (slug, incident) => q({ postmortem: '1', slug, incident }),
    comms: (slug, incident) => q({ comms: '1', slug, incident }),
    // The retired Status tab: Comms on its Sent view (specs/20261018-ui-overhaul, T044).
    status: (slug, incident) => q({ comms: '1', slug, incident, view: 'sent' }),
    context: (slug, incident) => q({ context: '1', slug, incident }),
  },
});

// The org-level host, faked the same way (specs/20260914-090029-edge-desktop-
// parity, research R4): routes that build the web's query-string addresses,
// an in-memory query map for sections and filters, no session, and a doc
// frame that just renders the document.
import React from 'react';
import { configureOrgUi } from './src/host';

const query = new Map<string, string>();
configureOrgUi({
  href: {
    org: (slug) => q({ org: '1', slug }),
    warroom: (slug, incident, sub) => q(sub ? { warroom: '1', slug, incident, sub } : { warroom: '1', slug, incident }),
    postmortem: (slug, incident) => q({ postmortem: '1', slug, incident }),
    comms: (slug, incident) => q({ comms: '1', slug, incident }),
    // The retired Status tab: Comms on its Sent view (specs/20261018-ui-overhaul, T044).
    status: (slug, incident) => q({ comms: '1', slug, incident, view: 'sent' }),
    context: (slug, incident) => q({ context: '1', slug, incident }),
    incidents: (slug) => q({ org: '1', slug, tab: 'incidents' }),
    integrations: (slug, section) => q({ org: '1', slug, tab: 'integrations', section }),
    grandbo: (slug) => q({ org: '1', slug, tab: 'grandbo' }),
    architecture: (slug) => q({ org: '1', slug, tab: 'architecture' }),
    resources: (slug, key) => q(key ? { org: '1', slug, tab: 'resources', resource: key } : { org: '1', slug, tab: 'resources' }),
    settings: (slug, section) => q({ org: '1', slug, tab: 'settings', section }),
    me: (slug, tab) => q({ me: '1', slug, tab }),
    signIn: (returnTo) => q({ returnTo }),
  },
  handleLinkClick: () => undefined,
  navigate: () => undefined,
  openExternal: () => undefined,
  readQuery: (key) => query.get(key),
  readSearch: () => [...query.entries()].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&'),
  writeQuery: (patch) => {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) query.delete(k);
      else query.set(k, v);
    }
  },
  appOrigin: () => 'http://org-ui.test',
  sessionAvailable: () => false,
  onSessionExpired: () => undefined,
  docFrame: ({ doc }) => React.createElement('div', { 'data-testid': 'doc-frame' }, doc.children),
});
