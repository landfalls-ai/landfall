// client.test.ts — track() drops unlisted properties, throws in dev/test on a
// UUID-shaped value, and is a complete no-op (no SDK load, no network) when
// VITE_POSTHOG_KEY is unset. Also covers the lf_v handoff (T033), the
// 2026-10-06 privacy options and before_send scrub (M1), and the visit's
// campaign codes being read at load (M5).
import posthog from 'posthog-js';
import {
  initAnalytics,
  track,
  identify,
  parseLfV,
  stripLfVFromUrl,
  scrubForApp,
  __resetForTests,
} from './client';
import { getVisitCampaign, __resetVisitCampaignForTests } from './campaign';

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
  __resetVisitCampaignForTests();
  mockPosthog.init.mockClear();
  mockPosthog.identify.mockClear();
  mockPosthog.alias.mockClear();
  mockPosthog.capture.mockClear();
});

describe('initAnalytics — no-op when unconfigured', () => {
  it('does not call posthog.init when the key is absent', () => {
    initAnalytics({});
    expect(mockPosthog.init).not.toHaveBeenCalled();
  });

  it('track() sends nothing (no SDK call at all) when analytics was never enabled', () => {
    initAnalytics({});
    track('demo.skipped', { steps_completed: 1 });
    expect(mockPosthog.capture).not.toHaveBeenCalled();
  });

  it('identify() sends nothing when analytics was never enabled', () => {
    initAnalytics({});
    identify('lf_abcdef0123456789');
    expect(mockPosthog.identify).not.toHaveBeenCalled();
  });
});

describe('initAnalytics — configured', () => {
  it('calls posthog.init with the strict cookieless config when a key is present', () => {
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

  // 2026-10-06 (M1): what the payload probe showed leaking, turned off.
  it('turns off campaign and referrer capture, flags and surveys, and masks URL secrets', () => {
    initAnalytics({ key: 'phc_test', host: 'https://us.i.posthog.com' });
    const options = mockPosthog.init.mock.calls[0][1];
    expect(options).toEqual(
      expect.objectContaining({
        save_campaign_params: false,
        save_referrer: false,
        advanced_disable_flags: true,
        disable_surveys: true,
        disableDeviceModel: true,
        mask_personal_data_properties: true,
        custom_personal_data_properties: ['token', 'refreshToken', 'ticket', 'invite', 'lf_v'],
        before_send: scrubForApp,
      }),
    );
    // No bootstrap unless the visit arrived with a valid lf_v.
    expect(options).not.toHaveProperty('bootstrap');
  });
});

describe('before_send: the scrub (M1)', () => {
  it('strips URLs, referrers, the user agent, click ids, session-entry and initial props, and the app path', () => {
    const out = scrubForApp({
      event: 'signup.started',
      properties: {
        token: 'phc_test',
        distinct_id: 'lfv_0123456789abcdef0123456789abcdef',
        method: 'password',
        $host: 'app.landfalls.ai',
        $pathname: '/o/acme/incidents/1/share/redeem',
        $current_url: 'https://app.landfalls.ai/auth/sso/complete?token=t&refreshToken=r',
        $referrer: 'https://landfalls.ai/',
        $referring_domain: 'landfalls.ai',
        $raw_user_agent: 'Mozilla/5.0',
        $session_entry_url: 'https://app.landfalls.ai/?start=create&gclid=g1',
        gclid: 'g1',
        li_fat_id: 'abc',
        $set: { $pathname: '/o/acme', $os: 'iOS' },
      },
      $set: { $current_url: 'https://app.landfalls.ai/?ticket=x', $pathname: '/o/acme' },
      $set_once: { $initial_current_url: 'https://app.landfalls.ai/?invite=x', $initial_referrer: 'x' },
    });
    expect(out?.properties).toEqual({
      token: 'phc_test',
      distinct_id: 'lfv_0123456789abcdef0123456789abcdef',
      method: 'password',
      $host: 'app.landfalls.ai',
      $set: { $os: 'iOS' },
    });
    expect(out?.$set).toEqual({});
    expect(out?.$set_once).toEqual({});
  });

  it('passes a dropped event (null) through', () => {
    expect(scrubForApp(null)).toBeNull();
  });
});

describe('track() — the allowlist chokepoint', () => {
  beforeEach(() => {
    initAnalytics({ key: 'phc_test' });
  });

  it('sends only allowlisted properties', () => {
    track('demo.skipped', { steps_completed: 2 });
    expect(mockPosthog.capture).toHaveBeenCalledWith('demo.skipped', { steps_completed: 2 });
  });

  it('drops an unlisted property silently in production mode', () => {
    initAnalytics({ key: 'phc_test', dev: false });
    track('warroom.opened', { is_demo: false, orgId: 'x' } as never);
    expect(mockPosthog.capture).toHaveBeenCalledWith('warroom.opened', { is_demo: false });
  });

  it('throws in dev/test mode on an unlisted property', () => {
    initAnalytics({ key: 'phc_test', dev: true });
    expect(() => track('warroom.opened', { is_demo: false, orgId: 'x' } as never)).toThrow(
      /unlisted property/,
    );
  });

  // `demo.step_completed` here rather than `onboarding.step_viewed`: the
  // 2026-08-17 fix removed the latter's `step`/`index` props (constants
  // masquerading as dimensions), and this pair needs an allowlisted string
  // key to prove the value check on.
  it('drops a UUID-shaped value silently in production mode', () => {
    initAnalytics({ key: 'phc_test', dev: false });
    track('demo.step_completed', {
      step: '8f3c1a2b-4d5e-4f60-9a1b-2c3d4e5f6a7b',
    } as never);
    expect(mockPosthog.capture).toHaveBeenCalledWith('demo.step_completed', {});
  });

  it('throws in dev/test mode on a UUID-shaped value', () => {
    initAnalytics({ key: 'phc_test', dev: true });
    expect(() =>
      track('demo.step_completed', { step: '8f3c1a2b-4d5e-4f60-9a1b-2c3d4e5f6a7b' } as never),
    ).toThrow(/UUID-shaped/);
  });
});

describe('identify()', () => {
  it('calls posthog.identify with the given distinct id once enabled', () => {
    initAnalytics({ key: 'phc_test' });
    identify('lf_abcdef0123456789');
    expect(mockPosthog.identify).toHaveBeenCalledWith('lf_abcdef0123456789');
  });

  it('is a no-op for a null/undefined id', () => {
    initAnalytics({ key: 'phc_test' });
    identify(null);
    identify(undefined);
    expect(mockPosthog.identify).not.toHaveBeenCalled();
  });

  // 2026-08-17: the chokepoint itself refuses a raw UUID as the person.
  // Callers that skip shouldIdentify() (OnboardingFlow identifies straight
  // from its own /me response) get the same guarantee.
  it('refuses to identify with a UUID-shaped id', () => {
    initAnalytics({ key: 'phc_test' });
    identify('8f3c1a2b-4d5e-4f60-9a1b-2c3d4e5f6a7b');
    expect(mockPosthog.identify).not.toHaveBeenCalled();
  });
});

describe('lf_v handoff (T033)', () => {
  it('parseLfV adopts a well-formed lfv_ value', () => {
    const id = `lfv_${'a1'.repeat(16)}`;
    expect(parseLfV(`?lf_v=${id}`)).toBe(id);
  });

  it('parseLfV ignores a malformed value entirely', () => {
    expect(parseLfV('?lf_v=not-a-valid-id')).toBeNull();
    expect(parseLfV('?lf_v=lfv_tooshort')).toBeNull();
  });

  it('parseLfV returns null when absent', () => {
    expect(parseLfV('')).toBeNull();
    expect(parseLfV('?other=1')).toBeNull();
  });

  it('stripLfVFromUrl removes lf_v but preserves every other param, path, and hash', () => {
    const id = `lfv_${'b2'.repeat(16)}`;
    const stripped = stripLfVFromUrl(`https://app.landfalls.ai/onboarding?lf_v=${id}&utm_source=x#top`);
    expect(stripped).toBe('/onboarding?utm_source=x#top');
    expect(stripped).not.toContain('lf_v');
    expect(stripped).not.toContain(id);
  });

  it('stripLfVFromUrl on a URL with only lf_v produces a bare path', () => {
    const id = `lfv_${'c3'.repeat(16)}`;
    expect(stripLfVFromUrl(`https://app.landfalls.ai/?lf_v=${id}`)).toBe('/');
  });
});

describe('joining the marketing visit to the account (2026-10-06, M5)', () => {
  // The defect this replaces: the marketing site identified the visitor as
  // lfv_…, this app identified again as lf_…, and an alias() tried to link the
  // two. PostHog refuses that merge once the server's own events have created
  // lf_… (cannot_merge_already_identified), and an ad blocker drops the alias
  // outright. Now lfv_… is BOOTSTRAPPED as an anonymous distinct id, so the
  // later identify(lf_…) is PostHog's ordinary anonymous-to-identified merge.
  const VISIT = 'lfv_0123456789abcdef0123456789abcdef';
  const PSEUDONYM = 'lf_0123456789abcdef';

  // This suite runs without jsdom (see the file header: the pure helpers are
  // deliberately testable with Node globals alone). The adoption path reads
  // window.location/history, so stub exactly those two rather than pulling a
  // DOM implementation in for a handful of assertions.
  let replaceState: jest.Mock;
  function stubWindow(search: string): void {
    replaceState = jest.fn();
    (globalThis as unknown as { window: unknown }).window = {
      location: { search, href: `https://app.example.invalid/${search}` },
      history: { replaceState },
    };
  }

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  function arriveFromMarketing(extra = ''): void {
    stubWindow(`?lf_v=${VISIT}&start=create${extra}`);
    initAnalytics({ key: 'phc_test', host: 'https://example.invalid' });
  }

  it('bootstraps the visit id as an ANONYMOUS distinct id instead of identifying it', () => {
    arriveFromMarketing();
    expect(mockPosthog.init).toHaveBeenCalledWith(
      'phc_test',
      expect.objectContaining({ bootstrap: { distinctID: VISIT, isIdentifiedID: false } }),
    );
    expect(mockPosthog.identify).not.toHaveBeenCalled();
  });

  it('identifying the account is a plain identify(), with no alias() at all', () => {
    arriveFromMarketing();
    identify(PSEUDONYM);
    expect(mockPosthog.identify).toHaveBeenCalledTimes(1);
    expect(mockPosthog.identify).toHaveBeenCalledWith(PSEUDONYM);
    expect(mockPosthog.alias).not.toHaveBeenCalled();
  });

  it('strips lf_v from the address bar, keeping every other parameter', () => {
    arriveFromMarketing('&utm_source=reddit');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?start=create&utm_source=reddit');
  });

  it('strips lf_v even when analytics is not configured', () => {
    stubWindow(`?lf_v=${VISIT}`);
    initAnalytics({});
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(mockPosthog.init).not.toHaveBeenCalled();
  });

  it('ignores a malformed lf_v: no bootstrap, address untouched', () => {
    stubWindow('?lf_v=not-a-visit-id');
    initAnalytics({ key: 'phc_test' });
    expect(mockPosthog.init.mock.calls[0][1]).not.toHaveProperty('bootstrap');
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('without a marketing visit there is nothing to bootstrap or alias', () => {
    stubWindow('');
    initAnalytics({ key: 'phc_test', host: 'https://example.invalid' });
    identify(PSEUDONYM);
    expect(mockPosthog.init.mock.calls[0][1]).not.toHaveProperty('bootstrap');
    expect(mockPosthog.alias).not.toHaveBeenCalled();
  });
});

describe('campaign codes read at load (M5)', () => {
  function stubWindow(search: string): void {
    (globalThis as unknown as { window: unknown }).window = {
      location: { search, href: `https://app.example.invalid/${search}` },
      history: { replaceState: () => {} },
    };
  }

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('keeps the valid codes for the registration request, whether or not PostHog is configured', () => {
    stubWindow(
      '?start=create&utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sre-a&utm_content=Bad%20Value&gclid=g1',
    );
    initAnalytics({});
    expect(getVisitCampaign()).toEqual({
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_campaign: 'poc1-rd-sre-a',
    });
  });

  it('is null when the visit carried no codes', () => {
    stubWindow('?start=create');
    initAnalytics({ key: 'phc_test' });
    expect(getVisitCampaign()).toBeNull();
  });

  it('track() drops an invalid campaign value even on an event that allows the key', () => {
    stubWindow('');
    initAnalytics({ key: 'phc_test', dev: true });
    track('landing.viewed', {
      route: '/',
      referrer_host: '',
      device: 'mobile',
      utm_source: 'reddit',
      utm_term: 'Not Valid',
    });
    expect(mockPosthog.capture).toHaveBeenCalledWith('landing.viewed', {
      route: '/',
      referrer_host: '',
      device: 'mobile',
      utm_source: 'reddit',
    });
  });
});
