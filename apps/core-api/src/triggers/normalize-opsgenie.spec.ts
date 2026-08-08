// normalize-opsgenie.spec.ts — story #207 / task #383.
//
// Covers the four properties task #383 states as its acceptance criteria. Task
// #384 extends this file with the wider fixture battery; what is here is the
// part that would be dishonest to claim without a test — "purity", "no throw",
// "the bucketing matches the table EXACTLY", "raw is unmodified".
//
// The function sits directly behind a PUBLIC endpoint, so the interesting
// inputs are not the documented ones. Most of this file feeds it payloads
// Opsgenie would never send.

import { normalizeOpsgenie } from './normalize';

const RECEIVED_AT = '2026-08-08T03:00:00.000Z';

/** A well-formed Opsgenie `Create` delivery. */
function delivery(overrides: Record<string, unknown> = {}) {
  return {
    action: 'Create',
    alert: {
      alertId: 'a1b2c3d4-0000-4000-8000-000000000000',
      message: 'CloudFront 5xx rate above threshold',
      priority: 'P1',
      source: 'datadog-monitor-4471',
      tags: ['service:checkout', 'prod'],
    },
    ...overrides,
  };
}

describe('normalizeOpsgenie', () => {
  describe('the documented mapping', () => {
    it('maps every canonical field from a well-formed Create', () => {
      expect(normalizeOpsgenie(delivery(), RECEIVED_AT)).toEqual({
        action: 'Create',
        opsgenieAlertId: 'a1b2c3d4-0000-4000-8000-000000000000',
        title: 'CloudFront 5xx rate above threshold',
        entity: 'service:checkout',
        severity: 'SEV-1',
        signal: 'datadog-monitor-4471',
        receivedAt: RECEIVED_AT,
        raw: delivery(),
      });
    });

    it('falls back from tags to alert.source, then to unknown', () => {
      const noTags = normalizeOpsgenie(
        delivery({ alert: { source: 'grafana-rule-7', tags: [] } }),
        RECEIVED_AT,
      );
      expect(noTags.entity).toBe('grafana-rule-7');

      const nothing = normalizeOpsgenie(
        delivery({ alert: { message: 'something broke' } }),
        RECEIVED_AT,
      );
      expect(nothing.entity).toBe('unknown');
    });

    it('skips empty and non-string tags when choosing the entity', () => {
      const result = normalizeOpsgenie(
        delivery({
          alert: { tags: [42, '', '   ', 'service:payments'], source: 'x' },
        }),
        RECEIVED_AT,
      );
      // Not `42`, not `''` — the first tag that could actually name an entity.
      expect(result.entity).toBe('service:payments');
    });
  });

  describe('priority bucketing (P1–P5 → SEV-1..3)', () => {
    it.each([
      ['P1', 'SEV-1'],
      ['P2', 'SEV-2'],
      ['P3', 'SEV-3'],
      ['P4', 'SEV-3'],
      ['P5', 'SEV-3'],
    ])('buckets %s as %s', (priority, expected) => {
      const result = normalizeOpsgenie(
        delivery({ alert: { priority } }),
        RECEIVED_AT,
      );
      expect(result.severity).toBe(expected);
    });

    it('tolerates casing and surrounding whitespace', () => {
      expect(
        normalizeOpsgenie(delivery({ alert: { priority: ' p1 ' } }), RECEIVED_AT)
          .severity,
      ).toBe('SEV-1');
    });

    it.each([
      ['absent', undefined],
      ['empty', ''],
      ['out of range', 'P9'],
      ['not a priority at all', 'CRITICAL'],
      ['not a string', 1 as unknown as string],
    ])('floors a %s priority at SEV-3', (_label, priority) => {
      const result = normalizeOpsgenie(
        delivery({ alert: { priority } }),
        RECEIVED_AT,
      );
      expect(result.severity).toBe('SEV-3');
    });
  });

  describe('an unrecognized action still normalizes', () => {
    // The accept-and-ignore policy lives in the controller; this function's job
    // is to hand the router the string and get out of the way.
    it.each([
      'AddNote',
      'AssignOwnership',
      'Delete',
      'TestAction',
      '',
      'create', // lower case — NOT silently corrected to `Create`
    ])('passes %p through verbatim without throwing', (action) => {
      const result = normalizeOpsgenie(delivery({ action }), RECEIVED_AT);
      expect(result.action).toBe(action);
      // The rest of the mapping is unaffected by which action it was.
      expect(result.opsgenieAlertId).toBe(
        'a1b2c3d4-0000-4000-8000-000000000000',
      );
    });

    it('degrades a missing or non-string action to the empty string', () => {
      expect(normalizeOpsgenie({ alert: {} }, RECEIVED_AT).action).toBe('');
      expect(
        normalizeOpsgenie({ action: { nested: true } }, RECEIVED_AT).action,
      ).toBe('');
    });
  });

  describe('it never throws on hostile or malformed input', () => {
    it.each([
      ['an empty object', {}],
      ['no alert key', { action: 'Create' }],
      ['a null alert', { action: 'Create', alert: null }],
      ['an array alert', { action: 'Create', alert: [1, 2, 3] }],
      ['a string alert', { action: 'Create', alert: 'nope' }],
      ['tags as a string', { alert: { tags: 'service:checkout' } }],
      ['every field the wrong type', {
        action: [],
        alert: { alertId: 7, message: {}, priority: [], source: null, tags: {} },
      }],
    ])('survives %s', (_label, payload) => {
      const run = () =>
        normalizeOpsgenie(payload as Record<string, unknown>, RECEIVED_AT);
      expect(run).not.toThrow();

      const result = run();
      // Placeholders, never `undefined` leaking into a timeline payload.
      expect(typeof result.action).toBe('string');
      expect(typeof result.opsgenieAlertId).toBe('string');
      expect(result.title).toBe('Opsgenie alert');
      expect(result.entity).toBe('unknown');
      expect(result.signal).toBe('opsgenie-alert');
      expect(result.severity).toBe('SEV-3');
    });
  });

  describe('raw provenance', () => {
    it('preserves the full untrusted payload unmodified', () => {
      const payload = delivery({
        // Fields this function maps nothing from — they must survive anyway, or
        // a later reader cannot see what Opsgenie actually sent.
        integrationName: 'Landfall',
        alert: {
          alertId: 'x',
          message: 'm',
          priority: 'P2',
          source: 's',
          tags: ['t'],
          username: 'oncall@example.com',
          entity: 'checkout-api',
          alias: 'cf-5xx',
        },
      });
      const before = JSON.parse(JSON.stringify(payload));

      const result = normalizeOpsgenie(payload, RECEIVED_AT);

      expect(result.raw).toEqual(before);
      // The same object, not a filtered copy.
      expect(result.raw).toBe(payload);
      // And the input itself was not mutated on the way through.
      expect(payload).toEqual(before);
    });

    it('is a pure function — same input, same output, no side effects', () => {
      const payload = delivery();
      const first = normalizeOpsgenie(payload, RECEIVED_AT);
      const second = normalizeOpsgenie(payload, RECEIVED_AT);

      expect(first).toEqual(second);
      expect(payload).toEqual(delivery());
    });

    it('reports receivedAt exactly as given, never a clock reading', () => {
      // Determinism matters: this function must be testable without freezing
      // time, and two replicas must map one delivery identically.
      expect(normalizeOpsgenie(delivery(), RECEIVED_AT).receivedAt).toBe(
        RECEIVED_AT,
      );
    });
  });
});
