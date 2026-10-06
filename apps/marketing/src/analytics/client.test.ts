// client.test.ts: the ephemeral id matches /^lfv_[0-9a-f]{32}$/, is
// regenerated per init(), and track() no-ops when VITE_POSTHOG_KEY is unset;
// the SDK is configured to send nothing of its own beyond our allowlisted
// properties (landing review M1); CTA links carry the visit id and this visit's
// validated campaign tags (M5).
import posthog from 'posthog-js';
import {
  initAnalytics,
  track,
  getEphemeralId,
  decorateCtaHref,
  scrubEvent,
  isScrubbedProperty,
  buildInitOptions,
  AD_CLICK_ID_KEYS,
  __resetForTests,
} from './client';
import { EVENT_PROPS } from './events';

jest.mock('posthog-js', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    identify: jest.fn(),
    alias: jest.fn(),
    capture: jest.fn(),
  },
}));

const mockPosthog = posthog as unknown as {
  init: jest.Mock;
  identify: jest.Mock;
  alias: jest.Mock;
  capture: jest.Mock;
};

beforeEach(() => {
  __resetForTests();
  mockPosthog.init.mockClear();
  mockPosthog.identify.mockClear();
  mockPosthog.alias.mockClear();
  mockPosthog.capture.mockClear();
});

/** The options object the last `posthog.init` call received. */
function lastInitOptions(): Record<string, unknown> {
  const call = mockPosthog.init.mock.calls[mockPosthog.init.mock.calls.length - 1];
  return call[1] as Record<string, unknown>;
}

describe('ephemeral visitor id', () => {
  it('matches lfv_<32 hex chars>', () => {
    initAnalytics({ key: 'phc_test' });
    expect(getEphemeralId()).toMatch(/^lfv_[0-9a-f]{32}$/);
  });

  it('is regenerated on every init() call', () => {
    initAnalytics({ key: 'phc_test' });
    const first = getEphemeralId();
    initAnalytics({ key: 'phc_test' });
    const second = getEphemeralId();
    expect(first).not.toBe(second);
  });

  it('is minted even when analytics is unconfigured (no key)', () => {
    initAnalytics({});
    expect(getEphemeralId()).toMatch(/^lfv_[0-9a-f]{32}$/);
  });

  it('is the ANONYMOUS bootstrap distinct id, never identify()-ed or aliased', () => {
    initAnalytics({ key: 'phc_test' });
    expect(lastInitOptions().bootstrap).toEqual({
      distinctID: getEphemeralId(),
      isIdentifiedID: false,
    });
    expect(mockPosthog.identify).not.toHaveBeenCalled();
    expect(mockPosthog.alias).not.toHaveBeenCalled();
  });
});

describe('initAnalytics: no-op when unconfigured', () => {
  it('does not call posthog.init when the key is absent', () => {
    initAnalytics({});
    expect(mockPosthog.init).not.toHaveBeenCalled();
    expect(mockPosthog.identify).not.toHaveBeenCalled();
  });

  it('track() sends nothing when VITE_POSTHOG_KEY is unset', () => {
    initAnalytics({});
    track('landing.viewed', { route: '/', referrer_host: '', device: 'desktop' });
    expect(mockPosthog.capture).not.toHaveBeenCalled();
  });
});

describe('initAnalytics: configured', () => {
  it('calls posthog.init with the strict cookieless config', () => {
    initAnalytics({ key: 'phc_test', host: 'https://us.i.posthog.com' });
    expect(mockPosthog.init).toHaveBeenCalledWith(
      'phc_test',
      expect.objectContaining({
        api_host: 'https://us.i.posthog.com',
        persistence: 'memory',
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_session_recording: true,
        person_profiles: 'identified_only',
        property_denylist: expect.arrayContaining(['$ip', '$current_url', '$referrer']),
      }),
    );
  });

  it("turns off the SDK's own campaign, referrer, flags and surveys capture (M1)", () => {
    initAnalytics({ key: 'phc_test' });
    expect(lastInitOptions()).toEqual(
      expect.objectContaining({
        save_campaign_params: false,
        save_referrer: false,
        advanced_disable_flags: true,
        disable_surveys: true,
        mask_personal_data_properties: true,
        custom_personal_data_properties: ['token', 'refreshToken', 'ticket', 'invite', 'lf_v'],
      }),
    );
  });

  it('installs scrubEvent as before_send', () => {
    initAnalytics({ key: 'phc_test' });
    expect(lastInitOptions().before_send).toBe(scrubEvent);
  });

  it('buildInitOptions is what init receives', () => {
    initAnalytics({ key: 'phc_test', host: 'https://h.example' });
    const id = getEphemeralId() as string;
    expect(lastInitOptions()).toEqual(
      buildInitOptions({ key: 'phc_test', host: 'https://h.example' }, id),
    );
  });
});

describe('scrubEvent: the before_send hook', () => {
  const base = { uuid: 'u', event: 'landing.viewed' };

  it('removes the entry URL, referrer, raw user agent and first-touch copies from properties', () => {
    const out = scrubEvent({
      ...base,
      properties: {
        route: '/',
        referrer_host: 'linkedin.com',
        utm_campaign: 'poc1-li-il-a',
        utm_content: 'a-img1',
        $lib: 'web',
        $current_url: 'https://landfalls.ai/?utm_source=x&gclid=abc',
        $referrer: 'https://www.linkedin.com/feed/',
        $referring_domain: 'www.linkedin.com',
        $raw_user_agent: 'Mozilla/5.0',
        $session_entry_url: 'https://landfalls.ai/?gclid=abc',
        $session_entry_referrer: 'https://www.linkedin.com/feed/',
        $initial_current_url: 'https://landfalls.ai/',
        $initial_utm_source: 'linkedin',
      },
    });
    expect(out?.properties).toEqual({
      route: '/',
      referrer_host: 'linkedin.com',
      utm_campaign: 'poc1-li-il-a',
      utm_content: 'a-img1',
      $lib: 'web',
    });
  });

  // posthog-js sends a click id bare on an event (gclid) and as a first-touch
  // person property ($initial_gclid); it has no `$gclid` spelling. The shared
  // posture covers both real forms (libs/product-analytics browser-posture.spec).
  it('removes every ad click id, bare and as its first-touch and session copies', () => {
    const props: Record<string, string> = { route: '/' };
    for (const k of AD_CLICK_ID_KEYS) {
      props[k] = 'x';
      props[`$initial_${k}`] = 'x';
      props[`$session_entry_${k}`] = 'x';
    }
    const out = scrubEvent({ ...base, properties: props });
    expect(out?.properties).toEqual({ route: '/' });
  });

  it('scrubs $set and $set_once too', () => {
    const out = scrubEvent({
      ...base,
      properties: { route: '/' },
      $set: { $current_url: 'https://landfalls.ai/?x=1', keep: 1 },
      $set_once: {
        $initial_current_url: 'https://landfalls.ai/',
        $initial_person_info: { r: 'https://ref', u: 'https://landfalls.ai/?gclid=1' },
        $initial_gclid: 'abc',
        li_fat_id: 'abc',
        first_seen: 'kept',
      },
    });
    expect(out?.$set).toEqual({ keep: 1 });
    expect(out?.$set_once).toEqual({ first_seen: 'kept' });
  });

  it('scrubs a $set and $set_once nested in the properties (the SDK\'s own $set event shape)', () => {
    const out = scrubEvent({
      ...base,
      event: '$set',
      properties: {
        $set: { $current_url: 'https://landfalls.ai/?gclid=1', gclid: 'abc', keep_me: 'x' },
        $set_once: {
          $initial_referrer: 'https://www.linkedin.com/feed/',
          $initial_fbclid: 'abc',
          kept: true,
        },
        $raw_user_agent: 'Mozilla/5.0',
      },
    });
    expect(out?.properties).toEqual({
      $set: { keep_me: 'x' },
      $set_once: { kept: true },
    });
  });

  it('does not mutate the event it is given', () => {
    const event = { ...base, properties: { route: '/', $current_url: 'https://x' } };
    scrubEvent(event);
    expect(event.properties).toEqual({ route: '/', $current_url: 'https://x' });
  });

  it('passes a dropped (null) event through', () => {
    expect(scrubEvent(null)).toBeNull();
  });

  it('keeps every key the landing events allowlist', () => {
    for (const key of EVENT_PROPS['landing.viewed']) expect(isScrubbedProperty(key)).toBe(false);
    for (const key of EVENT_PROPS['landing.cta_clicked'])
      expect(isScrubbedProperty(key)).toBe(false);
    for (const key of EVENT_PROPS['landing.section_viewed'])
      expect(isScrubbedProperty(key)).toBe(false);
  });
});

describe('track(): the allowlist chokepoint', () => {
  it('sends only allowlisted properties', () => {
    initAnalytics({ key: 'phc_test' });
    track('landing.cta_clicked', { cta: 'hero_primary' });
    expect(mockPosthog.capture).toHaveBeenCalledWith('landing.cta_clicked', {
      cta: 'hero_primary',
    });
  });

  it('drops an unlisted property silently in production mode', () => {
    initAnalytics({ key: 'phc_test', dev: false });
    track('landing.cta_clicked', { cta: 'hero_primary', userId: 'x' } as never);
    expect(mockPosthog.capture).toHaveBeenCalledWith('landing.cta_clicked', {
      cta: 'hero_primary',
    });
  });

  it('throws in dev/test mode on an unlisted property', () => {
    initAnalytics({ key: 'phc_test', dev: true });
    expect(() =>
      track('landing.cta_clicked', { cta: 'hero_primary', userId: 'x' } as never),
    ).toThrow(/unlisted property/);
  });

  it('drops a full URL value silently in production mode ($current_url-shaped key is not even allowlisted)', () => {
    initAnalytics({ key: 'phc_test', dev: false });
    track('landing.viewed', {
      route: '/',
      referrer_host: 'google.com',
      device: 'desktop',
      $current_url: 'https://landfalls.ai/?x=1',
    } as never);
    expect(mockPosthog.capture).toHaveBeenCalledWith('landing.viewed', {
      route: '/',
      referrer_host: 'google.com',
      device: 'desktop',
    });
  });

  it('allows all five campaign tags on landing.viewed (M2)', () => {
    initAnalytics({ key: 'phc_test', dev: true });
    track('landing.viewed', {
      route: '/',
      referrer_host: '',
      device: 'mobile',
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_campaign: 'poc1-rd-sre-a',
      utm_content: 'a-img1',
      utm_term: 'sre',
    });
    expect(mockPosthog.capture).toHaveBeenCalledWith('landing.viewed', {
      route: '/',
      referrer_host: '',
      device: 'mobile',
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_campaign: 'poc1-rd-sre-a',
      utm_content: 'a-img1',
      utm_term: 'sre',
    });
  });

  it('skips the batch queue when asked (landing.viewed)', () => {
    initAnalytics({ key: 'phc_test' });
    track(
      'landing.viewed',
      { route: '/', referrer_host: '', device: 'desktop' },
      { sendInstantly: true },
    );
    expect(mockPosthog.capture).toHaveBeenCalledWith(
      'landing.viewed',
      { route: '/', referrer_host: '', device: 'desktop' },
      { send_instantly: true },
    );
  });
});

describe('decorateCtaHref', () => {
  it('appends ?lf_v=<ephemeralId> to an absolute URL', () => {
    initAnalytics({ key: 'phc_test' });
    const decorated = decorateCtaHref('https://app.landfalls.ai/');
    expect(decorated).toBe(`https://app.landfalls.ai/?lf_v=${getEphemeralId()}`);
  });

  it('preserves existing query params', () => {
    initAnalytics({ key: 'phc_test' });
    const decorated = decorateCtaHref('https://app.landfalls.ai/?start=create');
    const url = new URL(decorated);
    expect(url.searchParams.get('start')).toBe('create');
    expect(url.searchParams.get('lf_v')).toBe(getEphemeralId());
  });

  it('returns the href unchanged before initAnalytics() has run and with no campaign', () => {
    expect(decorateCtaHref('https://app.landfalls.ai/')).toBe('https://app.landfalls.ai/');
  });

  it("carries this visit's campaign tags alongside lf_v (M5)", () => {
    initAnalytics({ key: 'phc_test' });
    const decorated = decorateCtaHref('https://app.landfalls.ai/?start=create', {
      campaign: {
        utm_source: 'reddit',
        utm_medium: 'paid_social',
        utm_campaign: 'poc1-rd-sre-a',
        utm_content: 'a-img1',
        utm_term: 'sre',
      },
    });
    const url = new URL(decorated);
    expect(url.origin + url.pathname).toBe('https://app.landfalls.ai/');
    expect([...url.searchParams.keys()]).toEqual([
      'start',
      'lf_v',
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_content',
      'utm_term',
    ]);
    expect(url.searchParams.get('lf_v')).toBe(getEphemeralId());
    expect(url.searchParams.get('utm_campaign')).toBe('poc1-rd-sre-a');
    expect(url.searchParams.get('utm_term')).toBe('sre');
  });

  it('forwards only valid campaign values, and never an unknown key', () => {
    initAnalytics({ key: 'phc_test' });
    const decorated = decorateCtaHref('https://app.landfalls.ai/', {
      campaign: {
        utm_source: 'Reddit', // capital letter: dropped
        utm_medium: 'paid_social',
        utm_campaign: 'https://evil.example/x', // not a code: dropped
        utm_content: '0f8fad5b-d9cb-469f-a165-70867728950e', // UUID-shaped: dropped
        gclid: 'abc', // not a campaign key at all
      } as never,
    });
    const url = new URL(decorated);
    expect([...url.searchParams.keys()]).toEqual(['lf_v', 'utm_medium']);
  });

  it('adds campaign tags even before init (no visit id yet)', () => {
    const decorated = decorateCtaHref('https://app.landfalls.ai/', {
      campaign: { utm_source: 'linkedin' },
    });
    expect(decorated).toBe('https://app.landfalls.ai/?utm_source=linkedin');
  });

  it('leaves lf_v off links to sites that do not adopt it (visitId: false)', () => {
    initAnalytics({ key: 'phc_test' });
    expect(decorateCtaHref('https://docs.landfalls.ai/getting-started', { visitId: false })).toBe(
      'https://docs.landfalls.ai/getting-started',
    );
    expect(
      decorateCtaHref('https://docs.landfalls.ai/getting-started', {
        visitId: false,
        campaign: { utm_campaign: 'poc1-li-il-b' },
      }),
    ).toBe('https://docs.landfalls.ai/getting-started?utm_campaign=poc1-li-il-b');
  });

  it('returns an unparseable href unchanged', () => {
    initAnalytics({ key: 'phc_test' });
    expect(decorateCtaHref('not a url')).toBe('not a url');
  });

  it('resolves a relative href against base', () => {
    initAnalytics({ key: 'phc_test' });
    expect(decorateCtaHref('/x', { base: 'https://app.landfalls.ai' })).toBe(
      `https://app.landfalls.ai/x?lf_v=${getEphemeralId()}`,
    );
  });
});
