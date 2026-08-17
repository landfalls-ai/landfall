// client.test.ts — track() drops unlisted properties, throws in dev/test on a
// UUID-shaped value, and is a complete no-op (no SDK load, no network) when
// VITE_POSTHOG_KEY is unset. Also covers the lf_v handoff (T033).
import posthog from 'posthog-js';
import { initAnalytics, track, identify, parseLfV, stripLfVFromUrl, __resetForTests } from './client';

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
        disable_session_recording: true,
        person_profiles: 'identified_only',
        property_denylist: expect.arrayContaining(['$ip', '$current_url', '$referrer']),
      }),
    );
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

describe('linking the marketing visit to the account (feature 099)', () => {
  // Regression coverage for a defect the golden-path funnel exposed: it read
  // 0.00% end-to-end conversion on a period when registrations demonstrably
  // happened. identify() merges an ANONYMOUS person into an identified one,
  // but deliberately refuses to merge two already-identified people. The
  // marketing site identifies the visitor as lfv_…, so by the time the
  // pseudonymous id arrived the person was already identified, the second
  // identify() was refused as a merge, and one journey became two people.
  const VISIT = 'lfv_0123456789abcdef0123456789abcdef';
  const PSEUDONYM = 'lf_0123456789abcdef';

  // This suite runs without jsdom (see the file header: the pure helpers are
  // deliberately testable with Node globals alone). The adoption path reads
  // window.location/history, so stub exactly those two rather than pulling a
  // DOM implementation in for four assertions.
  function stubWindow(search: string): void {
    (globalThis as unknown as { window: unknown }).window = {
      location: { search, href: `https://app.example.invalid/${search}` },
      history: { replaceState: () => {} },
    };
  }

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  function arriveFromMarketing(): void {
    stubWindow(`?lf_v=${VISIT}`);
    initAnalytics({ key: 'phc_test', host: 'https://example.invalid' });
  }

  it('links the visit id to the pseudonym when the account resolves', () => {
    arriveFromMarketing();
    expect(mockPosthog.identify).toHaveBeenCalledWith(VISIT);

    identify(PSEUDONYM);

    expect(mockPosthog.identify).toHaveBeenCalledWith(PSEUDONYM);
    // The part that was missing. Without it the two ids stay separate people.
    expect(mockPosthog.alias).toHaveBeenCalledWith(VISIT);
  });

  it('links only once, so a later identify does not repeat the alias', () => {
    arriveFromMarketing();
    identify(PSEUDONYM);
    identify(PSEUDONYM);
    expect(mockPosthog.alias).toHaveBeenCalledTimes(1);
  });

  it('does not alias when there was no marketing visit to link', () => {
    stubWindow('');
    initAnalytics({ key: 'phc_test', host: 'https://example.invalid' });
    identify(PSEUDONYM);
    expect(mockPosthog.alias).not.toHaveBeenCalled();
  });

  it('does not alias an id to itself', () => {
    arriveFromMarketing();
    identify(VISIT);
    expect(mockPosthog.alias).not.toHaveBeenCalled();
  });
});
