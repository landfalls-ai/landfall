// orgRecall.test.ts — feature 045, SC-008 / SC-012 / FR-013.
//
// SC-008 says the stored payload must be "asserted, not eyeballed". So the
// central test reads the raw string out of localStorage and checks its KEY SET
// exactly — not that it "looks about right", and not that a couple of forbidden
// substrings happen to be absent. A new field added carelessly fails it.

import {
  MAX_RECALLED_ORGS,
  RECALL_TTL_DAYS,
  clearRecalledOrgs,
  forgetOrg,
  listRecalledOrgs,
  rememberOrg,
} from './orgRecall';

const KEY = 'landfall.recentOrgs';
const DAY = 24 * 60 * 60 * 1000;

function raw(): string | null {
  return window.localStorage.getItem(KEY);
}

beforeEach(() => {
  window.localStorage.removeItem(KEY);
});

describe('what is stored (SC-008)', () => {
  it('contains EXACTLY {slug, displayName, lastUsedAt} — nothing else', () => {
    rememberOrg('acme', 'Acme');

    const stored = JSON.parse(raw() as string) as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(Object.keys(stored[0]).sort()).toEqual(['displayName', 'lastUsedAt', 'slug']);
    expect(stored[0]).toMatchObject({ slug: 'acme', displayName: 'Acme' });
  });

  it('contains no email, no user or organization id, and no token', () => {
    // The signature makes this structural — there is no parameter to pass any
    // of them through — but the assertion is cheap and the requirement is
    // explicit, so it is checked rather than argued.
    rememberOrg('acme', 'Acme');
    const body = raw() as string;
    expect(body).not.toMatch(/@/); // no email
    expect(body).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i); // no uuid
    expect(body).not.toMatch(/token|Bearer|eyJ/i); // no credential
  });
});

describe('bounds (SC-012)', () => {
  it('never keeps more than five entries, newest first', () => {
    const now = Date.now();
    ['a', 'b', 'c', 'd', 'e', 'f'].forEach((slug, i) => {
      rememberOrg(slug, slug.toUpperCase(), now + i * 1000);
    });

    const list = listRecalledOrgs(now + 10_000);
    expect(list).toHaveLength(MAX_RECALLED_ORGS);
    expect(list.map((e) => e.slug)).toEqual(['f', 'e', 'd', 'c', 'b']);
  });

  it('drops an entry older than 90 days ON READ, and rewrites the pruned list', () => {
    const now = Date.now();
    rememberOrg('stale', 'Stale', now - (RECALL_TTL_DAYS + 1) * DAY);
    rememberOrg('fresh', 'Fresh', now);

    expect(listRecalledOrgs(now).map((e) => e.slug)).toEqual(['fresh']);
    // The prune is persisted — a device that is never written to again still
    // forgets, rather than waiting for the next write to tidy up.
    expect(raw()).not.toContain('stale');
  });

  it('re-entering an organization moves it to the front without duplicating it', () => {
    const now = Date.now();
    rememberOrg('acme', 'Acme', now);
    rememberOrg('globex', 'Globex', now + 1000);
    rememberOrg('acme', 'Acme', now + 2000);

    expect(listRecalledOrgs(now + 3000).map((e) => e.slug)).toEqual(['acme', 'globex']);
  });
});

describe('removal leaves nothing behind (FR-013)', () => {
  it('removing the last entry removes the storage KEY, not just its contents', () => {
    rememberOrg('acme', 'Acme');
    forgetOrg('acme');
    // An empty array would still be a trace of which organizations were used.
    expect(raw()).toBeNull();
    expect(listRecalledOrgs()).toEqual([]);
  });

  it('removing one of several leaves the others', () => {
    const now = Date.now();
    rememberOrg('acme', 'Acme', now);
    rememberOrg('globex', 'Globex', now + 1000);
    forgetOrg('acme', now + 2000);
    expect(listRecalledOrgs(now + 3000).map((e) => e.slug)).toEqual(['globex']);
  });

  it('clearRecalledOrgs empties everything', () => {
    rememberOrg('acme', 'Acme');
    clearRecalledOrgs();
    expect(raw()).toBeNull();
  });
});

describe('a stored value is untrusted input', () => {
  it('returns an empty list for malformed JSON', () => {
    window.localStorage.setItem(KEY, 'not json{');
    expect(listRecalledOrgs()).toEqual([]);
  });

  it('discards entries that are not the expected shape', () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify([
        { slug: 'ok', displayName: 'OK', lastUsedAt: new Date().toISOString() },
        { slug: 'no-date', displayName: 'X', lastUsedAt: 'not-a-date' },
        { displayName: 'no slug', lastUsedAt: new Date().toISOString() },
        'a bare string',
        null,
      ]),
    );
    expect(listRecalledOrgs().map((e) => e.slug)).toEqual(['ok']);
  });

  it('returns an empty list when the stored value is not an array', () => {
    window.localStorage.setItem(KEY, JSON.stringify({ slug: 'acme' }));
    expect(listRecalledOrgs()).toEqual([]);
  });
});
