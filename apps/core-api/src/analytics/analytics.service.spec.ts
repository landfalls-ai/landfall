// analytics.service.spec.ts — feature 102.
//
// The emitter's whole value is a set of promises about what it will NOT do:
// not throw, not block, not send when unconfigured, and never let a value a
// human typed reach the analytics destination. Each is asserted here, because
// every one of them is invisible when it holds and expensive when it does not.
import { AnalyticsService } from './analytics.service';
import type { AnalyticsTransport } from './posthog.client';

const SALT = 'test-salt';

interface Sent {
  distinctId: string | null;
  event: string;
  props: Record<string, unknown>;
}

function fakeTransport(sent: Sent[], throws = false): AnalyticsTransport {
  return {
    send(distinctId, event, props) {
      if (throws) throw new Error('transport exploded');
      sent.push({ distinctId, event, props });
    },
    shutdown: async () => undefined,
  };
}

function service(sent: Sent[], opts: { salt?: string; throws?: boolean } = {}): AnalyticsService {
  const config = {
    analyticsIdSalt: 'salt' in opts ? opts.salt : SALT,
    productAnalytics: { key: 'phc_test' },
  } as never;
  return new AnalyticsService(config, fakeTransport(sent, opts.throws));
}

describe('AnalyticsService', () => {
  describe('the allowlist chokepoint', () => {
    it('sends allowlisted properties', () => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'signin.succeeded', { method: 'password' });
      expect(sent[0].event).toBe('signin.succeeded');
      expect(sent[0].props).toEqual({ method: 'password' });
    });

    // DROPS rather than throws, unlike the browser client which throws in dev.
    // The worst case there is a broken page in development; the worst case here
    // is a failed sign-in caused by a typo in an analytics property.
    it('drops an unlisted property instead of throwing', () => {
      const sent: Sent[] = [];
      expect(() =>
        service(sent).capture('user-1', 'signin.succeeded', {
          method: 'password',
          email: 'ada@example.com',
        } as never),
      ).not.toThrow();
      expect(sent[0].props).toEqual({ method: 'password' });
    });

    it.each([
      ['email', { method: 'password', email: 'ada@example.com' }],
      ['display name', { method: 'password', displayName: 'Ada Lovelace' }],
      ['organization name', { method: 'password', orgName: 'Acme Inc.' }],
      ['incident title', { method: 'password', title: 'The database is on fire' }],
      ['chat message', { method: 'password', text: 'has anyone looked at the logs' }],
    ])('never lets a %s through', (_label, props) => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'signin.succeeded', props as never);
      expect(JSON.stringify(sent[0].props)).toBe(JSON.stringify({ method: 'password' }));
    });

    // Not redundant with the key allowlist: an allowlisted key can hold a
    // string, and a raw identifier is both the likeliest mistake and the one
    // value that would let a record be joined back to a person or organization.
    it('drops a UUID-shaped value even on an allowlisted key', () => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'org.created', {
        source: '11111111-2222-3333-4444-555555555555',
      } as never);
      expect(sent[0].props).toEqual({});
    });

    it('drops objects and arrays, which is how free text would evade a key check', () => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'incident.created', {
        source: { nested: 'manual' },
        is_demo: [true],
      } as never);
      expect(sent[0].props).toEqual({});
    });

    it('keeps false and zero, which are meaningful values and not absence', () => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'incident.created', { source: 'manual', is_demo: false });
      expect(sent[0].props).toEqual({ source: 'manual', is_demo: false });
    });

    // Paid-test measurement (2026-10-06, M5): the widened allowlists let the
    // five campaign codes through on exactly these two events.
    it('lets the five campaign codes through on signup.completed and org.created', () => {
      const sent: Sent[] = [];
      const codes = {
        utm_source: 'reddit',
        utm_medium: 'paid_social',
        utm_campaign: 'poc1-rd-sre-a',
        utm_content: 'a-img1',
        utm_term: 'sre',
      };
      service(sent).capture('user-1', 'signup.completed', { method: 'password', ...codes });
      service(sent).capture('user-1', 'org.created', { source: 'onboarding', ...codes });
      expect(sent[0].props).toEqual({ method: 'password', ...codes });
      expect(sent[1].props).toEqual({ source: 'onboarding', ...codes });
    });

    it('does not let a campaign code ride on any other event', () => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'signin.succeeded', { method: 'password', utm_source: 'reddit' } as never);
      expect(sent[0].props).toEqual({ method: 'password' });
    });
  });

  describe('identity', () => {
    it('sends a pseudonym, never the raw account id', () => {
      const sent: Sent[] = [];
      service(sent).capture('11111111-2222-3333-4444-555555555555', 'signin.succeeded', {
        method: 'password',
      });
      expect(sent[0].distinctId).toMatch(/^lf_[0-9a-f]{16}$/);
      expect(sent[0].distinctId).not.toContain('1111');
    });

    it('sends anonymously when there is no authenticated person', () => {
      const sent: Sent[] = [];
      service(sent).capture(null, 'signin.failed', {
        method: 'password',
        reason: 'invalid_credentials',
      });
      expect(sent[0].distinctId).toBeNull();
    });

    // 2026-08-17: the distinct_id itself is asserted UUID-free, not just the
    // properties: a raw id AS the person was exactly the hole found live
    // (one third of events carried a UUID or the literal "anonymous" person).
    // The derivation makes this true by construction (whatever comes in is
    // HMAC-hashed or dropped), and this pins that construction down.
    it('no caller input can make the distinct_id UUID-shaped', () => {
      const sent: Sent[] = [];
      const svc = service(sent);
      const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
      const inputs = [
        '11111111-2222-3333-4444-555555555555', // an account id
        '01a0004a-53be-73f2-98af-3b6aa546b6e2', // a UUIDv7 entity id
        'guest:0191b2c3-d4e5-7f60-8a1b-2c3d4e5f6a7b', // a guest marker
        null, // no person at all
      ];
      for (const input of inputs) {
        svc.capture(input, 'signin.succeeded', { method: 'password' });
      }
      for (const s of sent) {
        if (s.distinctId !== null) {
          expect(s.distinctId).toMatch(/^lf_[0-9a-f]{16}$/);
          expect(s.distinctId).not.toMatch(UUID_RE);
        }
      }
    });

    it('an unsaltable configuration yields no identified event at all', () => {
      // With no salt the service is disabled entirely, so a raw id can never
      // leak through a missing-salt derivation path.
      const svc = new AnalyticsService(
        { analyticsIdSalt: undefined, productAnalytics: { key: 'phc_test' } } as never,
      );
      expect(svc.enabled).toBe(false);
    });
  });

  // 2026-08-17 activation events ride the same chokepoint as everything else.
  describe('the 2026-08-17 activation events', () => {
    it('integration.connected keeps provider and auth_mode, drops the rest', () => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'integration.connected', {
        provider: 'aws',
        auth_mode: 'role',
        label: 'Production account', // free text a caller might be tempted to add
      } as never);
      expect(sent[0].props).toEqual({ provider: 'aws', auth_mode: 'role' });
    });

    it('edge_agent.joined keeps is_demo and nothing else', () => {
      const sent: Sent[] = [];
      service(sent).capture('user-1', 'edge_agent.joined', {
        is_demo: false,
        displayName: 'Ada Lovelace',
      } as never);
      expect(sent[0].props).toEqual({ is_demo: false });
    });
  });

  describe('inertness and safety', () => {
    it('sends nothing when no salt is configured', () => {
      // The normal state locally and in CI. No separate feature flag exists
      // precisely because this condition already means silence.
      const sent: Sent[] = [];
      const svc = new AnalyticsService(
        { analyticsIdSalt: undefined, productAnalytics: { key: 'phc_test' } } as never,
      );
      expect(svc.enabled).toBe(false);
      svc.capture('user-1', 'signin.succeeded', { method: 'password' });
      expect(sent).toHaveLength(0);
    });

    it('sends nothing when no key is configured', () => {
      const svc = new AnalyticsService(
        { analyticsIdSalt: SALT, productAnalytics: {} } as never,
      );
      expect(svc.enabled).toBe(false);
      expect(() => svc.capture('user-1', 'signin.succeeded', { method: 'password' })).not.toThrow();
    });

    // FR-006. A caller invokes this bare, with no try/catch and no await, on a
    // request path. If it can throw, analytics can fail a sign-in.
    it('swallows a transport failure instead of propagating it', () => {
      const sent: Sent[] = [];
      const svc = service(sent, { throws: true });
      expect(() => svc.capture('user-1', 'signin.succeeded', { method: 'password' })).not.toThrow();
    });

    it('returns synchronously, so a caller never has to await it', () => {
      const sent: Sent[] = [];
      const result = service(sent).capture('user-1', 'signin.succeeded', { method: 'password' });
      expect(result).toBeUndefined();
      expect(sent).toHaveLength(1); // already delivered to the transport, not queued behind a promise
    });
  });
});
