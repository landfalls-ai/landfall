// triggers.service.routing.spec.ts — specs/20261017-oncall-routing-autopage
// (senior design review 4): ingest stamps a small, capped `routing` object on
// `incident.triggered`, built from the normalized trigger and the proposed
// severity, and never the raw payload.
import { IncidentTriggeredPayloadSchema } from '@landfall/contracts';
import { normalizeTriggerTags, tagEntriesFromStrings, TRIGGER_TAGS_MAX } from '@landfall/triggers';
import { routingFactsOf, TriggersService } from './triggers.service';
import type { NormalizedTrigger } from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';
import { normalizeDatadog } from './providers/datadog.provider';
import { normalizeCloudWatch } from './providers/cloudwatch.provider';
import { normalizeAlertmanager } from './providers/alertmanager.provider';
import { normalizeGrafana } from './providers/grafana.provider';
import { normalizeOpsgenie, toOpsgenieTrigger } from './providers/opsgenie.provider';
import { normalizeCortexXdr } from './providers/cortex-xdr.provider';
import { normalizeRemoteSource } from './providers/remote.provider';

const ORG: TriggerOrg = { id: '11111111-1111-7111-8111-111111111111', slug: 'acme' } as TriggerOrg;

function trigger(overrides: Partial<NormalizedTrigger> = {}): NormalizedTrigger {
  return {
    source: 'datadog',
    title: 'checkout-api 5xx',
    occurredAt: '2026-10-17T03:10:00.000Z',
    entityHints: ['service:checkout-api'],
    severityHints: { priority: 'P1', state: 'error' },
    rawSummary: 'checkout-api is returning 5xx',
    rawPayload: { secret: 'sk_live_do_not_copy', tags: ['service:checkout-api'] },
    tags: { service: 'checkout-api', env: 'prod' },
    ...overrides,
  };
}

function build() {
  const appended: Array<{ type: string; expectedSeq: number; payload: Record<string, unknown> }> = [];
  const incidents = {
    create: jest.fn(async () => ({ id: 'inc-1' })),
    appendSystemEvent: jest.fn(async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      appended.push(dto);
      return dto;
    }),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const config = { webBaseUrl: 'https://app.test', diagnosisAutostart: false };
  const service = new TriggersService(incidents as never, {} as never, audit as never, config as never, {} as never, {} as never);
  return { service, appended };
}

describe('routing facts on incident.triggered (review 4)', () => {
  it('stamps severity, state, priority and tags, and nothing from the raw payload', async () => {
    const { service, appended } = build();
    await (service as unknown as { ingest: (...a: unknown[]) => Promise<unknown> }).ingest(trigger(), ORG, 'datadog', 'token', false);
    const triggered = appended.find((e) => e.type === 'incident.triggered')!;
    expect(triggered.expectedSeq).toBe(0);
    expect(triggered.payload['routing']).toEqual({ severity: 'sev1', state: 'error', priority: 'P1', tags: { service: 'checkout-api', env: 'prod' } });
    expect(JSON.stringify(triggered.payload)).not.toContain('sk_live_do_not_copy');
    expect(triggered.payload).not.toHaveProperty('rawPayload');
    expect(IncidentTriggeredPayloadSchema.safeParse(triggered.payload).success).toBe(true);
  });

  it('a trigger with no tags carries no tags key, and the schema still accepts it', () => {
    const facts = routingFactsOf(trigger({ tags: undefined, severityHints: {} }), 'sev3');
    expect(facts).toEqual({ severity: 'sev3' });
  });

  it('cuts long state and priority strings to 64 characters', () => {
    const facts = routingFactsOf(trigger({ severityHints: { state: 'x'.repeat(200), priority: 'y'.repeat(200) } }), 'sev2');
    expect(facts.state).toHaveLength(64);
    expect(facts.priority).toHaveLength(64);
  });

  it('the schema refuses an oversized tag value', () => {
    const r = IncidentTriggeredPayloadSchema.safeParse({
      source: 'datadog',
      title: 't',
      rawSummary: 's',
      ingest: 'token',
      routing: { severity: 'sev1', tags: { k: 'v'.repeat(65) } },
    });
    expect(r.success).toBe(false);
  });
});

describe('normalizeTriggerTags (review 4)', () => {
  it('caps at 20 keys of 64 characters, lower-cases keys, first value wins', () => {
    const many = Array.from({ length: 30 }, (_, i) => [`K${i}`, `v${i}`] as const);
    const tags = normalizeTriggerTags([['Service', 'checkout'], ['service', 'other'], ['long', 'z'.repeat(100)], ...many])!;
    expect(Object.keys(tags)).toHaveLength(TRIGGER_TAGS_MAX);
    expect(tags['service']).toBe('checkout');
    expect(tags['long']).toHaveLength(64);
    expect(tags['k0']).toBe('v0');
  });

  it('skips non-string and empty keys and returns undefined when nothing is left', () => {
    expect(normalizeTriggerTags([[1, 'a'], ['', 'b'], ['  ', 'c']])).toBeUndefined();
    expect(normalizeTriggerTags([['__proto__', 'x'], ['a', 'b']])).toEqual({ a: 'b' });
  });

  it('parses key:value strings, a bare string being a key with no value', () => {
    expect(tagEntriesFromStrings(['service:checkout', 'prod', 'url:https://x', 7])).toEqual([
      ['service', 'checkout'],
      ['prod', ''],
      ['url', 'https://x'],
    ]);
  });
});

describe('provider tags (review 4)', () => {
  it('datadog: tags', () => {
    expect(normalizeDatadog({ title: 't', tags: ['service:checkout-api', 'env:prod'], alert_type: 'error' }).tags).toEqual({ service: 'checkout-api', env: 'prod' });
  });

  it('cloudwatch: dimensions', () => {
    const n = normalizeCloudWatch({ AlarmName: 'a', NewStateValue: 'ALARM', Trigger: { Dimensions: [{ name: 'LoadBalancer', value: 'app/web/1' }] } });
    expect(n.tags).toEqual({ loadbalancer: 'app/web/1' });
  });

  it('alertmanager and grafana: labels', () => {
    const body = { commonLabels: { alertname: 'HighLatency', severity: 'critical', team: 'payments' }, alerts: [{ labels: { instance: 'i-1' } }] };
    expect(normalizeAlertmanager(body).tags).toEqual({ alertname: 'HighLatency', severity: 'critical', team: 'payments', instance: 'i-1' });
    expect(normalizeGrafana(body).tags).toMatchObject({ team: 'payments', instance: 'i-1' });
  });

  it('opsgenie: alert.tags', () => {
    const action = normalizeOpsgenie({ action: 'Create', alert: { alertId: 'a1', message: 'm', tags: ['service:checkout', 'region:eu'] } }, '2026-10-17T00:00:00.000Z');
    expect(toOpsgenieTrigger(action).tags).toEqual({ service: 'checkout', region: 'eu' });
  });

  it('cortex-xdr: tags then original_tags', () => {
    const n = normalizeCortexXdr({ incident_id: 7, name: 'x', tags: ['DS:prod'], original_tags: ['DOM:corp', 'DS:other'] });
    expect(n.tags).toEqual({ ds: 'prod', dom: 'corp' });
  });

  it('remote: key:value entity hints', () => {
    const n = normalizeRemoteSource({ landfallSource: 'remote', connectionId: 'c1', title: 't', severity: 'sev2', entityHints: ['service:checkout'] });
    expect(n.tags).toEqual({ service: 'checkout' });
  });

  it('a source with no tags states none', () => {
    expect(normalizeDatadog({ title: 't', alert_type: 'error' }).tags).toBeUndefined();
  });
});
