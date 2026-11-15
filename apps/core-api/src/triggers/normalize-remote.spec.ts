// normalize-remote.spec.ts, 20260906-204144-data-source-sdk (US4, research R7; contracts/
// source-protocol.md "Triggering"). Modelled on normalize-buzz.spec.ts: the function sits
// behind the PUBLIC token ingest door, so most of this file feeds it bodies a well-behaved
// service would never send, and checks that the remote branch is the LAST and narrowest in
// `normalizeAutomated`'s chain. Then the severity arm, and the connection check in
// `TriggersService.ingestAutomated` (422 + `trigger.rejected`).
import { UnprocessableEntityException } from '@nestjs/common';
import { normalizeAutomated } from './normalize';
import { isRemoteSourceTrigger, normalizeRemoteSource, remoteConnectionIdOf } from './providers/remote.provider';
import { resolveTrigger } from './resolve';
import { TriggersService } from './triggers.service';
import type { TriggerOrg } from './ingest-token.guard';

const PAYLOAD = {
  landfallSource: 'remote',
  connectionId: 'acme-metrics',
  title: 'checkout p99 > 2s',
  severity: 'sev2',
  occurredAt: '2026-09-06T18:00:00Z',
  entityHints: ['service:checkout'],
  dedupKey: 'checkout-p99-2026-09-06',
  summary: 'p99 crossed 2s for 5 minutes',
  url: 'https://acme.example.com/alerts/42',
  kind: 'trigger',
};

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...PAYLOAD, ...overrides };
}

describe('isRemoteSourceTrigger', () => {
  it('needs the discriminator, a connection id and a title', () => {
    expect(isRemoteSourceTrigger(body())).toBe(true);
    expect(isRemoteSourceTrigger(body({ landfallSource: 'datadog' }))).toBe(false);
    expect(isRemoteSourceTrigger(body({ connectionId: undefined }))).toBe(false);
    expect(isRemoteSourceTrigger(body({ title: '' }))).toBe(false);
    expect(isRemoteSourceTrigger({})).toBe(false);
  });
});

describe('normalizeAutomated ordering contract', () => {
  it('routes a remote payload to the remote branch', () => {
    expect(normalizeAutomated(body()).source).toBe('remote');
  });

  it('is checked last: a body matching an earlier shape keeps its earlier attribution', () => {
    // The discriminator alone does not steal a Datadog body: earlier branches win, exactly as
    // they did before this branch existed.
    expect(normalizeAutomated({ ...body(), alert_type: 'error', tags: ['service:x'] }).source).toBe('datadog');
    expect(normalizeAutomated({ ...body(), AlarmName: 'a', NewStateValue: 'ALARM' }).source).toBe('cloudwatch');
  });

  it('still refuses a body no branch recognizes', () => {
    // pluggable-core US4 (research.md R17), rebased onto the above: `normalizeAutomated`'s
    // refusal is now the registry's own generic message (every ingest-token provider tried,
    // none matched), not a per-source one — the remote branch is still tried last (the two
    // tests above), just not named in the shared refusal text.
    expect(() => normalizeAutomated({ hello: 'world' })).toThrow(UnprocessableEntityException);
    expect(() => normalizeAutomated({ hello: 'world' })).toThrow(/Unrecognized trigger payload/);
  });
});

describe('normalizeRemoteSource', () => {
  const normalized = normalizeRemoteSource(body());

  it('is stamped as the remote source with the connection as the ATTACH identity system', () => {
    expect(normalized.source).toBe('remote');
    expect(normalized.title).toBe('checkout p99 > 2s');
    expect(normalized.externalRef).toMatchObject({ system: 'remote:acme-metrics', id: 'checkout-p99-2026-09-06', url: PAYLOAD.url });
    expect(normalized.kind).toBe('trigger');
    expect(remoteConnectionIdOf(normalized)).toBe('acme-metrics');
  });

  it('a dedupKey makes the delivery id provider-sourced; without one it is derived from the content', () => {
    expect(normalized.deliveryIdSource).toBe('provider');
    expect(normalized.externalRef?.deliveryId).toMatch(/^[0-9a-f]{64}$/);
    const keyless = normalizeRemoteSource(body({ dedupKey: undefined }));
    expect(keyless.deliveryIdSource).toBe('derived');
    expect(keyless.externalRef?.id).toBe(keyless.externalRef?.deliveryId);
    // Same bytes, same delivery id; a changed summary, a different one; the attach key is stable.
    expect(normalizeRemoteSource(body()).externalRef?.deliveryId).toBe(normalized.externalRef?.deliveryId);
    const changed = normalizeRemoteSource(body({ summary: 'still bad' }));
    expect(changed.externalRef?.deliveryId).not.toBe(normalized.externalRef?.deliveryId);
    expect(changed.externalRef?.id).toBe(normalized.externalRef?.id);
  });

  it('carries the severity verbatim as the priority hint and the kind as state', () => {
    expect(normalized.severityHints).toEqual({ priority: 'sev2', state: 'trigger' });
    const recovery = normalizeRemoteSource(body({ kind: 'recovery' }));
    expect(recovery.kind).toBe('recovery');
    expect(recovery.severityHints.state).toBe('recovery');
  });

  it('reads occurredAt as the occurrence time and falls back to now', () => {
    expect(normalized.occurredAt).toBe('2026-09-06T18:00:00.000Z');
    const before = Date.now();
    const noStamp = normalizeRemoteSource(body({ occurredAt: undefined }));
    expect(Date.parse(noStamp.occurredAt)).toBeGreaterThanOrEqual(before - 1000);
  });

  it('keeps the whole body as provenance, the hints as given, and the summary capped', () => {
    expect(normalized.rawPayload).toEqual(PAYLOAD);
    expect(normalized.entityHints).toEqual(['service:checkout']);
    expect(normalized.rawSummary).toBe('p99 crossed 2s for 5 minutes');
    const long = normalizeRemoteSource(body({ summary: 'x'.repeat(900) }));
    expect(long.rawSummary.length).toBe(500);
    expect(normalizeRemoteSource(body({ summary: undefined })).rawSummary).toBe('checkout p99 > 2s');
    expect(normalizeRemoteSource(body({ entityHints: undefined })).entityHints).toEqual([]);
  });

  it('refuses a body outside the contract loudly (422), never with a quiet default', () => {
    expect(() => normalizeRemoteSource(body({ severity: 'P1' }))).toThrow(UnprocessableEntityException);
    expect(() => normalizeRemoteSource(body({ severity: 'P1' }))).toThrow(/severity/);
    expect(() => normalizeRemoteSource(body({ occurredAt: 'yesterday' }))).toThrow(/occurredAt/);
    expect(() => normalizeRemoteSource(body({ kind: 'no-data' }))).toThrow(/kind/);
    expect(() => normalizeRemoteSource(body({ url: 'not a url' }))).toThrow(/url/);
  });

  // Additive in v1: a service that sends no links gets exactly what it got before.
  it('carries no links when the service sends none', () => {
    expect(normalized.links).toBeUndefined();
    expect(normalizeRemoteSource(body({ links: [] })).links).toBeUndefined();
  });

  it('carries the service’s links: a missing kind is a plain link, a stated kind is kept', () => {
    const n = normalizeRemoteSource(
      body({
        links: [
          { label: 'Error patterns', url: 'https://obs.example.com/views/v_1' },
          { label: 'Runbook', url: 'https://wiki.example.com/runbooks/checkout', kind: 'runbook' },
        ],
      }),
    );
    expect(n.links).toEqual([
      { kind: 'link', label: 'Error patterns', url: 'https://obs.example.com/views/v_1' },
      { kind: 'runbook', label: 'Runbook', url: 'https://wiki.example.com/runbooks/checkout' },
    ]);
  });

  it('drops a link that is not http(s) and a repeated URL, and refuses a malformed one', () => {
    const n = normalizeRemoteSource(
      body({
        links: [
          { label: 'A', url: 'https://obs.example.com/a' },
          { label: 'A again', url: 'https://obs.example.com/a' },
          { label: 'Script', url: 'javascript:alert(1)' },
        ],
      }),
    );
    expect(n.links).toEqual([{ kind: 'link', label: 'A', url: 'https://obs.example.com/a' }]);
    expect(() => normalizeRemoteSource(body({ links: [{ url: 'https://x.example.com' }] }))).toThrow(/links\.0\.label/);
    expect(() => normalizeRemoteSource(body({ links: [{ label: 'x', url: 'https://x.example.com', kind: 'video' }] }))).toThrow(
      /links\.0\.kind/,
    );
    const eleven = Array.from({ length: 11 }, (_, i) => ({ label: `L${i}`, url: `https://x.example.com/${i}` }));
    expect(() => normalizeRemoteSource(body({ links: eleven }))).toThrow(/links/);
  });
});

describe('resolveTrigger for a remote source', () => {
  it('carries the stated severity through with the connection in the basis', () => {
    const r = resolveTrigger(normalizeRemoteSource(body()));
    expect(r.proposedSeverity).toBe('sev2');
    expect(r.severityBasis).toBe('remote connection=acme-metrics severity=sev2');
    expect(r.entity).toEqual({ kind: 'service', id: 'checkout' });
  });

  it('never falls through to another source basis', () => {
    const r = resolveTrigger({ ...normalizeRemoteSource(body()), severityHints: {} });
    expect(r.proposedSeverity).toBe('sev3');
    expect(r.severityBasis).toBe('remote default');
  });
});

describe('TriggersService.ingestAutomated connection check for a remote source', () => {
  const ORG: TriggerOrg = { id: '11111111-1111-7111-8111-111111111111', slug: 'acme' };

  function build(row: Record<string, unknown> | undefined, withStore = true) {
    const audit = { record: jest.fn(async () => undefined) };
    const store = { get: jest.fn(async () => row) };
    const service = new TriggersService(
      {} as never,
      {} as never,
      audit as never,
      { webBaseUrl: 'https://app.test', diagnosisAutostart: false } as never,
      {} as never,
      {} as never,
      withStore ? (store as never) : undefined,
    );
    const identity = jest
      .spyOn(service as unknown as { ingestIdentityBearing: (...a: unknown[]) => Promise<unknown> }, 'ingestIdentityBearing')
      .mockResolvedValue({ outcome: 'opened', incidentId: 'inc-1' });
    return { service, audit, store, identity };
  }

  const connected = { integrationId: 'remote-source', connectionId: 'acme-metrics', configured: true, lastHealthStatus: 'connected', nonSecrets: {}, secrets: {}, secretKeys: [], configuredAt: 'x' };

  it('admits a trigger for a configured, healthy connection and passes it on the token path', async () => {
    const t = build(connected);
    const r = await t.service.ingestAutomated(normalizeRemoteSource(body()), ORG);
    expect(r).toMatchObject({ outcome: 'opened' });
    expect(t.store.get).toHaveBeenCalledWith(ORG.id, 'remote-source', 'acme-metrics');
    expect(t.identity).toHaveBeenCalledWith(expect.objectContaining({ source: 'remote' }), ORG, 'token');
    expect(t.audit.record).not.toHaveBeenCalled();
  });

  it('refuses an unknown connection with 422 and a trigger.rejected audit row', async () => {
    const t = build(undefined);
    await expect(t.service.ingestAutomated(normalizeRemoteSource(body()), ORG)).rejects.toThrow(UnprocessableEntityException);
    expect(t.identity).not.toHaveBeenCalled();
    expect(t.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: ORG.id, action: 'trigger.rejected', outcome: 'denied', metadata: expect.objectContaining({ source: 'remote', connectionId: 'acme-metrics' }) }),
    );
  });

  it('refuses a connection that is not healthy', async () => {
    const failed = build({ ...connected, lastHealthStatus: 'failed' });
    await expect(failed.service.ingestAutomated(normalizeRemoteSource(body()), ORG)).rejects.toThrow(/not healthy/);
    const unchecked = build({ ...connected, lastHealthStatus: undefined });
    await expect(unchecked.service.ingestAutomated(normalizeRemoteSource(body()), ORG)).rejects.toThrow(/never checked/);
  });

  it('fails closed when no connection store is wired', async () => {
    const t = build(connected, false);
    await expect(t.service.ingestAutomated(normalizeRemoteSource(body()), ORG)).rejects.toThrow(/lookup unavailable/);
    expect(t.audit.record).toHaveBeenCalledTimes(1);
  });

  it('leaves every other source untouched by the check', async () => {
    const t = build(undefined);
    const datadog = normalizeAutomated({ title: 't', alert_type: 'error', tags: ['service:x'] });
    await t.service.ingestAutomated(datadog, ORG);
    expect(t.store.get).not.toHaveBeenCalled();
    expect(t.identity).toHaveBeenCalledWith(datadog, ORG, 'token');
  });
});
