// providers/providers.spec.ts — pluggable-core US4 (research.md R17).
//
// Three promises, each checked against the code that used to make it:
//
//   1. THE REGISTRY IS THE VOCABULARY. The registered provider ids are exactly
//      `TRIGGER_PROVIDER_IDS`, in that order, and `TriggerSourceSchema.options`
//      is those ids plus the two person-originated sources. Add a provider
//      without admitting it to the enum (or the reverse) and this fails.
//   2. EVERY EXISTING FIXTURE REPLAYS IDENTICALLY. Each provider's fixture —
//      the bodies the per-provider specs were written against, plus the one
//      JSON fixture on disk — goes through the registry (`detect` →
//      `normalize` → `resolveEntity`/`severity`) and produces the title,
//      entity and severity the old `normalize.ts`/`resolve.ts` chain produced,
//      as those specs asserted them. The facade functions (`normalizeAutomated`,
//      `normalizePagerDutyTrigger`, …, `resolveTrigger`) are checked to agree
//      with the registry, since they now delegate to it.
//   3. THE SHARED SURFACE'S ORDER IS UNCHANGED. CloudWatch and Datadog still win
//      the bodies they always won, including bodies that ALSO carry a
//      Coralogix-ish field, and an unrecognized body is still a 422.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  INTERNAL_TRIGGER_SOURCES,
  TRIGGER_PROVIDER_IDS,
  TriggerSourceSchema,
} from '@landfall/contracts';
import {
  alertmanagerSeverity,
  coralogixSeverity,
  cortexXdrSeverity,
  githubSeverity,
  parsePdWebhookEnvelope,
  sentrySeverity,
  type NormalizedTrigger,
  type TriggerProvider,
} from '@landfall/triggers';
import { isDatadogWebhook } from './datadog.provider';
import {
  normalizeAlertmanager,
  normalizeAutomated,
  normalizeBuzz,
  normalizeGithubTrigger,
  normalizeOpsgenie,
  normalizePagerDutyTrigger,
  readBuzzWebhookBody,
} from '../normalize';
import { resolveTrigger } from '../resolve';
import { TRIGGER_PROVIDERS, TriggerProviderRegistry, defaultTriggerProviderRegistry } from '../registry';
import { bodyLimitFor, triggerBodyParserRegistrations } from '../trigger-body-limit';
import { TRIGGER_PROVIDER_ROUTES } from '../triggers-provider.controller';
import { toOpsgenieTrigger } from './opsgenie.provider';

const registry = defaultTriggerProviderRegistry();
const NOW = new Date('2026-09-07T10:00:00.000Z');

// --- the fixtures the existing specs were written against --------------------

/** normalize-cloudwatch.spec.ts */
const cloudwatchAlarm = () => ({
  AlarmName: 'core-api-db-cpu-high',
  AlarmArn: 'arn:aws:cloudwatch:eu-west-1:123456789012:alarm:core-api-db-cpu-high',
  AWSAccountId: '123456789012',
  Region: 'EU (Ireland)',
  NewStateValue: 'ALARM',
  OldStateValue: 'OK',
  NewStateReason: 'Threshold Crossed: DbCpuUtilization > 90% for 5 datapoints',
  StateChangeTime: '2026-09-04T09:41:00.000+0000',
  Trigger: { Namespace: 'AWS/RDS', MetricName: 'CPUUtilization', Threshold: 90, Dimensions: [{ name: 'DBInstanceIdentifier', value: 'core-api-db' }] },
});

/** normalize-datadog.spec.ts */
const datadogWebhook = () => ({
  title: '[core-api] Log volume above expected on dev',
  alert_type: 'error',
  priority: 'P3',
  body: 'core-api is logging above its expected volume on dev.',
  tags: ['service:core-api', 'env:dev'],
  link: 'https://app.datadoghq.com/monitors/123',
});

/** normalize-coralogix.spec.ts */
const coralogixBody = () => ({
  alertName: 'Error spike',
  severity: 'critical',
  applicationName: 'checkout',
  subsystemName: 'payments',
  query: 'level:error',
});

/** normalize-sentry.spec.ts (Integration Platform shape) */
const sentryBody = () => ({
  action: 'triggered',
  actor: { id: 'sentry', name: 'Sentry', type: 'application' },
  data: {
    event: {
      event_id: 'e4874d664c3540c1a32eab185f12c5ab',
      project: 1,
      issue_id: '1117540176',
      issue_url: 'https://sentry.io/api/0/issues/1117540176/',
      level: 'error',
      title: 'ReferenceError: heck is not defined',
      culprit: '?(<anonymous>)',
      timestamp: 1566248777.677,
    },
    triggered_rule: 'Very Important Alert!',
  },
  installation: { uuid: 'a8e5d37a-696c-4c54-adb5-b3f28d64c7de' },
});

/** pagerduty-webhook.spec.ts */
const pagerdutyEnvelope = () => ({
  event: {
    id: 'EV-1',
    event_type: 'incident.triggered',
    occurred_at: '2026-08-07T10:15:00Z',
    data: {
      id: 'PGR0VU2',
      html_url: 'https://acme.pagerduty.com/incidents/PGR0VU2',
      title: 'Checkout 5xx rate above 2%',
      status: 'triggered',
      urgency: 'high',
      priority: { summary: 'P2' },
      service: { id: 'PF9KMXH', summary: 'checkout-api' },
      escalation_policy: { summary: 'Checkout on-call' },
    },
  },
});

/** normalize-opsgenie.spec.ts */
const opsgenieDelivery = () => ({
  action: 'Create',
  alert: {
    alertId: 'a1b2c3d4-0000-4000-8000-000000000000',
    message: 'CloudFront 5xx rate above threshold',
    priority: 'P1',
    source: 'Datadog',
    tags: ['service:checkout', 'prod'],
    updatedAt: 1499783377974000,
  },
});

/** normalize-github.spec.ts */
const githubCodeScanning = () => ({
  action: 'created',
  alert: {
    number: 7,
    html_url: 'https://github.com/acme/checkout/security/code-scanning/7',
    rule: { security_severity_level: 'critical' },
    created_at: '2026-08-18T10:00:00Z',
  },
  repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
});
const githubWorkflowRun = () => ({
  action: 'completed',
  workflow_run: {
    id: 99887766,
    name: 'Deploy production',
    conclusion: 'failure',
    path: '.github/workflows/deploy.yml',
    html_url: 'https://github.com/acme/checkout/actions/runs/99887766',
    updated_at: '2026-08-18T10:10:00Z',
  },
  repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
});

/** alertmanager-webhook.controller.spec.ts */
const alertmanagerBatch = () => ({
  version: '4',
  status: 'firing',
  groupKey: '{}:{alertname="OtelCollectorDown"}',
  receiver: 'landfall',
  groupLabels: { alertname: 'OtelCollectorDown' },
  commonLabels: { alertname: 'OtelCollectorDown', severity: 'critical', job: 'otel-collector' },
  commonAnnotations: { summary: 'OpenTelemetry Collector is not being scraped successfully' },
  externalURL: 'http://prometheus:9090',
  alerts: [
    {
      status: 'firing',
      labels: { alertname: 'OtelCollectorDown', severity: 'critical' },
      annotations: { summary: 'OpenTelemetry Collector is not being scraped successfully' },
      startsAt: '2026-08-24T00:00:00Z',
      fingerprint: 'abc123',
    },
  ],
});

/** test/fixtures/buzz-workflow/reaction-added.json — the one fixture on disk. */
const buzzDelivery = (): Record<string, unknown> =>
  JSON.parse(
    readFileSync(join(__dirname, '../../../test/fixtures/buzz-workflow/reaction-added.json'), 'utf8'),
  ) as Record<string, unknown>;

/** A Grafana unified-alerting webhook body (the Alertmanager-compatible shape plus Grafana's own fields). */
const grafanaBody = () => ({
  receiver: 'landfall',
  status: 'firing',
  orgId: 1,
  alerts: [
    {
      status: 'firing',
      labels: { alertname: 'HighP99Latency', severity: 'critical', service: 'origin' },
      annotations: { summary: 'p99 latency above 2s' },
      startsAt: '2026-09-07T09:41:00Z',
      fingerprint: 'f00',
    },
  ],
  groupLabels: { alertname: 'HighP99Latency' },
  commonLabels: { alertname: 'HighP99Latency', severity: 'critical', service: 'origin' },
  commonAnnotations: { summary: 'p99 latency above 2s' },
  externalURL: 'https://grafana.example.com/',
  version: '1',
  groupKey: '{}:{alertname="HighP99Latency"}',
  title: '[FIRING:1] HighP99Latency (origin)',
  state: 'alerting',
  message: '**Firing**\n\nValue: p99=2.4s',
});

/** A Cortex XDR incident-notification webhook body (641-cortex-xdr-integration).
 * Deliberately carries a `tags` array too — the exact field shape that would
 * misdetect as Datadog on the shared ingest-token surface (M4) were Cortex
 * XDR ever field-sniffed against it; it never is, because it authenticates
 * via its own `hmac-sha256` mode (M5). */
const cortexXdrIncident = () => ({
  incident_id: '7',
  creation_time: 1700000000000,
  modification_time: 1700000100000,
  severity: 'high',
  status: 'new',
  description: 'Suspicious PowerShell execution',
  alert_count: 3,
  alert_sources: ['XDR Agent'],
  tags: ['env:prod'],
  xdr_url: 'https://xdr.example.com/incident-view/7',
});

/** `sev-n` from the canonical `SEV-n` the pure lib mappers speak. */
const timeline = (mapped: { severity: string; basis: string }) => ({
  severity: mapped.severity.toLowerCase().replace('-', ''),
  basis: mapped.basis,
});

/** What the old `resolveTrigger` chain produced, expressed through the registry. */
function replay(provider: TriggerProvider, body: unknown, context?: Parameters<TriggerProvider['normalize']>[2]) {
  const normalized = provider.normalize(body, NOW, context);
  return {
    normalized,
    title: normalized.title,
    entity: provider.resolveEntity(normalized),
    severity: provider.severity(normalized),
  };
}

describe('TriggerProviderRegistry — the registry IS the vocabulary (R17, #320)', () => {
  it('registers exactly TRIGGER_PROVIDER_IDS, in that order', () => {
    expect(registry.ids()).toEqual([...TRIGGER_PROVIDER_IDS]);
    expect(TRIGGER_PROVIDERS.map((p) => p.id)).toEqual([...TRIGGER_PROVIDER_IDS]);
  });

  it('TriggerSourceSchema.options equals the registered ids plus the two internal sources', () => {
    expect([...TriggerSourceSchema.options]).toEqual([...registry.ids(), ...INTERNAL_TRIGGER_SOURCES]);
  });

  it('holds one provider per id, each declaring a complete port', () => {
    for (const provider of registry.list()) {
      expect(registry.get(provider.id)).toBe(provider);
      expect(['hmac-sha256', 'shared-header', 'ingest-token']).toContain(provider.auth.mode);
      expect(provider.auth.secretRef.length).toBeGreaterThan(0);
      expect(provider.maxBodyBytes).toBeGreaterThan(0);
      if (provider.auth.mode === 'shared-header') expect(provider.auth.header).toMatch(/^x-landfall-/);
      if (provider.auth.mode === 'hmac-sha256') {
        expect(provider.auth.signatureHeader).toBeDefined();
        expect(provider.auth.scheme).toBeDefined();
        expect(provider.auth.tenantFrom).toBeDefined();
      }
      expect(provider.capabilities()).toEqual({
        detection: expect.any(Boolean),
        identity: expect.any(Boolean),
        recovery: expect.any(Boolean),
        formBody: expect.any(Boolean),
        urlSlug: expect.any(Boolean),
      });
    }
  });

  it('refuses a double registration and an unknown lookup', () => {
    const fresh = new TriggerProviderRegistry().register(TRIGGER_PROVIDERS[0]);
    expect(() => fresh.register(TRIGGER_PROVIDERS[0])).toThrow(/already registered/);
    expect(fresh.get('bogus')).toBeUndefined();
    expect(() => fresh.require('bogus')).toThrow(/no trigger provider registered/);
    expect(registry.get('manual')).toBeUndefined();
  });

  it('derives the generic routes from the ids, and never claims the Slack interactivity path', () => {
    for (const id of TRIGGER_PROVIDER_IDS) {
      expect(TRIGGER_PROVIDER_ROUTES).toContain(`triggers/${id}`);
      expect(TRIGGER_PROVIDER_ROUTES).toContain(`triggers/${id}/:slug`);
    }
    expect(TRIGGER_PROVIDER_ROUTES.some((r) => r.includes('slack'))).toBe(false);
    expect(TRIGGER_PROVIDER_ROUTES.some((r) => r.includes(':provider'))).toBe(false);
  });
});

describe('detection on the shared ingest-token surface — order unchanged', () => {
  it.each([
    ['cloudwatch', cloudwatchAlarm()],
    ['datadog', datadogWebhook()],
    ['coralogix', coralogixBody()],
    ['sentry', sentryBody()],
  ])('recognizes a %s body', (id, body) => {
    expect(registry.detect(body, { mode: 'ingest-token' })?.id).toBe(id);
    expect(normalizeAutomated(body).source).toBe(id);
  });

  it('CloudWatch and Datadog still win a body that also carries a Coralogix-ish field', () => {
    expect(normalizeAutomated({ ...cloudwatchAlarm(), applicationName: 'x' }).source).toBe('cloudwatch');
    expect(normalizeAutomated({ ...datadogWebhook(), alertName: 'x' }).source).toBe('datadog');
    expect(normalizeAutomated({ ...coralogixBody(), data: { event: { event_id: 'e', issue_id: 'i' } } }).source).toBe('coralogix');
  });

  it('never ingests a body shaped like another auth mode on an ingest token', () => {
    expect(registry.detect(buzzDelivery(), { mode: 'ingest-token' })).toBeUndefined();
    expect(registry.detect(alertmanagerBatch(), { mode: 'ingest-token' })).toBeUndefined();
    expect(registry.detect(opsgenieDelivery(), { mode: 'ingest-token' })).toBeUndefined();
    expect(registry.detect(pagerdutyEnvelope(), { mode: 'ingest-token' })).toBeUndefined();
    // 641-cortex-xdr-integration (M4/M5): cortex-xdr's OWN provider is never
    // among the ingest-token-mode candidates (it is hmac-sha256) — see the
    // dedicated M4/M5 test below for what a cortex-xdr-shaped body actually
    // does on this surface, which is more subtle than "never matches
    // anything" (Datadog's own pre-existing loose detector still claims it).
    expect(registry.detect(cortexXdrIncident(), { mode: 'ingest-token' })?.id).not.toBe('cortex-xdr');
    expect(() => normalizeAutomated({ hello: 'world' })).toThrow(UnprocessableEntityException);
    expect(() => normalizeAutomated(buzzDelivery())).toThrow(UnprocessableEntityException);
  });

  it("M4 collision (senior review, resolved structurally by M5, not by fixing Datadog's own detector): a Cortex XDR body still satisfies isDatadogWebhook's loose `tags` check on the ingest-token surface — the fix is that a GENUINE Cortex XDR delivery never reaches that surface at all", () => {
    // The collision the review found: isDatadogWebhook matches ANY body
    // carrying a `tags` array, and Cortex XDR incidents carry one too. This
    // is still true after M5 — fixing it was never the point, and doing so
    // would only be a hand-fix for THIS one collision (the review's own
    // rejected alternative), leaving the shared surface's field-sniffing
    // fragility latent for the next provider.
    expect(isDatadogWebhook(cortexXdrIncident())).toBe(true);
    expect(registry.detect(cortexXdrIncident(), { mode: 'ingest-token' })?.id).toBe('datadog');
    // What M5 actually guarantees: cortex-xdr's own auth mode is hmac-sha256,
    // so a GENUINE Cortex XDR delivery — signed with X-XDR-HMAC-SHA256, sent
    // to its own /triggers/cortex-xdr/:slug route — never carries a bearer
    // ingest token and never reaches this ingest-token detect() call in the
    // first place (`verifyIngestToken` 401s it before any body shape is
    // inspected). The scenario above (a cortex-xdr-shaped body arriving on
    // the shared ingest-token surface with a VALID bearer token for some
    // org) is not a real delivery path — it would require an attacker or a
    // misconfiguration to already hold a valid ingest token, at which point
    // Datadog's own loose detector is the pre-existing, orthogonal behavior
    // this feature neither introduces nor is responsible for fixing.
    expect(registry.require('cortex-xdr').auth.mode).toBe('hmac-sha256');
    // A genuine Datadog delivery is completely unaffected either way.
    expect(registry.detect(datadogWebhook(), { mode: 'ingest-token' })?.id).toBe('datadog');
  });

  it('recognizes every provider body without a URL, and tells Grafana from Alertmanager', () => {
    expect(registry.detect(pagerdutyEnvelope())?.id).toBe('pagerduty');
    expect(registry.detect(opsgenieDelivery())?.id).toBe('opsgenie');
    expect(registry.detect(githubCodeScanning())?.id).toBe('github');
    expect(registry.detect(githubWorkflowRun())?.id).toBe('github');
    expect(registry.detect(alertmanagerBatch())?.id).toBe('alertmanager');
    expect(registry.detect(buzzDelivery())?.id).toBe('buzz');
    expect(registry.detect(grafanaBody())?.id).toBe('grafana');
  });
});

describe('every fixture replays through the registry to the same title, entity and severity', () => {
  it('cloudwatch (normalize-cloudwatch.spec.ts): no service hint → unknown entity, metric not 5xx → sev3', () => {
    const r = replay(registry.require('cloudwatch'), cloudwatchAlarm());
    expect(r.title).toBe('core-api-db-cpu-high');
    expect(r.normalized.entityHints).toEqual(['namespace:AWS/RDS', 'DBInstanceIdentifier:core-api-db']);
    expect(r.entity).toEqual({ kind: 'unknown', id: 'core-api-db-cpu-high' });
    expect(r.severity).toEqual({ severity: 'sev3', basis: 'cloudwatch state=ALARM' });
    expect(r.normalized.externalRef?.id).toBe('cloudwatch:arn:aws:cloudwatch:eu-west-1:123456789012:alarm:core-api-db-cpu-high');
    expect(resolveTrigger(normalizeAutomated(cloudwatchAlarm()))).toEqual({
      entity: r.entity,
      entityDerived: 'title',
      proposedSeverity: 'sev3',
      severityBasis: 'cloudwatch state=ALARM',
    });
  });

  it('cloudwatch: a 5xx metric and an OK transition keep their old severities', () => {
    const p = registry.require('cloudwatch');
    const fiveXx = replay(p, { ...cloudwatchAlarm(), Trigger: { MetricName: '5xxErrorRate', Threshold: 2, Dimensions: [{ name: 'DistributionId', value: 'E1' }] } });
    expect(fiveXx.entity).toEqual({ kind: 'cloudfront_distribution', id: 'E1' });
    expect(fiveXx.severity).toEqual({ severity: 'sev2', basis: 'cloudwatch state=ALARM metric=5xxErrorRate threshold=2' });
    expect(replay(p, { ...cloudwatchAlarm(), NewStateValue: 'OK' }).severity).toEqual({
      severity: 'sev4',
      basis: 'cloudwatch state=OK (recovered)',
    });
  });

  it('datadog (normalize-datadog.spec.ts): service tag → service entity, P3 → sev3', () => {
    const r = replay(registry.require('datadog'), datadogWebhook());
    expect(r.title).toBe('[core-api] Log volume above expected on dev');
    expect(r.entity).toEqual({ kind: 'service', id: 'core-api' });
    expect(r.severity).toEqual({ severity: 'sev3', basis: 'datadog priority=P3' });
    expect(r.normalized.severityHints).toEqual({ priority: 'P3', state: 'error' });
    expect(resolveTrigger(normalizeAutomated(datadogWebhook())).proposedSeverity).toBe('sev3');
    expect(replay(registry.require('datadog'), { ...datadogWebhook(), priority: undefined }).severity).toEqual({
      severity: 'sev2',
      basis: 'datadog alert_type=error',
    });
  });

  it('coralogix (normalize-coralogix.spec.ts): application → service entity, critical → sev1 with coralogix provenance', () => {
    const r = replay(registry.require('coralogix'), coralogixBody());
    expect(r.title).toBe('Error spike');
    expect(r.normalized.rawSummary).toBe('Error spike (signal: level:error)');
    expect(r.entity).toEqual({ kind: 'service', id: 'checkout' });
    expect(r.severity).toEqual(timeline(coralogixSeverity('critical')));
    expect(r.severity.severity).toBe('sev1');
    expect(r.severity.basis).toMatch(/^coralogix /);
    expect(resolveTrigger(normalizeAutomated(coralogixBody())).severityBasis).toBe(r.severity.basis);
  });

  it('sentry (normalize-sentry.spec.ts): numeric project → unresolved entity, error → sev2 with sentry provenance', () => {
    const r = replay(registry.require('sentry'), sentryBody());
    expect(r.title).toBe('ReferenceError: heck is not defined');
    expect(r.normalized.entityHints).toEqual(['project:1']);
    expect(r.entity).toEqual({ kind: 'unknown', id: 'ReferenceError: heck is not defined' });
    expect(r.severity).toEqual(timeline(sentrySeverity('error')));
    expect(r.severity.severity).toBe('sev2');
    expect(r.normalized.occurredAt).toBe(new Date(1566248777.677 * 1000).toISOString());
    expect(resolveTrigger(normalizeAutomated(sentryBody()))).toEqual({
      entity: r.entity,
      entityDerived: 'title',
      proposedSeverity: r.severity.severity,
      severityBasis: r.severity.basis,
    });
  });

  it('pagerduty (pagerduty-webhook.spec.ts): service summary → service entity, P2 → sev2, envelope validated', () => {
    const p = registry.require('pagerduty');
    const r = replay(p, pagerdutyEnvelope());
    const parsed = parsePdWebhookEnvelope(pagerdutyEnvelope());
    if (parsed === null || 'unsupported' in parsed) throw new Error('fixture must parse');
    const old = normalizePagerDutyTrigger(parsed);
    expect(r.title).toBe(old.title);
    expect(r.normalized.entityHints).toEqual(['service:checkout-api']);
    expect(r.entity).toEqual({ kind: 'service', id: 'checkout-api' });
    expect(r.severity.severity).toBe('sev2');
    expect(r.severity.basis).toContain('pagerduty');
    expect(r.normalized.rawSummary).toContain('Checkout on-call');
    expect(resolveTrigger(old)).toEqual({ entity: r.entity, entityDerived: 'hint', proposedSeverity: 'sev2', severityBasis: r.severity.basis });
    // Urgency fallback, exactly as the old arm did it.
    const low = { event: { ...pagerdutyEnvelope().event, data: { ...pagerdutyEnvelope().event.data, priority: null, urgency: 'low' } } };
    expect(replay(p, low).severity).toEqual({ severity: 'sev4', basis: expect.stringContaining('urgency=low') });
    // A non-envelope is refused, never mapped into "PagerDuty incident undefined".
    expect(() => p.normalize({ hello: 'world' }, NOW)).toThrow(UnprocessableEntityException);
    expect(() => p.normalize({ event: { ...pagerdutyEnvelope().event, event_type: 'incident.annotated' } }, NOW)).toThrow(
      UnprocessableEntityException,
    );
  });

  it('opsgenie (normalize-opsgenie.spec.ts): first tag → service entity, P1 → sev1 via the SEV-1 bucket', () => {
    const p = registry.require('opsgenie');
    const r = replay(p, opsgenieDelivery());
    const old = toOpsgenieTrigger(normalizeOpsgenie(opsgenieDelivery(), NOW.toISOString()));
    expect(r.normalized).toEqual(old);
    expect(r.title).toBe('CloudFront 5xx rate above threshold');
    expect(r.entity).toEqual({ kind: 'service', id: 'checkout' });
    expect(r.severity).toEqual({ severity: 'sev1', basis: 'opsgenie priority=SEV-1' });
    expect(resolveTrigger(old)).toEqual({ entity: r.entity, entityDerived: 'hint', proposedSeverity: 'sev1', severityBasis: 'opsgenie priority=SEV-1' });
    expect(replay(p, { ...opsgenieDelivery(), alert: { ...opsgenieDelivery().alert, priority: 'P4' } }).severity).toEqual({
      severity: 'sev3',
      basis: 'opsgenie priority=SEV-3',
    });
  });

  it('github (normalize-github.spec.ts): mapped service wins, critical → sev1, workflow_run failure → sev2 floor', () => {
    const p = registry.require('github');
    const mapped = replay(p, githubCodeScanning(), { eventType: 'code_scanning_alert', entityService: 'checkout-service' });
    expect(mapped.normalized).toEqual(normalizeGithubTrigger('code_scanning_alert', githubCodeScanning(), 'checkout-service'));
    expect(mapped.entity).toEqual({ kind: 'service', id: 'checkout-service' });
    expect(mapped.severity).toEqual(timeline(githubSeverity('critical')));
    expect(mapped.severity.severity).toBe('sev1');
    expect(mapped.severity.basis).toMatch(/^github /);
    expect(resolveTrigger(mapped.normalized)).toEqual({
      entity: mapped.entity,
      entityDerived: 'hint',
      proposedSeverity: 'sev1',
      severityBasis: mapped.severity.basis,
    });
    // No context at all: the event type comes from the body's shape, the entity from owner/repo.
    const bare = replay(p, githubCodeScanning());
    expect(bare.entity).toEqual({ kind: 'service', id: 'acme/checkout' });
    expect(bare.title).toBe('acme/checkout: code scanning alert (critical)');
    const run = replay(p, githubWorkflowRun(), { headers: { 'x-github-event': 'workflow_run' }, entityService: 'checkout-service' });
    expect(run.title).toContain('Deploy production');
    expect(run.severity).toEqual({ severity: 'sev2', basis: 'github deploy-critical workflow_run failure' });
    expect(() => p.normalize({ repository: { full_name: 'a/b' }, hello: 'world' }, NOW)).toThrow(UnprocessableEntityException);
  });

  it('alertmanager (alertmanager-webhook.controller.spec.ts): job → service entity, critical → sev1, groupKey is the attach identity', () => {
    const p = registry.require('alertmanager');
    const r = replay(p, alertmanagerBatch());
    const old = normalizeAlertmanager(alertmanagerBatch());
    expect(r.title).toBe('OtelCollectorDown');
    expect(r.normalized.entityHints).toEqual(['service:otel-collector']);
    expect(r.normalized.severityHints.priority).toBe('critical');
    expect(r.entity).toEqual({ kind: 'service', id: 'otel-collector' });
    expect(r.severity).toEqual(timeline(alertmanagerSeverity('critical')));
    expect(r.severity.severity).toBe('sev1');
    expect(resolveTrigger(old)).toEqual({ entity: r.entity, entityDerived: 'hint', proposedSeverity: 'sev1', severityBasis: r.severity.basis });
    // The registry path additionally carries the identities the dedicated controller builds itself.
    expect(r.normalized.externalRef).toEqual({
      system: 'alertmanager',
      id: '{}:{alertname="OtelCollectorDown"}',
      deliveryId: '{}:{alertname="OtelCollectorDown"}:1-abc123',
      url: 'http://prometheus:9090',
    });
    const { externalRef: _ref, deliveryIdSource: _src, kind: _kind, ...rest } = r.normalized;
    expect(rest).toEqual(old);
  });

  it('buzz (test/fixtures/buzz-workflow/reaction-added.json): channel hint does not resolve, `down` → sev2', () => {
    const p = registry.require('buzz');
    const r = replay(p, buzzDelivery());
    const old = normalizeBuzz(readBuzzWebhookBody(buzzDelivery()));
    expect(r.normalized).toEqual(old);
    expect(r.title).toBe('Buzz: checkout is DOWN for EU customers since 09:41, 5xx from the edge');
    expect(r.entity).toEqual({ kind: 'unknown', id: r.title });
    expect(r.severity).toEqual({ severity: 'sev2', basis: 'buzz keyword=down' });
    expect(resolveTrigger(old)).toEqual({ entity: r.entity, entityDerived: 'title', proposedSeverity: 'sev2', severityBasis: 'buzz keyword=down' });
    expect(replay(p, { ...buzzDelivery(), text: 'can someone look at the dashboard?' }).severity).toEqual({
      severity: 'sev3',
      basis: 'buzz default',
    });
    expect(r.normalized.externalRef?.id).toBe(buzzDelivery()['message_id']);
  });

  it('grafana (new): rule name is the title, service label → service entity, critical → sev1, group key is the attach identity', () => {
    const p = registry.require('grafana');
    const r = replay(p, grafanaBody());
    expect(r.title).toBe('HighP99Latency');
    expect(r.entity).toEqual({ kind: 'service', id: 'origin' });
    expect(r.severity).toEqual({ severity: 'sev1', basis: 'grafana severity=critical' });
    expect(r.normalized.externalRef).toMatchObject({ system: 'grafana', id: 'grafana:group:{}:{alertname="HighP99Latency"}', url: 'https://grafana.example.com/' });
    expect(r.normalized.deliveryIdSource).toBe('derived');
    expect(r.normalized.kind).toBe('trigger');
    expect(r.normalized.occurredAt).toBe('2026-09-07T09:41:00.000Z');
    expect(resolveTrigger(r.normalized)).toEqual({ entity: r.entity, entityDerived: 'hint', proposedSeverity: 'sev1', severityBasis: 'grafana severity=critical' });
    // The same table libs/triggers' preview mapper uses: warn* → sev2, anything else → sev3; resolved → recovery.
    const warn = replay(p, { ...grafanaBody(), commonLabels: { alertname: 'HighP99Latency', severity: 'warning' }, status: 'resolved' });
    expect(warn.severity).toEqual({ severity: 'sev2', basis: 'grafana severity=warning' });
    expect(warn.normalized.kind).toBe('recovery');
    expect(replay(p, { ...grafanaBody(), commonLabels: {}, alerts: [] }).severity).toEqual({ severity: 'sev3', basis: 'grafana severity=unknown' });
    expect(p.auth).toEqual({ mode: 'shared-header', secretRef: 'organization.triggerIngestTokenHash', header: 'x-landfall-grafana-secret' });
  });

  it('cortex-xdr (641-cortex-xdr-integration): alert source hint, high -> sev2, xdr_url is the click-through, hmac-sha256 auth', () => {
    const p = registry.require('cortex-xdr');
    expect(p.auth).toEqual({
      mode: 'hmac-sha256',
      secretRef: 'integration:cortex-xdr.webhookSecret',
      signatureHeader: 'x-xdr-hmac-sha256',
      scheme: 'cortex-xdr-sha256',
      tenantFrom: 'url-slug',
    });
    const r = replay(p, cortexXdrIncident());
    expect(r.title).toBe('Cortex XDR incident 7');
    expect(r.normalized.entityHints).toEqual(['XDR Agent']);
    expect(r.entity).toEqual({ kind: 'unknown', id: 'Cortex XDR incident 7' });
    expect(r.severity).toEqual(timeline(cortexXdrSeverity('high')));
    expect(r.severity.severity).toBe('sev2');
    expect(r.severity.basis).toMatch(/^cortex-xdr /);
    expect(r.normalized.occurredAt).toBe(new Date(1700000000000).toISOString());
    expect(r.normalized.rawSummary).toBe('Suspicious PowerShell execution');
    expect(r.normalized.externalRef).toMatchObject({
      system: 'cortex-xdr',
      id: 'cortex-xdr:incident:7',
      url: 'https://xdr.example.com/incident-view/7',
    });
    expect(r.normalized.deliveryIdSource).toBe('derived');
    expect(r.normalized.kind).toBe('trigger');
    // 20260921-112107: the alert-source hint does not parse, so the entity is the
    // title placeholder — display only, and never an `entityKey` on the record.
    expect(resolveTrigger(r.normalized)).toEqual({ entity: r.entity, entityDerived: 'title', proposedSeverity: 'sev2', severityBasis: r.severity.basis });

    // A repeat delivery for the SAME incident_id attaches to the same
    // identity (FR-010) even though its content-hash deliveryId differs
    // (S5: deliveryId is a per-delivery nonce, not a stable replay key).
    const repeat = replay(p, { ...cortexXdrIncident(), status: 'in_progress', modification_time: 1700000200000 });
    expect(repeat.normalized.externalRef?.id).toBe(r.normalized.externalRef?.id);
    expect(repeat.normalized.externalRef?.deliveryId).not.toBe(r.normalized.externalRef?.deliveryId);

    // A resolved-family status maps to a recovery, not a fresh trigger.
    const resolved = replay(p, { ...cortexXdrIncident(), status: 'resolved_true_positive' });
    expect(resolved.normalized.kind).toBe('recovery');

    expect(p.detects(cortexXdrIncident())).toBe(true);
    expect(p.detects({ incident_id: '7' })).toBe(false); // no creation_time
    expect(p.detects({ creation_time: 1700000000000 })).toBe(false); // no incident_id
  });

  it('the two person-originated sources still resolve outside the registry', () => {
    const manual: NormalizedTrigger = {
      source: 'manual',
      title: 'Checkout is slow',
      occurredAt: NOW.toISOString(),
      entityHints: ['service:checkout'],
      severityHints: { priority: 'sev1' },
      rawSummary: 'Checkout is slow',
      rawPayload: {},
    };
    expect(resolveTrigger(manual)).toEqual({ entity: { kind: 'service', id: 'checkout' }, entityDerived: 'hint', proposedSeverity: 'sev1', severityBasis: 'manual severity=sev1' });
    expect(resolveTrigger({ ...manual, severityHints: {} }).severityBasis).toBe('manual default');
    expect(resolveTrigger({ ...manual, source: 'edge-investigation', severityHints: {} })).toEqual({
      entity: { kind: 'service', id: 'checkout' },
      entityDerived: 'hint',
      proposedSeverity: 'sev4',
      severityBasis: 'edge-investigation declared (provisional, unconfirmed)',
    });
  });
});

describe('trigger-body-limit — one parser per provider, from maxBodyBytes', () => {
  it('spells each provider cap the way body-parser reads it', () => {
    expect(bodyLimitFor(registry.require('pagerduty'))).toBe('512kb');
    expect(bodyLimitFor(registry.require('opsgenie'))).toBe('512kb');
    expect(bodyLimitFor(registry.require('github'))).toBe('1mb');
    expect(bodyLimitFor(registry.require('alertmanager'))).toBe('512kb');
    expect(bodyLimitFor(registry.require('buzz'))).toBe('256kb');
    expect(bodyLimitFor(registry.require('grafana'))).toBe('512kb');
    expect(bodyLimitFor(registry.require('datadog'))).toBe('12mb');
    expect(bodyLimitFor(registry.require('cortex-xdr'))).toBe('12mb');
  });

  it('registers a JSON parser for every provider and a form parser only where declared, anchored to the generic route', () => {
    const registrations = triggerBodyParserRegistrations();
    for (const id of TRIGGER_PROVIDER_IDS) {
      const json = registrations.find((r) => r.providerId === id && r.kind === 'json');
      expect(json).toBeDefined();
      const req = (url: string, contentType = 'application/json') =>
        ({ method: 'POST', url, headers: { 'content-type': contentType } }) as never;
      expect(json!.type(req(`/triggers/${id}`))).toBe(true);
      expect(json!.type(req(`/triggers/${id}/acme`))).toBe(true);
      expect(json!.type(req(`/triggers/${id}/acme/extra`))).toBe(false);
      expect(json!.type(req(`/x/triggers/${id}`))).toBe(false);
      expect(json!.type(req(`/triggers/${id}`, 'text/plain'))).toBe(false);
    }
    expect(registrations.filter((r) => r.kind === 'urlencoded').map((r) => r.providerId)).toEqual(['buzz']);
  });
});

// specs/20260921-101054-war-room-chat-context (FR-026, research.md R10, T046):
// the runbook / dashboard / alert links each provider lifts off its delivery,
// already filtered (http(s) only, deduplicated, ≤ 10) so they ride verbatim
// onto `incident.triggered.links`.
describe('trigger links (FR-026) — Alertmanager, Grafana, PagerDuty', () => {
  it('alertmanager: runbook_url (batch, then per alert) → runbook; each alert\'s generatorURL → alert; non-http(s) and duplicates dropped', () => {
    const body = {
      ...alertmanagerBatch(),
      commonAnnotations: { summary: 's', runbook_url: 'https://wiki.example.com/runbooks/otel-collector' },
      alerts: [
        {
          ...alertmanagerBatch().alerts[0],
          annotations: { runbook_url: 'https://wiki.example.com/runbooks/otel-collector' }, // duplicate of the batch-level one
          generatorURL: 'http://prometheus:9090/graph?g0.expr=up%7Bjob%3D%22otel-collector%22%7D%20%3D%3D%200',
        },
        { labels: { alertname: 'Other' }, annotations: { runbook_url: 'javascript:alert(1)' }, generatorURL: 'ftp://nope' },
      ],
    };
    const r = replay(registry.require('alertmanager'), body);
    expect(r.normalized.links).toEqual([
      { kind: 'runbook', url: 'https://wiki.example.com/runbooks/otel-collector', label: 'Runbook' },
      { kind: 'alert', url: 'http://prometheus:9090/graph?g0.expr=up%7Bjob%3D%22otel-collector%22%7D%20%3D%3D%200', label: 'OtelCollectorDown' },
    ]);
    // The pre-existing fixture carries none → the key is absent, not `[]` (byte-identical payloads).
    expect(replay(registry.require('alertmanager'), alertmanagerBatch()).normalized).not.toHaveProperty('links');
  });

  it('grafana: runbook_url → runbook; dashboardURL / panelURL → dashboard, labeled by rule', () => {
    const base = grafanaBody();
    const body = {
      ...base,
      alerts: [
        {
          ...base.alerts[0],
          annotations: { summary: 'p99', runbook_url: 'https://wiki.example.com/runbooks/p99' },
          dashboardURL: 'https://grafana.example.com/d/abc/origin',
          panelURL: 'https://grafana.example.com/d/abc/origin?viewPanel=3',
        },
      ],
    };
    const r = replay(registry.require('grafana'), body);
    expect(r.normalized.links).toEqual([
      { kind: 'runbook', url: 'https://wiki.example.com/runbooks/p99', label: 'Runbook: HighP99Latency' },
      { kind: 'dashboard', url: 'https://grafana.example.com/d/abc/origin', label: 'Dashboard: HighP99Latency' },
      { kind: 'dashboard', url: 'https://grafana.example.com/d/abc/origin?viewPanel=3', label: 'Panel: HighP99Latency' },
    ]);
    expect(replay(registry.require('grafana'), base).normalized).not.toHaveProperty('links');
  });

  it('pagerduty: links[] {href, text} → runbook when the caption says runbook, else dashboard; the caption is the label', () => {
    const env = pagerdutyEnvelope();
    const body = {
      event: {
        ...env.event,
        data: {
          ...env.event.data,
          links: [
            { href: 'https://wiki.example.com/runbooks/checkout', text: 'Checkout Runbook' },
            { href: 'https://grafana.example.com/d/checkout', text: 'Checkout dashboard' },
            { href: 'not a url', text: 'Runbook (broken)' },
          ],
        },
      },
    };
    const r = replay(registry.require('pagerduty'), body);
    expect(r.normalized.links).toEqual([
      { kind: 'runbook', url: 'https://wiki.example.com/runbooks/checkout', label: 'Checkout Runbook' },
      { kind: 'dashboard', url: 'https://grafana.example.com/d/checkout', label: 'Checkout dashboard' },
    ]);
    expect(replay(registry.require('pagerduty'), env).normalized).not.toHaveProperty('links');
  });

  it('caps at ten links per trigger', () => {
    const alerts = Array.from({ length: 12 }, (_, i) => ({ labels: { alertname: `A${i}` }, generatorURL: `https://prom.example.com/g/${i}` }));
    const r = replay(registry.require('alertmanager'), { ...alertmanagerBatch(), alerts });
    expect(r.normalized.links).toHaveLength(10);
  });
});
