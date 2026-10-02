// useDemoParam.test.ts — the catalog's open state lives in the address as
// `&demo=1`: opening pushes one history entry (so Back closes it), closing by
// hand goes Back over that entry, and a page opened from a link that already
// carries `&demo=1` is closed by rewriting the address in place.
import { __resetDemoParamForTests, closeDemoCatalog, openDemoCatalog } from './useDemoParam';

interface Entry {
  url: string;
  state: unknown;
}

/** A browser history small enough to reason about. */
function fakeBrowser(startUrl: string): { entries: Entry[]; index: () => number; url: () => string; restore: () => void } {
  const entries: Entry[] = [{ url: startUrl, state: null }];
  let i = 0;
  const popListeners = new Set<() => void>();
  const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
  const location = {
    get pathname(): string {
      return entries[i]!.url.split('?')[0]!;
    },
    get search(): string {
      const q = entries[i]!.url.split('?')[1];
      return q ? `?${q}` : '';
    },
  };
  const history = {
    get state(): unknown {
      return entries[i]!.state;
    },
    pushState(state: unknown, _unused: string, url: string): void {
      entries.splice(i + 1);
      entries.push({ url, state });
      i = entries.length - 1;
    },
    replaceState(state: unknown, _unused: string, url: string): void {
      entries[i] = { url, state };
    },
    back(): void {
      if (i === 0) return;
      i -= 1;
      for (const l of [...popListeners]) l();
    },
  };
  win['location'] = location;
  win['history'] = history;
  win['addEventListener'] = (type: string, l: () => void) => {
    if (type === 'popstate') popListeners.add(l);
  };
  win['removeEventListener'] = (type: string, l: () => void) => {
    if (type === 'popstate') popListeners.delete(l);
  };
  return {
    entries,
    index: () => i,
    url: () => entries[i]!.url,
    restore: () => {
      delete win['location'];
      delete win['history'];
      delete win['addEventListener'];
      delete win['removeEventListener'];
    },
  };
}

describe('the demo catalog in the address', () => {
  let browser: ReturnType<typeof fakeBrowser> | null = null;
  afterEach(() => {
    browser?.restore();
    browser = null;
    __resetDemoParamForTests();
  });

  it('opening pushes one entry with demo=1 and keeps the rest of the address', () => {
    browser = fakeBrowser('/?org=1&slug=acme&tab=incidents');
    openDemoCatalog();
    expect(browser.entries).toHaveLength(2);
    expect(browser.url()).toBe('/?org=1&slug=acme&tab=incidents&demo=1');
    // Opening twice does not stack entries.
    openDemoCatalog();
    expect(browser.entries).toHaveLength(2);
  });

  it('closing by hand goes Back over the entry it pushed', () => {
    browser = fakeBrowser('/?org=1&slug=acme&tab=incidents');
    openDemoCatalog();
    closeDemoCatalog();
    expect(browser.index()).toBe(0);
    expect(browser.url()).toBe('/?org=1&slug=acme&tab=incidents');
  });

  it('a linked page (already demo=1) closes by rewriting the address, leaving history alone', () => {
    browser = fakeBrowser('/?org=1&slug=acme&tab=incidents&demo=1');
    closeDemoCatalog();
    expect(browser.entries).toHaveLength(1);
    expect(browser.url()).toBe('/?org=1&slug=acme&tab=incidents');
    // Closing when it is not open does nothing.
    closeDemoCatalog();
    expect(browser.entries).toHaveLength(1);
  });

  it('with no address to keep it in, it still opens and closes', () => {
    openDemoCatalog();
    closeDemoCatalog();
    // No throw is the assertion: unit tests of the button run exactly this path.
    expect(true).toBe(true);
  });
});
