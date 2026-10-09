// campaign.spec.ts: the server half of the campaign-code rule, and the
// allowlists that let the codes through (paid-test measurement, 2026-10-06,
// items M2 and M5).
import {
  BROWSER_EVENT_PROPS,
  CAMPAIGN_KEYS,
  EVENT_PROPS,
  SERVER_EVENT_PROPS,
  redactProps,
  sanitizeCampaign,
} from '../src';

describe('sanitizeCampaign(): validate again on the server', () => {
  it('keeps the five campaign keys with valid values', () => {
    expect(
      sanitizeCampaign({
        utm_source: 'reddit',
        utm_medium: 'paid_social',
        utm_campaign: 'poc1-rd-sre-a',
        utm_content: 'a-img1',
        utm_term: 'sre.platform',
      }),
    ).toEqual({
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_campaign: 'poc1-rd-sre-a',
      utm_content: 'a-img1',
      utm_term: 'sre.platform',
    });
  });

  it('never keeps anything but a campaign key', () => {
    expect(
      sanitizeCampaign({
        utm_source: 'reddit',
        gclid: 'g1',
        email: 'a@b.com',
        lf_v: 'lfv_0123456789abcdef0123456789abcdef',
        __proto__: { utm_medium: 'inherited' },
      }),
    ).toEqual({ utm_source: 'reddit' });
  });

  it('drops values that break the rule', () => {
    expect(
      sanitizeCampaign({
        utm_source: 'Reddit',
        utm_medium: 'paid social',
        utm_campaign: 'a'.repeat(65),
        utm_content: 42,
        utm_term: { nested: 'x' },
      }),
    ).toBeNull();
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'utm_source=reddit'],
    ['an array', [{ utm_source: 'reddit' }]],
    ['a number', 7],
    ['an empty object', {}],
  ])('returns null for %s, and never throws', (_label, input) => {
    expect(sanitizeCampaign(input)).toBeNull();
  });
});

describe('allowlists widened for campaign codes', () => {
  const utm = [...CAMPAIGN_KEYS];

  it('landing.viewed takes all five codes, including utm_content and utm_term', () => {
    expect(BROWSER_EVENT_PROPS['landing.viewed']).toEqual(
      expect.arrayContaining(['route', 'referrer_host', 'device', ...utm]),
    );
  });

  it('docs.page_viewed takes all five codes', () => {
    expect(BROWSER_EVENT_PROPS['docs.page_viewed']).toEqual(['route', ...utm]);
  });

  it('server signup.completed and org.created take all five codes', () => {
    expect(SERVER_EVENT_PROPS['signup.completed']).toEqual(['method', ...utm]);
    expect(SERVER_EVENT_PROPS['org.created']).toEqual(['source', ...utm]);
  });

  it('no other event takes a campaign code (they ride only where the plan reads them)', () => {
    const carriers = new Set(['landing.viewed', 'docs.page_viewed', 'signup.completed', 'org.created']);
    for (const [event, keys] of Object.entries(EVENT_PROPS)) {
      if (carriers.has(event)) continue;
      expect({ event, keys: keys.filter((k) => utm.includes(k as (typeof utm)[number])) }).toEqual({ event, keys: [] });
    }
  });
});

describe('redactProps(): the reference chokepoint drops invalid campaign values', () => {
  it('keeps a valid code and drops an invalid one, in strict mode too', () => {
    expect(
      redactProps(
        'landing.viewed',
        { route: '/', referrer_host: '', device: 'mobile', utm_source: 'reddit', utm_content: 'Has Spaces' },
        { strict: true },
      ),
    ).toEqual({ route: '/', referrer_host: '', device: 'mobile', utm_source: 'reddit' });
  });
});
