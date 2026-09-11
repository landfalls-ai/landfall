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
        // No timestamp in this fixture, so `actionAt` degrades to receipt
        // time and says so (task #396).
        actionAt: RECEIVED_AT,
        actionAtSource: 'receipt',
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

  describe('the three lifecycle fixtures (Create / Acknowledge / Close)', () => {
    // Task #384: the fixture battery. #383 asserted the full canonical shape for
    // a well-formed `Create` only. The interesting thing about the other two is
    // that Opsgenie does NOT resend the whole alert on them — an `Acknowledge`
    // or `Close` delivery carries a slimmer `alert` object (notably: no
    // `priority`) plus the `username` of whoever acted. Both are asserted here
    // as full shapes, because the field this feature actually keys on
    // (`opsgenieAlertId`) has to survive that slimming or the controller cannot
    // find the link the `Create` established.
    const ALERT_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

    it('maps a Create delivery to the full canonical shape', () => {
      const payload = {
        action: 'Create',
        integrationId: '0e5b2f3c-1111-4222-8333-444455556666',
        integrationName: 'Landfall',
        alert: {
          alertId: ALERT_ID,
          message: 'High latency on checkout-service',
          priority: 'P1',
          source: 'Datadog',
          tags: ['service:checkout-service', 'prod'],
          alias: 'checkout-latency',
          entity: 'checkout-api',
        },
      };

      expect(normalizeOpsgenie(payload, RECEIVED_AT)).toEqual({
        action: 'Create',
        opsgenieAlertId: ALERT_ID,
        title: 'High latency on checkout-service',
        entity: 'service:checkout-service',
        severity: 'SEV-1',
        signal: 'Datadog',
        receivedAt: RECEIVED_AT,
        // No timestamp in this fixture, so `actionAt` degrades to receipt
        // time and says so (task #396).
        actionAt: RECEIVED_AT,
        actionAtSource: 'receipt',
        raw: payload,
      });
    });

    it('maps an Acknowledge delivery to the full canonical shape', () => {
      // No `priority` — Opsgenie omits it on an action delivery. The severity
      // therefore floors to SEV-3, which is harmless and correct: the incident
      // already carries the severity its `Create` proposed, and an Ack only
      // appends an event rather than re-deciding anything.
      const payload = {
        action: 'Acknowledge',
        integrationName: 'Landfall',
        alert: {
          alertId: ALERT_ID,
          message: 'High latency on checkout-service',
          source: 'Datadog',
          tags: ['service:checkout-service', 'prod'],
          alias: 'checkout-latency',
          username: 'oncall@example.com',
        },
      };

      expect(normalizeOpsgenie(payload, RECEIVED_AT)).toEqual({
        action: 'Acknowledge',
        opsgenieAlertId: ALERT_ID,
        title: 'High latency on checkout-service',
        entity: 'service:checkout-service',
        severity: 'SEV-3',
        signal: 'Datadog',
        receivedAt: RECEIVED_AT,
        // No timestamp in this fixture, so `actionAt` degrades to receipt
        // time and says so (task #396).
        actionAt: RECEIVED_AT,
        actionAtSource: 'receipt',
        // 195-paging-sync (M6): mapped from `alert.username` — this fixture's
        // own pre-existing field, now also read for self-authored-echo detection.
        actor: 'oncall@example.com',
        raw: payload,
      });
    });

    it('maps a Close delivery to the full canonical shape', () => {
      const payload = {
        action: 'Close',
        integrationName: 'Landfall',
        alert: {
          alertId: ALERT_ID,
          message: 'High latency on checkout-service',
          source: 'Datadog',
          tags: ['service:checkout-service', 'prod'],
          alias: 'checkout-latency',
          username: 'oncall@example.com',
        },
      };

      expect(normalizeOpsgenie(payload, RECEIVED_AT)).toEqual({
        action: 'Close',
        opsgenieAlertId: ALERT_ID,
        title: 'High latency on checkout-service',
        entity: 'service:checkout-service',
        severity: 'SEV-3',
        signal: 'Datadog',
        receivedAt: RECEIVED_AT,
        // No timestamp in this fixture, so `actionAt` degrades to receipt
        // time and says so (task #396).
        actionAt: RECEIVED_AT,
        actionAtSource: 'receipt',
        actor: 'oncall@example.com',
        raw: payload,
      });
    });

    it('extracts the same alert id from all three, so the link is findable', () => {
      // The whole open-or-attach story rests on this: three deliveries about ONE
      // Opsgenie alert must produce ONE key, whatever else differs between them.
      const ids = (['Create', 'Acknowledge', 'Close'] as const).map(
        (action) =>
          normalizeOpsgenie(
            { action, alert: { alertId: ALERT_ID } },
            RECEIVED_AT,
          ).opsgenieAlertId,
      );

      expect(ids).toEqual([ALERT_ID, ALERT_ID, ALERT_ID]);
    });
  });

  describe('absent optional fields degrade, never throw', () => {
    // `tags` and `source` are the two optional inputs, and they feed two
    // different outputs (`entity` from either, `signal` from `source` alone), so
    // the absence of each is exercised independently rather than only together.
    const required = {
      alertId: 'ba5eba11-0000-4000-8000-000000000000',
      message: 'Disk pressure on node-7',
      priority: 'P2',
    };

    it('falls back to alert.source when tags is absent', () => {
      const run = () =>
        normalizeOpsgenie(
          { action: 'Create', alert: { ...required, source: 'Prometheus' } },
          RECEIVED_AT,
        );
      expect(run).not.toThrow();

      const result = run();
      expect(result.entity).toBe('Prometheus');
      expect(result.signal).toBe('Prometheus');
      // The fields that were present are still mapped.
      expect(result.title).toBe('Disk pressure on node-7');
      expect(result.severity).toBe('SEV-2');
    });

    it('still names an entity from tags when source is absent', () => {
      const run = () =>
        normalizeOpsgenie(
          { action: 'Create', alert: { ...required, tags: ['service:nodes'] } },
          RECEIVED_AT,
        );
      expect(run).not.toThrow();

      const result = run();
      expect(result.entity).toBe('service:nodes');
      // Nothing said what raised it, so the placeholder — never `undefined`.
      expect(result.signal).toBe('opsgenie-alert');
      expect(result.severity).toBe('SEV-2');
    });

    it('uses both placeholders when tags and source are both absent', () => {
      const run = () =>
        normalizeOpsgenie({ action: 'Create', alert: required }, RECEIVED_AT);
      expect(run).not.toThrow();

      const result = run();
      expect(result.entity).toBe('unknown');
      expect(result.signal).toBe('opsgenie-alert');
      // The alert is still identifiable and still attributable — which is what
      // makes degrading here preferable to rejecting the delivery.
      expect(result.opsgenieAlertId).toBe(required.alertId);
      expect(result.title).toBe('Disk pressure on node-7');
    });

    it('degrades an absent optional field on a non-Create action too', () => {
      const result = normalizeOpsgenie(
        { action: 'Close', alert: { alertId: required.alertId } },
        RECEIVED_AT,
      );

      expect(result.action).toBe('Close');
      expect(result.opsgenieAlertId).toBe(required.alertId);
      expect(result.title).toBe('Opsgenie alert');
      expect(result.entity).toBe('unknown');
      expect(result.signal).toBe('opsgenie-alert');
      expect(result.severity).toBe('SEV-3');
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

// ---------------------------------------------------------------------------
// Task #396 — `actionAt`: Opsgenie's own timestamp, and knowing when it isn't.
//
// `OpsgenieAlertActionPayloadSchema` requires `actionAt` and documents it as
// Opsgenie's timestamp rather than our receipt time, because that is what makes
// `(opsgenieAlertId, actionAt)` a de-duplication key: a redelivery of one
// action repeats the value, a second genuine action does not.
//
// Nothing produced such a value before this. The risk in producing one is not
// that it is hard to read — it is that Opsgenie's epoch unit varies by payload
// version, and a hard-coded divisor would stamp every acknowledgement with a
// date in 1970 or the year 49000 while still being a perfectly valid string
// that nothing downstream would flag. So the unit is DETECTED by magnitude, and
// these tests pin every encoding to the same instant.
// ---------------------------------------------------------------------------

describe('normalizeOpsgenie — actionAt (task #396)', () => {
  const RECEIVED_AT = '2026-08-09T12:00:00.000Z';
  // One instant, four encodings. 2026-08-09T09:09:37.974Z.
  const INSTANT = '2026-08-09T09:09:37.974Z';
  const SECONDS = 1786266577;      // truncates the .974 — asserted below
  const MILLIS = 1786266577974;
  const MICROS = 1786266577974000;
  const NANOS = 1786266577974000000;

  const withAlert = (alert: Record<string, unknown>) =>
    normalizeOpsgenie({ action: 'Acknowledge', alert: { alertId: 'a-1', ...alert } }, RECEIVED_AT);

  it.each([
    ['epoch microseconds (Opsgenie’s documented shape)', MICROS, INSTANT],
    ['epoch milliseconds', MILLIS, INSTANT],
    ['epoch nanoseconds', NANOS, INSTANT],
  ])('reads %s as the same instant', (_label, value, expected) => {
    const result = withAlert({ updatedAt: value });
    expect(result.actionAt).toBe(expected);
    expect(result.actionAtSource).toBe('opsgenie');
  });

  it('reads epoch seconds, at second precision', () => {
    // Second-granularity input cannot carry the milliseconds, and inventing
    // them would be worse than losing them: the value must stay identical
    // across redeliveries, which truncation preserves and rounding would not.
    const result = withAlert({ updatedAt: SECONDS });
    expect(result.actionAt).toBe('2026-08-09T09:09:37.000Z');
    expect(result.actionAtSource).toBe('opsgenie');
  });

  it('reads an ISO-8601 string', () => {
    const result = withAlert({ updatedAt: INSTANT });
    expect(result.actionAt).toBe(INSTANT);
    expect(result.actionAtSource).toBe('opsgenie');
  });

  it('reads an epoch value that arrived as a numeric STRING', () => {
    // The case `Date.parse` gets catastrophically wrong on its own: it reads
    // "1786619377974000" as a year, not an instant.
    const result = withAlert({ updatedAt: String(MICROS) });
    expect(result.actionAt).toBe(INSTANT);
    expect(result.actionAtSource).toBe('opsgenie');
  });

  it('prefers alert.updatedAt over alert.createdAt', () => {
    // THIS action is what last updated the alert; createdAt is when the alert
    // first fired, which for an Acknowledge is a different (earlier) fact.
    const result = withAlert({ updatedAt: MICROS, createdAt: 1499783377974000 });
    expect(result.actionAt).toBe(INSTANT);
  });

  it('falls back to alert.createdAt, then to the top-level repeats', () => {
    expect(withAlert({ createdAt: MICROS }).actionAt).toBe(INSTANT);

    const topLevel = normalizeOpsgenie(
      { action: 'Close', alert: { alertId: 'a-1' }, updatedAt: MICROS },
      RECEIVED_AT,
    );
    expect(topLevel.actionAt).toBe(INSTANT);
    expect(topLevel.actionAtSource).toBe('opsgenie');
  });

  it.each([
    ['no timestamp field at all', {}],
    ['null', { updatedAt: null }],
    ['an empty string', { updatedAt: '   ' }],
    ['unparseable text', { updatedAt: 'last tuesday' }],
    ['zero', { updatedAt: 0 }],
    ['a negative epoch', { updatedAt: -1 }],
    ['NaN', { updatedAt: Number.NaN }],
    ['Infinity', { updatedAt: Number.POSITIVE_INFINITY }],
    ['a boolean', { updatedAt: true }],
    ['an object', { updatedAt: { at: MICROS } }],
  ])('falls back to receipt time and SAYS SO when the value is %s', (_label, alert) => {
    const result = withAlert(alert);

    expect(result.actionAt).toBe(RECEIVED_AT);
    // The half that matters. The fallback is unavoidable — actionAt is
    // required — but a silent one produces a value that LOOKS like a dedup key
    // and is not one, because receipt time differs on every redelivery. A
    // caller that must not admit duplicates reads this field and knows.
    expect(result.actionAtSource).toBe('receipt');
  });

  it('skips an unusable candidate and keeps looking down the chain', () => {
    // A present-but-junk updatedAt must not shadow a perfectly good createdAt.
    const result = withAlert({ updatedAt: 'not-a-date', createdAt: MICROS });
    expect(result.actionAt).toBe(INSTANT);
    expect(result.actionAtSource).toBe('opsgenie');
  });

  it('is stable across redeliveries, which is the entire point', () => {
    // The property #398's idempotency rests on, asserted directly: the same
    // payload received at two different times yields the same actionAt.
    const body = { action: 'Acknowledge', alert: { alertId: 'a-1', updatedAt: MICROS } };

    const first = normalizeOpsgenie(body, '2026-08-09T12:00:00.000Z');
    const second = normalizeOpsgenie(body, '2026-08-09T12:05:00.000Z');

    expect(first.actionAt).toBe(second.actionAt);
    expect(first.receivedAt).not.toBe(second.receivedAt);
  });
});
