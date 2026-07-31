// client.test.ts — the ephemeral id matches /^lfv_[0-9a-f]{32}$/, is
// regenerated per init(), and track() no-ops when VITE_POSTHOG_KEY is unset.
import posthog from 'posthog-js';
import {
  initAnalytics,
  track,
  getEphemeralId,
  decorateCtaHref,
  __resetForTests,
} from './client';

jest.mock('posthog-js', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    identify: jest.fn(),
    capture: jest.fn(),
  },
}));

const mockPosthog = posthog as unknown as {
  init: jest.Mock;
  identify: jest.Mock;
  capture: jest.Mock;
};

beforeEach(() => {
  __resetForTests();
  mockPosthog.init.mockClear();
  mockPosthog.identify.mockClear();
  mockPosthog.capture.mockClear();
});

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

  it('is identified with posthog on init when a key is present', () => {
    initAnalytics({ key: 'phc_test' });
    expect(mockPosthog.identify).toHaveBeenCalledWith(getEphemeralId());
  });
});

describe('initAnalytics — no-op when unconfigured', () => {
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

describe('initAnalytics — configured', () => {
  it('calls posthog.init with the strict cookieless config', () => {
    initAnalytics({ key: 'phc_test', host: 'https://eu.i.posthog.com' });
    expect(mockPosthog.init).toHaveBeenCalledWith(
      'phc_test',
      expect.objectContaining({
        api_host: 'https://eu.i.posthog.com',
        persistence: 'memory',
        autocapture: false,
        capture_pageview: false,
        disable_session_recording: true,
        person_profiles: 'identified_only',
        property_denylist: expect.arrayContaining(['$ip', '$current_url', '$referrer']),
      }),
    );
  });
});

describe('track() — the allowlist chokepoint', () => {
  it('sends only allowlisted properties', () => {
    initAnalytics({ key: 'phc_test' });
    track('landing.cta_clicked', { cta: 'hero_primary' });
    expect(mockPosthog.capture).toHaveBeenCalledWith('landing.cta_clicked', { cta: 'hero_primary' });
  });

  it('drops an unlisted property silently in production mode', () => {
    initAnalytics({ key: 'phc_test', dev: false });
    track('landing.cta_clicked', { cta: 'hero_primary', userId: 'x' } as never);
    expect(mockPosthog.capture).toHaveBeenCalledWith('landing.cta_clicked', { cta: 'hero_primary' });
  });

  it('throws in dev/test mode on an unlisted property', () => {
    initAnalytics({ key: 'phc_test', dev: true });
    expect(() => track('landing.cta_clicked', { cta: 'hero_primary', userId: 'x' } as never)).toThrow(
      /unlisted property/,
    );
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
});

describe('decorateCtaHref', () => {
  it('appends ?lf_v=<ephemeralId> to an absolute URL', () => {
    initAnalytics({ key: 'phc_test' });
    const decorated = decorateCtaHref('https://app.landfalls.ai/');
    expect(decorated).toBe(`https://app.landfalls.ai/?lf_v=${getEphemeralId()}`);
  });

  it('preserves existing query params', () => {
    initAnalytics({ key: 'phc_test' });
    const decorated = decorateCtaHref('https://app.landfalls.ai/?utm_source=x');
    expect(decorated).toContain('utm_source=x');
    expect(decorated).toContain(`lf_v=${getEphemeralId()}`);
  });

  it('returns the href unchanged before initAnalytics() has run', () => {
    expect(decorateCtaHref('https://app.landfalls.ai/')).toBe('https://app.landfalls.ai/');
  });
});
