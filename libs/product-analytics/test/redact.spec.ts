// redact.spec.ts — FR-004 / SC-003: the allowlisting chokepoint drops any
// unlisted key, rejects UUID-shaped values, and a representative sample of
// EVERY never-sent category in contracts/analytics-events.md §5 is refused.
import { redactProps, normalizeRoute } from '../src/redact';

describe('redactProps — allowlist', () => {
  it('drops properties not on the event allowlist', () => {
    const out = redactProps('invite.sent', { count: 3, email: 'a@b.com' } as never);
    expect(out).toEqual({ count: 3 });
    expect(out).not.toHaveProperty('email');
  });

  it('keeps every allowlisted property for a multi-property event', () => {
    const out = redactProps('landing.viewed', {
      route: '/',
      referrer_host: 'google.com',
      device: 'desktop',
      utm_source: 'newsletter',
    } as never);
    expect(out).toEqual({
      route: '/',
      referrer_host: 'google.com',
      device: 'desktop',
      utm_source: 'newsletter',
    });
  });

  it('drops (does not throw) an unlisted key in production mode (strict: false)', () => {
    expect(() =>
      redactProps('org.created', { source: 'manual', orgId: 'not-allowed' } as never),
    ).not.toThrow();
  });

  it('throws in strict (dev/test) mode on an unlisted key', () => {
    expect(() =>
      redactProps('org.created', { source: 'manual', orgId: 'not-allowed' } as never, {
        strict: true,
      }),
    ).toThrow(/unlisted property/);
  });
});

describe('redactProps — UUID rejection', () => {
  const uuid = '8f3c1a2b-4d5e-4f60-9a1b-2c3d4e5f6a7b';

  // `demo.step_completed` here rather than `onboarding.step_viewed`: the
  // 2026-08-17 fix removed the latter's `step`/`index` props (constants
  // masquerading as dimensions), and this suite needs an allowlisted string
  // key to prove the value check on.
  it('drops a UUID-shaped value silently in production mode', () => {
    const out = redactProps('demo.step_completed', { step: uuid } as never);
    expect(out).not.toHaveProperty('step');
    expect(out).toEqual({});
  });

  it('throws in strict mode on a UUID-shaped value', () => {
    expect(() =>
      redactProps('demo.step_completed', { step: uuid } as never, { strict: true }),
    ).toThrow(/UUID-shaped/);
  });
});

describe('redactProps — the never-sent list (contracts/analytics-events.md §5)', () => {
  const uuid = '11111111-2222-4333-8444-555555555555';

  const cases: Array<{ label: string; event: string; forbiddenKey: string; props: Record<string, unknown> }> = [
    { label: 'raw user UUID', event: 'invite.sent', forbiddenKey: 'userId', props: { count: 1, userId: uuid } },
    { label: 'email address', event: 'signup.completed', forbiddenKey: 'email', props: { method: 'password', email: 'a@b.com' } },
    { label: 'display name', event: 'org.created', forbiddenKey: 'displayName', props: { source: 'manual', displayName: 'Ada Lovelace' } },
    { label: 'organization name', event: 'org.created', forbiddenKey: 'orgName', props: { source: 'manual', orgName: 'Acme Inc.' } },
    { label: 'incident title', event: 'incident.created', forbiddenKey: 'title', props: { source: 'manual', is_demo: false, title: 'DB is down' } },
    { label: 'chat content', event: 'agent_action.approved', forbiddenKey: 'message', props: { track: 'other', dry_run: true, message: 'please help' } },
    { label: 'full URL', event: 'landing.viewed', forbiddenKey: '$current_url', props: { route: '/', $current_url: 'https://landfalls.ai/x?id=1' } },
  ];

  it.each(cases)('refuses to pass through $label', ({ event, props, forbiddenKey }) => {
    const out = redactProps(event as never, props as never);
    expect(out).not.toHaveProperty(forbiddenKey);
  });

  it('rejects a UUID even when it is the value of an otherwise-allowed key', () => {
    const out = redactProps('org.created', { source: uuid } as never);
    expect(out).not.toHaveProperty('source');
  });
});

describe('normalizeRoute', () => {
  it('collapses an incident id to a pattern', () => {
    expect(normalizeRoute('/incidents/8f3c1a2b-4d5e-4f60-9a1b-2c3d4e5f6a7b')).toBe('/incidents/:id');
  });

  it('collapses a non-uuid opaque segment under a known root too', () => {
    expect(normalizeRoute('/org/acme-42')).toBe('/org/:id');
  });

  it('passes an already-bare route through unchanged', () => {
    expect(normalizeRoute('/')).toBe('/');
  });

  it('strips query strings and fragments', () => {
    expect(normalizeRoute('/incidents/abc?utm_source=x#top')).toBe('/incidents/:id');
  });
});
