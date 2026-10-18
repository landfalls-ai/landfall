// Minimal browser-ish globals for pure web unit tests running under the node
// jest environment (no jsdom in this repo). Only what the layout modules touch.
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

// ---------------------------------------------------------------------------
// A TEST HOST for `@landfall/warroom-ui` (Landfall Edge T015b).
// ---------------------------------------------------------------------------
//
// `warRoomHost()` throws when unconfigured, deliberately — see `src/host.ts`.
// A test is a host like any other, so it configures one here rather than the
// lib growing a silent default to keep tests happy. That would have been the
// worst outcome available: the default would then also apply in production, and
// a panel that forgot to configure would render an empty war room against
// `http://localhost:3001` instead of failing at startup.
//
// The values are deliberately obvious fakes. The specs that render components
// assert on structure and copy, not on URLs, and a realistic-looking origin here
// would make a test that accidentally asserted one look correct.
import { configureWarRoomUi } from './src/host';

const q = (params: Record<string, string | undefined>): string =>
  `/?${Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')}`;

configureWarRoomUi({
  apiBase: 'http://warroom-ui.test',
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
