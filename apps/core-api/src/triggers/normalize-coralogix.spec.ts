// normalize-coralogix.spec.ts — story #412 / task #413.
//
// Covers the four acceptance criteria of #413, plus the two properties that are
// only interesting BECAUSE a third branch was added to a chain that had two:
//
//   * the new branch recognizes what it should (Coralogix bodies),
//   * it does not recognize what it should not (an overly-loose discriminator is
//     the stated risk in #413's scope — it would turn a correct 422 into a
//     silently mis-attributed incident),
//   * CloudWatch and Datadog still win the bodies they already won, including
//     bodies that ALSO carry a Coralogix-ish field, and
//   * the severity provenance says `coralogix`, not the `cloudwatch` fallthrough
//     this function's own comments record having been wrong about twice before.

import { UnprocessableEntityException } from '@nestjs/common';
import { normalizeAutomated } from './normalize';
import { resolveTrigger } from './resolve';

/** The documented Coralogix template body, fully populated. */
function coralogixBody(overrides: Record<string, unknown> = {}) {
  return {
    alertName: 'Error spike',
    severity: 'critical',
    applicationName: 'checkout',
    subsystemName: 'payments',
    query: 'level:error',
    ...overrides,
  };
}

describe('normalizeAutomated — Coralogix branch (story #412, task #413)', () => {
  it('maps a Coralogix body onto NormalizedTrigger', () => {
    const t = normalizeAutomated(coralogixBody());

    expect(t.source).toBe('coralogix');
    expect(t.title).toBe('Error spike');
    // `service:` is the prefix `resolveEntity` already reads — see the note on
    // normalizeCoralogix for why the application name takes that slot.
    expect(t.entityHints).toContain('service:checkout');
    expect(t.entityHints).toContain('subsystem:payments');
    expect(t.severityHints.priority).toBe('critical');
    expect(t.rawSummary).toBe('Error spike (signal: level:error)');
    expect(t.rawPayload).toEqual(coralogixBody());
  });

  it('returns the NormalizedTrigger shape, not CanonicalTrigger', () => {
    const t = normalizeAutomated(coralogixBody()) as unknown as Record<
      string,
      unknown
    >;

    // The two shapes are genuinely different types from different features;
    // #413's second acceptance criterion is specifically that this path emits
    // the one `TriggersService.ingestAutomated` consumes.
    expect(Object.keys(t).sort()).toEqual(
      [
        'entityHints',
        'occurredAt',
        'rawPayload',
        'rawSummary',
        'severityHints',
        'source',
        'title',
      ].sort(),
    );
    // `CanonicalTrigger`'s distinctive fields must be absent.
    expect(t['entity']).toBeUndefined();
    expect(t['signal']).toBeUndefined();
    expect(t['raw']).toBeUndefined();
    expect(typeof t['occurredAt']).toBe('string');
    expect(Number.isNaN(Date.parse(t['occurredAt'] as string))).toBe(false);
  });

  it('falls back through the ported precedence chain', () => {
    // title: alertName → name → placeholder
    expect(
      normalizeAutomated({ applicationName: 'a', name: 'From name' }).title,
    ).toBe('From name');
    expect(normalizeAutomated({ applicationName: 'a' }).title).toBe(
      'Coralogix alert',
    );

    // entity: applicationName → subsystemName → entity
    expect(
      normalizeAutomated({ subsystemName: 'sub', entity: 'ent' }).entityHints,
    ).toEqual(['service:sub']);
    expect(
      normalizeAutomated({ alertName: 'a', entity: 'ent' }).entityHints,
    ).toEqual(['service:ent']);

    // signal: query → logQuery → metricName
    expect(
      normalizeAutomated({ alertName: 'a', logQuery: 'lq' }).rawSummary,
    ).toBe('a (signal: lq)');
    expect(
      normalizeAutomated({ alertName: 'a', metricName: 'm' }).rawSummary,
    ).toBe('a (signal: m)');
    // Nothing to describe the signal → the bare title, never a fabricated one.
    expect(normalizeAutomated({ alertName: 'a' }).rawSummary).toBe('a');
  });

  it('does not double-list the subsystem when it IS the service hint', () => {
    expect(normalizeAutomated({ subsystemName: 'payments' }).entityHints).toEqual(
      ['service:payments'],
    );
  });

  it('carries metricName into severityHints.metric, matching CloudWatch', () => {
    const t = normalizeAutomated({ alertName: 'a', metricName: 'http.5xx' });
    expect(t.severityHints.metric).toBe('http.5xx');
  });

  it('reads Coralogix’ underscore-cased severity spelling too', () => {
    const t = normalizeAutomated({ alertName: 'a', alert_severity: 'error' });
    expect(t.severityHints.priority).toBe('error');
  });
});

describe('the discriminator is narrow on purpose (#413 scope)', () => {
  // Each of these carries a field `normalizeCoralogix` READS but that is far too
  // generic to prove origin. Accepting them would mean stamping
  // `source: 'coralogix'` on a body that never came from Coralogix.
  it.each([
    ['bare name', { name: 'something' }],
    ['bare severity', { severity: 'critical' }],
    ['bare entity', { entity: 'checkout' }],
    ['bare query', { query: 'level:error' }],
    ['bare metricName', { metricName: 'http.5xx' }],
  ])('does not claim a body with only a %s', (_label, body) => {
    expect(() => normalizeAutomated(body)).toThrow(UnprocessableEntityException);
  });

  it('requires a marker field to be a non-empty string', () => {
    expect(() => normalizeAutomated({ alertName: '' })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => normalizeAutomated({ alertName: '   ' })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => normalizeAutomated({ alertName: 42 })).toThrow(
      UnprocessableEntityException,
    );
  });

  it.each(['alertName', 'alert_severity', 'applicationName', 'subsystemName', 'logQuery'])(
    'accepts a body carrying only the marker field %s',
    (field) => {
      expect(normalizeAutomated({ [field]: 'x' }).source).toBe('coralogix');
    },
  );
});

describe('the pre-existing two branches are unchanged (#413 AC3/AC4)', () => {
  it('still 422s a payload matching none of the three shapes', () => {
    expect(() => normalizeAutomated({})).toThrow(UnprocessableEntityException);
    expect(() => normalizeAutomated({ hello: 'world' })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => normalizeAutomated(null)).toThrow(UnprocessableEntityException);
    expect(() => normalizeAutomated('a string')).toThrow(
      UnprocessableEntityException,
    );
  });

  it('still routes a CloudWatch alarm to cloudwatch', () => {
    const t = normalizeAutomated({
      AlarmName: 'origin-5xx',
      NewStateValue: 'ALARM',
      NewStateReason: 'Threshold crossed',
      Trigger: { MetricName: '5xxErrorRate', Namespace: 'AWS/CloudFront' },
    });
    expect(t.source).toBe('cloudwatch');
    expect(t.title).toBe('origin-5xx');
  });

  it('still routes a Datadog webhook to datadog', () => {
    const t = normalizeAutomated({
      title: 'High 5xx',
      alert_type: 'error',
      tags: ['service:web-edge'],
    });
    expect(t.source).toBe('datadog');
  });

  // The ordering guarantee, stated as a test rather than left to the comment:
  // a body that would satisfy BOTH an older discriminator and the new one must
  // still resolve to the older source.
  it('gives CloudWatch precedence over a Coralogix marker in the same body', () => {
    const t = normalizeAutomated({
      AlarmName: 'origin-5xx',
      alertName: 'Error spike',
      applicationName: 'checkout',
    });
    expect(t.source).toBe('cloudwatch');
  });

  it('gives Datadog precedence over a Coralogix marker in the same body', () => {
    const t = normalizeAutomated({
      alert_type: 'error',
      alertName: 'Error spike',
      applicationName: 'checkout',
    });
    expect(t.source).toBe('datadog');
  });
});

describe('severity resolution has honest Coralogix provenance', () => {
  it.each([
    ['critical', 'sev1'],
    ['Critical', 'sev1'],
    ['error', 'sev2'],
    ['high', 'sev2'],
    ['warning', 'sev3'],
    ['info', 'sev3'],
  ])('maps severity=%s to %s', (severity, expected) => {
    const t = normalizeAutomated(coralogixBody({ severity }));
    const r = resolveTrigger(t);
    expect(r.proposedSeverity).toBe(expected);
    // The bug this asserts against is a WRONG-BUT-VALID answer: without the
    // `coralogix` arm in resolveSeverity, every one of these resolves through
    // the cloudwatch fallthrough and is stamped "cloudwatch state=ALARM".
    expect(r.severityBasis).toContain('coralogix');
    expect(r.severityBasis).not.toContain('cloudwatch');
  });

  it('floors at sev3 when the body carries no severity at all', () => {
    const r = resolveTrigger(normalizeAutomated({ alertName: 'a' }));
    expect(r.proposedSeverity).toBe('sev3');
    expect(r.severityBasis).toContain('coralogix');
  });

  it('resolves the application name through the existing service rule', () => {
    const r = resolveTrigger(normalizeAutomated(coralogixBody()));
    expect(r.entity).toEqual({ kind: 'service', id: 'checkout' });
  });
});
