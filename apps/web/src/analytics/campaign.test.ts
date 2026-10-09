// campaign.test.ts: the visit's campaign codes are read once, validated, and
// held in memory only (paid-test measurement, 2026-10-06, M5).
import { getVisitCampaign, rememberVisitCampaign, __resetVisitCampaignForTests } from './campaign';

beforeEach(() => {
  __resetVisitCampaignForTests();
});

describe('rememberVisitCampaign()', () => {
  it('keeps the five campaign keys with valid values', () => {
    rememberVisitCampaign(
      '?lf_v=lfv_0123456789abcdef0123456789abcdef&start=create&utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sre-a&utm_content=a-img1&utm_term=sre',
    );
    expect(getVisitCampaign()).toEqual({
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_campaign: 'poc1-rd-sre-a',
      utm_content: 'a-img1',
      utm_term: 'sre',
    });
  });

  it('never keeps a click id or anything else from the address', () => {
    rememberVisitCampaign('?gclid=g1&fbclid=f1&li_fat_id=x&email=a%40b.com&utm_source=reddit');
    expect(getVisitCampaign()).toEqual({ utm_source: 'reddit' });
  });

  it('drops an invalid value (uppercase, spaces, slashes, over 64 characters)', () => {
    rememberVisitCampaign(
      `?utm_source=Reddit&utm_medium=paid%20social&utm_campaign=a/b&utm_content=${'x'.repeat(65)}`,
    );
    expect(getVisitCampaign()).toBeNull();
  });

  it('returns a copy, so a caller cannot change what the next registration sends', () => {
    rememberVisitCampaign('?utm_source=reddit');
    const codes = getVisitCampaign();
    if (codes) codes.utm_source = 'tampered';
    expect(getVisitCampaign()).toEqual({ utm_source: 'reddit' });
  });

  it('writes nothing to browser storage', () => {
    const storage = { setItem: jest.fn(), getItem: jest.fn(), removeItem: jest.fn() };
    const g = globalThis as unknown as { localStorage?: unknown; sessionStorage?: unknown };
    const saved = { localStorage: g.localStorage, sessionStorage: g.sessionStorage };
    g.localStorage = storage;
    g.sessionStorage = storage;
    try {
      rememberVisitCampaign('?utm_source=reddit');
      getVisitCampaign();
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.getItem).not.toHaveBeenCalled();
    } finally {
      g.localStorage = saved.localStorage;
      g.sessionStorage = saved.sessionStorage;
    }
  });

  it('reads window.location when no query string is passed, and tolerates no window', () => {
    const g = globalThis as unknown as { window?: unknown };
    const saved = g.window;
    try {
      g.window = { location: { search: '?utm_campaign=poc1-test' } };
      rememberVisitCampaign();
      expect(getVisitCampaign()).toEqual({ utm_campaign: 'poc1-test' });
      delete g.window;
      expect(() => rememberVisitCampaign()).not.toThrow();
    } finally {
      g.window = saved;
    }
  });
});
