// normalize-sentry.spec.ts — feature 20260819-121117.
//
// Covers: (1) mapping a realistic Integration-Platform fixture AND a legacy
// WebHooks-plugin fixture onto NormalizedTrigger, including the numeric-vs-
// slug project id distinction and the float-epoch/ISO timestamp fallback
// chain; (2) the discriminator is narrow on purpose — checked LAST, immediately
// before the 422; (3) the three pre-existing branches (CloudWatch/Datadog/
// Coralogix) are completely unchanged, including precedence when a body
// carries a Sentry-ish field too (SC-002); (4) severity resolution has honest
// Sentry provenance — the regression test for the resolve.ts arm, this
// feature's single highest-risk item.

import { UnprocessableEntityException } from '@nestjs/common';
import { normalizeAutomated } from './normalize';
import { resolveTrigger } from './resolve';

/** A realistic Sentry Integration Platform issue-alert webhook body. */
function sentryIntegrationPlatformBody(overrides: Record<string, unknown> = {}) {
  return {
    action: 'triggered',
    actor: { id: 'sentry', name: 'Sentry', type: 'application' },
    data: {
      event: {
        event_id: 'e4874d664c3540c1a32eab185f12c5ab',
        project: 1,
        issue_id: '1117540176',
        issue_url: 'https://sentry.io/api/0/issues/1117540176/',
        web_url: 'https://sentry.io/organizations/test-org/issues/1117540176/events/e4874d664c3540c1a32eab185f12c5ab/',
        level: 'error',
        title: 'ReferenceError: heck is not defined',
        culprit: '?(<anonymous>)',
        tags: [['browser', 'Chrome 75.0.3770'], ['level', 'error']],
        timestamp: 1566248777.677,
        release: null,
      },
      triggered_rule: 'Very Important Alert!',
    },
    installation: { uuid: 'a8e5d37a-696c-4c54-adb5-b3f28d64c7de' },
    ...overrides,
  };
}

/** A realistic legacy Sentry WebHooks-plugin body — the only shape with a guaranteed project slug. */
function sentryLegacyBody(overrides: Record<string, unknown> = {}) {
  return {
    id: '1117540176',
    project: 'internal',
    project_name: 'Internal',
    project_slug: 'internal',
    culprit: '?(<anonymous>)',
    level: 'error',
    message: 'ReferenceError: heck is not defined',
    url: 'https://sentry.io/acme/internal/issues/1117540176/',
    event: { event_id: 'e4874d664c3540c1a32eab185f12c5ab', tags: [['level', 'error']] },
    ...overrides,
  };
}

describe('normalizeAutomated — Sentry branch (feature 20260819-121117)', () => {
  it('maps an Integration-Platform body onto NormalizedTrigger', () => {
    const t = normalizeAutomated(sentryIntegrationPlatformBody());

    expect(t.source).toBe('sentry');
    expect(t.title).toBe('ReferenceError: heck is not defined');
    expect(t.rawSummary).toBe('ReferenceError: heck is not defined (culprit: ?(<anonymous>))');
    expect(t.severityHints.priority).toBe('error');
    expect(t.rawPayload).toEqual(sentryIntegrationPlatformBody());
    // occurredAt: the float epoch-seconds timestamp, parsed correctly.
    expect(t.occurredAt).toBe(new Date(1566248777.677 * 1000).toISOString());
  });

  it('degrades entityHints to a non-resolving project id when only a numeric project id is present (no fabricated service:)', () => {
    const t = normalizeAutomated(sentryIntegrationPlatformBody());
    expect(t.entityHints).toEqual(['project:1']);
    expect(t.entityHints.some((h) => h.startsWith('service:'))).toBe(false);
  });

  it('maps a legacy WebHooks-plugin body onto NormalizedTrigger, using its guaranteed project slug', () => {
    const t = normalizeAutomated(sentryLegacyBody());

    expect(t.source).toBe('sentry');
    expect(t.title).toBe('ReferenceError: heck is not defined');
    expect(t.entityHints).toEqual(['service:internal']);
    expect(t.severityHints.priority).toBe('error');
  });

  it('parses the legacy shape’s ISO event.datetime when no epoch timestamp is present', () => {
    const t = normalizeAutomated(
      sentryLegacyBody({ event: { event_id: 'e4874d664c3540c1a32eab185f12c5ab', datetime: '2026-08-19T12:00:00.000Z' } }),
    );
    expect(t.occurredAt).toBe('2026-08-19T12:00:00.000Z');
  });

  it('falls back to receipt time when no timestamp is present at all', () => {
    const before = Date.now();
    const t = normalizeAutomated(
      sentryLegacyBody({ event: { event_id: 'e4874d664c3540c1a32eab185f12c5ab' } }),
    );
    const parsed = Date.parse(t.occurredAt);
    expect(Number.isNaN(parsed)).toBe(false);
    expect(parsed).toBeGreaterThanOrEqual(before);
  });

  it('falls back through the title precedence chain', () => {
    expect(
      normalizeAutomated(
        sentryIntegrationPlatformBody({ data: { event: { event_id: 'e', issue_id: 'i', title: undefined, message: 'From message' } } }),
      ).title,
    ).toBe('From message');
    expect(
      normalizeAutomated(
        sentryIntegrationPlatformBody({ data: { event: { event_id: 'e', issue_id: 'i', title: undefined, message: undefined, culprit: 'From culprit' } } }),
      ).title,
    ).toBe('From culprit');
    expect(
      normalizeAutomated(
        sentryIntegrationPlatformBody({ data: { event: { event_id: 'e', issue_id: 'i' } } }),
      ).title,
    ).toBe('Sentry issue');
  });

  it('rawSummary is the bare title when no culprit is present', () => {
    const t = normalizeAutomated(sentryIntegrationPlatformBody({ data: { event: { event_id: 'e', issue_id: 'i', title: 'No culprit here' } } }));
    expect(t.rawSummary).toBe('No culprit here');
  });
});

describe('the discriminator is narrow on purpose', () => {
  it.each([
    ['bare data object', { data: {} }],
    ['bare event_id with no issue_id/issue_url', { data: { event: { event_id: 'e' } } }],
    ['bare installation', { installation: { uuid: 'x' } }],
    ['bare project_slug with no event.event_id', { project_slug: 'internal' }],
    ['bare level', { level: 'error' }],
  ])('does not claim a body with only a %s', (_label, body) => {
    expect(() => normalizeAutomated(body)).toThrow(UnprocessableEntityException);
  });

  it('accepts the Integration-Platform shape via issue_url alone (no issue_id)', () => {
    const t = normalizeAutomated(
      sentryIntegrationPlatformBody({ data: { event: { event_id: 'e', issue_id: undefined, issue_url: 'https://sentry.io/api/0/issues/1/' } } }),
    );
    expect(t.source).toBe('sentry');
  });
});

describe('the pre-existing three branches are unchanged (SC-002)', () => {
  it('still 422s a payload matching none of the four shapes', () => {
    expect(() => normalizeAutomated({})).toThrow(UnprocessableEntityException);
    expect(() => normalizeAutomated({ hello: 'world' })).toThrow(UnprocessableEntityException);
    expect(() => normalizeAutomated(null)).toThrow(UnprocessableEntityException);
    expect(() => normalizeAutomated('a string')).toThrow(UnprocessableEntityException);
  });

  it('still routes a CloudWatch alarm to cloudwatch', () => {
    const t = normalizeAutomated({
      AlarmName: 'origin-5xx',
      NewStateValue: 'ALARM',
      NewStateReason: 'Threshold crossed',
      Trigger: { MetricName: '5xxErrorRate', Namespace: 'AWS/CloudFront' },
    });
    expect(t.source).toBe('cloudwatch');
  });

  it('still routes a Datadog webhook to datadog', () => {
    const t = normalizeAutomated({ title: 'High 5xx', alert_type: 'error', tags: ['service:web-edge'] });
    expect(t.source).toBe('datadog');
  });

  it('still routes a Coralogix webhook to coralogix', () => {
    const t = normalizeAutomated({ alertName: 'Error spike', applicationName: 'checkout' });
    expect(t.source).toBe('coralogix');
  });

  it('gives CloudWatch precedence over a Sentry-ish field in the same body', () => {
    const t = normalizeAutomated({
      AlarmName: 'origin-5xx',
      data: { event: { event_id: 'e', issue_id: 'i' } },
    });
    expect(t.source).toBe('cloudwatch');
  });

  it('gives Datadog precedence over a Sentry-ish field in the same body', () => {
    const t = normalizeAutomated({
      alert_type: 'error',
      data: { event: { event_id: 'e', issue_id: 'i' } },
    });
    expect(t.source).toBe('datadog');
  });

  it('gives Coralogix precedence over a Sentry-ish field in the same body', () => {
    const t = normalizeAutomated({
      alertName: 'Error spike',
      data: { event: { event_id: 'e', issue_id: 'i' } },
    });
    expect(t.source).toBe('coralogix');
  });
});

describe('severity resolution has honest Sentry provenance', () => {
  it.each([
    ['fatal', 'sev1'],
    ['error', 'sev2'],
    ['warning', 'sev3'],
    ['info', 'sev3'],
  ])('maps level=%s to %s', (level, expected) => {
    const t = normalizeAutomated(sentryIntegrationPlatformBody({ data: { event: { event_id: 'e', issue_id: 'i', level } } }));
    const r = resolveTrigger(t);
    expect(r.proposedSeverity).toBe(expected);
    // The bug this asserts against is a WRONG-BUT-VALID answer: without the
    // `sentry` arm in resolveSeverity, every one of these resolves through
    // the cloudwatch fallthrough and is stamped "cloudwatch state=ALARM".
    expect(r.severityBasis).toMatch(/^sentry /);
    expect(r.severityBasis).not.toContain('cloudwatch');
  });

  it('floors at sev3 when the body carries no level at all', () => {
    const r = resolveTrigger(normalizeAutomated(sentryIntegrationPlatformBody({ data: { event: { event_id: 'e', issue_id: 'i', level: undefined } } })));
    expect(r.proposedSeverity).toBe('sev3');
    expect(r.severityBasis).toMatch(/^sentry /);
  });

  it('resolves a slug-bearing entity through the existing service rule', () => {
    const r = resolveTrigger(normalizeAutomated(sentryLegacyBody()));
    expect(r.entity).toEqual({ kind: 'service', id: 'internal' });
  });

  it('resolves a numeric-only project id to an unattributed entity, never a fabricated service', () => {
    const r = resolveTrigger(normalizeAutomated(sentryIntegrationPlatformBody()));
    expect(r.entity.kind).not.toBe('service');
  });
});
