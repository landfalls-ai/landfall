// alertmanager-webhook.controller.spec.ts — 20260824-otel-collector (T035, US3). Mirrors
// opsgenie-webhook.controller.spec.ts's structure: the guard's own authentication is proven in
// alertmanager-webhook.guard.spec.ts; the normalizer's field mapping is a defensive-total
// function with no throw path to test separately. What matters here is the DISPATCH skeleton —
// `firing` opens, `firing` with an existing groupKey attaches (no second incident), `resolved`
// opens nothing, an unrecognized `version` or a body with no usable `groupKey` is `202
// {outcome:"ignored"}` rather than a 4xx (contracts/alertmanager-webhook.md's retry-storm
// rationale) — and that the tenant comes from the guard, never from the body.

import 'reflect-metadata';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import {
  AlertmanagerWebhookController,
  type AlertmanagerIngestResponse,
} from './alertmanager-webhook.controller';
import { AlertmanagerWebhookGuard, type AlertmanagerWebhookRequest } from './alertmanager-webhook.guard';
import { TriggersService } from './triggers.service';

const ORG = { id: '88888888-8888-4888-8888-888888888888', slug: 'acme' };

function authed(): AlertmanagerWebhookRequest {
  return { headers: {}, alertmanagerOrg: { ...ORG } };
}

/** A realistic Alertmanager `webhook_configs` payload; override any field per test. */
function payload(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

describe('AlertmanagerWebhookController — dispatch', () => {
  it('firing + no existing incident: opens, calls TriggersService.ingestAlertmanager with a normalized trigger and an externalRef keyed on groupKey', async () => {
    const ingestAlertmanager = jest.fn(async (..._args: Parameters<TriggersService['ingestAlertmanager']>) => ({
      outcome: 'opened' as const,
      incidentId: 'inc-1',
      workspaceUrl: 'https://app.landfalls.ai/o/acme/incidents/inc-1',
    }));
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    const result = await controller.ingest(authed(), payload());

    expect(result).toEqual<AlertmanagerIngestResponse>({
      outcome: 'opened',
      incidentId: 'inc-1',
      workspaceUrl: 'https://app.landfalls.ai/o/acme/incidents/inc-1',
    });
    expect(ingestAlertmanager).toHaveBeenCalledTimes(1);
    const [normalized, org, groupKey, externalRef] = ingestAlertmanager.mock.calls[0];
    expect(org).toEqual(ORG);
    expect(groupKey).toBe('{}:{alertname="OtelCollectorDown"}');
    expect(normalized.source).toBe('alertmanager');
    expect(normalized.title).toBe('OtelCollectorDown');
    expect(normalized.entityHints).toEqual(['service:otel-collector']);
    expect(normalized.severityHints.priority).toBe('critical');
    expect(externalRef).toEqual({
      system: 'alertmanager',
      id: '{}:{alertname="OtelCollectorDown"}',
      deliveryId: expect.stringContaining('{}:{alertname="OtelCollectorDown"}:'),
      url: 'http://prometheus:9090',
    });
  });

  it('M2 REGRESSION (senior design review): firing + an active maintenance window suppresses it — reports "suppressed", never "opened" with an empty incidentId', async () => {
    const ingestAlertmanager = jest.fn(async () => ({
      outcome: 'suppressed' as const,
      incidentId: '',
      workspaceUrl: '',
    }));
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    const result = await controller.ingest(authed(), payload());

    expect(result).toEqual<AlertmanagerIngestResponse>({ outcome: 'suppressed', incidentId: '', workspaceUrl: '' });
    expect(result.outcome).not.toBe('opened');
  });

  it('firing + an incident already carries this groupKey: attaches, writes nothing new', async () => {
    const ingestAlertmanager = jest.fn(async () => ({
      outcome: 'attached' as const,
      incidentId: 'inc-1',
      workspaceUrl: 'https://app.landfalls.ai/o/acme/incidents/inc-1',
    }));
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    const result = await controller.ingest(authed(), payload());

    expect(result.outcome).toBe('attached');
    expect(result.incidentId).toBe('inc-1');
  });

  it('resolved: ignored, opens nothing, never calls ingestAlertmanager', async () => {
    const ingestAlertmanager = jest.fn();
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    const result = await controller.ingest(authed(), payload({ status: 'resolved' }));

    expect(result).toEqual({ outcome: 'ignored' });
    expect(ingestAlertmanager).not.toHaveBeenCalled();
  });

  it('an unrecognized schema version: ignored, not a 4xx (retry-storm rationale)', async () => {
    const ingestAlertmanager = jest.fn();
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    const result = await controller.ingest(authed(), payload({ version: '5' }));

    expect(result).toEqual({ outcome: 'ignored' });
    expect(ingestAlertmanager).not.toHaveBeenCalled();
  });

  it('a body with no usable groupKey: ignored', async () => {
    const ingestAlertmanager = jest.fn();
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    const result = await controller.ingest(authed(), payload({ groupKey: '' }));

    expect(result).toEqual({ outcome: 'ignored' });
    expect(ingestAlertmanager).not.toHaveBeenCalled();
  });

  it('a body that is not a JSON object: ignored (defensive — no usable groupKey)', async () => {
    const ingestAlertmanager = jest.fn();
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    const result = await controller.ingest(authed(), 'not-an-object');

    expect(result).toEqual({ outcome: 'ignored' });
    expect(ingestAlertmanager).not.toHaveBeenCalled();
  });

  it('a Landfall-side failure while opening/attaching surfaces as 503, never a 202', async () => {
    const ingestAlertmanager = jest.fn(async () => {
      throw new Error('db unavailable');
    });
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    await expect(controller.ingest(authed(), payload())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('THE TENANT COMES FROM THE GUARD: an unauthenticated request (guard mis-wired) is refused, never trusted', async () => {
    const ingestAlertmanager = jest.fn();
    const controller = new AlertmanagerWebhookController({ ingestAlertmanager } as unknown as TriggersService);

    await expect(controller.ingest({ headers: {} }, payload())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(ingestAlertmanager).not.toHaveBeenCalled();
  });
});

describe('AlertmanagerWebhookController — route metadata', () => {
  const handler = AlertmanagerWebhookController.prototype.ingest;

  it('is POST /triggers/alertmanager, with no :slug path segment', () => {
    expect(Reflect.getMetadata('path', handler)).toBe('triggers/alertmanager');
    // RequestMethod.POST
    expect(Reflect.getMetadata('method', handler)).toBe(1);
  });

  it('answers 202 for every authenticated outcome', () => {
    expect(Reflect.getMetadata('__httpCode__', handler)).toBe(202);
  });

  it('is guarded by AlertmanagerWebhookGuard and by nothing session-shaped', () => {
    const guards = (Reflect.getMetadata('__guards__', handler) ?? []) as unknown[];
    expect(guards).toContain(AlertmanagerWebhookGuard);
    // A public webhook: a session guard here would refuse every real delivery, since
    // Alertmanager holds no Landfall session.
    expect(guards).not.toContain('SessionAuthGuard');
  });

  function throttlerMetadata(field: 'LIMIT' | 'TTL'): unknown {
    const key = Reflect.getMetadataKeys(handler).find((k) => new RegExp(`^THROTTLER:${field}\\W*default$`).test(String(k)));
    return key === undefined ? undefined : Reflect.getMetadata(key, handler);
  }

  it('carries its own throttle budget (60/min), not left to the global default alone', () => {
    expect(throttlerMetadata('LIMIT')).toBe(60);
    expect(throttlerMetadata('TTL')).toBe(60_000);
  });
});
