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
    status: (slug, incident) => q({ status: '1', slug, incident }),
    context: (slug, incident) => q({ context: '1', slug, incident }),
  },
});
