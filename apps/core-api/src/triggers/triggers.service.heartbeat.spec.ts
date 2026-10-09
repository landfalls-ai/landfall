// triggers.service.heartbeat.spec.ts — specs/067-heartbeat-sweep (epic #199, story #226).
// `ingestHeartbeatSilence` is a one-line wrapper over `ingestIdentityBearing`, byte-for-byte the
// same shape as `ingestVendorStatus` — this spec mirrors
// `triggers.service.vendor-status.spec.ts`'s decision-stubbed pattern exactly.
import { TriggersService } from './triggers.service';
import type { NormalizedTrigger } from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';

const ORG: TriggerOrg = { id: '22222222-2222-7222-8222-222222222222', slug: 'acme' } as TriggerOrg;

function normalized(overrides: Partial<NormalizedTrigger> = {}): NormalizedTrigger {
  return {
    source: 'heartbeat',
    title: 'Heartbeat silent: nightly-backup',
    occurredAt: '2026-09-11T09:00:00.000Z',
    entityHints: ['hb-1'],
    severityHints: {},
    rawSummary: 'nightly-backup has not been pinged in 2h, past its configured 3600s interval + 300s grace',
    rawPayload: {},
    externalRef: {
      system: 'heartbeat',
      id: 'hb-1',
      deliveryId: 'hb-1:silent-since:2026-09-11T06:00:00.000Z',
    },
    deliveryIdSource: 'provider',
    kind: 'trigger',
    ...overrides,
  };
}

function build(decision: { existingIncidentId: string | null; replay: boolean }) {
  const appended: Array<{ type: string; payload: Record<string, unknown>; actor: string }> = [];
  const incidents = {
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, dto: { type: string; payload: Record<string, unknown> }, actor: string) => {
      appended.push({ type: dto.type, payload: dto.payload, actor });
      return dto;
    }),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const config = { webBaseUrl: 'https://app.test', diagnosisAutostart: false };
  const service = new TriggersService(incidents as never, {} as never, audit as never, config as never, {} as never, {} as never);
  jest.spyOn(service as unknown as { decideForExternalRef: () => Promise<unknown> }, 'decideForExternalRef').mockResolvedValue(decision);
  jest.spyOn(service as unknown as { nextSeq: () => Promise<number> }, 'nextSeq').mockResolvedValue(3);
  const ingest = jest.spyOn(service as unknown as { ingest: (...a: unknown[]) => Promise<unknown> }, 'ingest').mockResolvedValue({
    outcome: 'opened',
    incidentId: 'inc-new',
    tenantId: ORG.id,
    entity: { kind: 'heartbeat', id: 'hb-1' },
    proposedSeverity: 'sev3',
    workspaceUrl: 'https://app.test/o/acme/incidents/inc-new',
  });
  return { service, appended, audit, ingest };
}

describe('TriggersService.ingestHeartbeatSilence', () => {
  it('a fresh silence with no existing room opens, passing the heartbeat identity through', async () => {
    const t = build({ existingIncidentId: null, replay: false });
    const r = await t.service.ingestHeartbeatSilence(normalized(), ORG, false);
    expect(r.outcome).toBe('opened');
    expect(t.ingest).toHaveBeenCalledWith(
      expect.anything(),
      ORG,
      'heartbeat',
      'internal',
      true,
      { system: 'heartbeat', id: 'hb-1', deliveryId: 'hb-1:silent-since:2026-09-11T06:00:00.000Z' },
    );
  });

  it('a still-silent sweep pass over the SAME episode ATTACHES — never opens a second incident', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    const r = await t.service.ingestHeartbeatSilence(normalized(), ORG, false);
    expect(r).toMatchObject({ outcome: 'attached', incidentId: 'inc-1' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toEqual([
      { type: 'trigger.repeated', actor: 'heartbeat', payload: expect.objectContaining({ kind: 'repeat', source: 'heartbeat' }) },
    ]);
  });

  it('a replayed delivery (same stable anchor) is a true no-op — attaches without a new appended event (research.md R2)', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: true });
    const r = await t.service.ingestHeartbeatSilence(normalized(), ORG, false);
    expect(r).toMatchObject({ outcome: 'attached', incidentId: 'inc-1' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toHaveLength(0);
  });

  it('a recovery ping on an open episode appends exactly one trigger.recovered, status untouched (FR-005)', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    const r = await t.service.ingestHeartbeatSilence(normalized({ kind: 'recovery' }), ORG, false);
    expect(r).toMatchObject({ outcome: 'recorded', incidentId: 'inc-1' });
    expect(t.appended.map((e) => e.type)).toEqual(['trigger.recovered']);
    expect(t.appended[0].payload).toMatchObject({ source: 'heartbeat' });
    expect(t.appended.some((e) => e.type === 'status.changed')).toBe(false);
  });

  it('a recovery ping with no open episode is ignored and writes nothing (FR-006)', async () => {
    const t = build({ existingIncidentId: null, replay: false });
    const r = await t.service.ingestHeartbeatSilence(normalized({ kind: 'recovery' }), ORG, false);
    expect(r).toMatchObject({ outcome: 'ignored', reason: 'no-open-incident', incidentId: '', workspaceUrl: '' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toHaveLength(0);
  });

  it('a replayed recovery delivery is ignored without appending', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: true });
    const r = await t.service.ingestHeartbeatSilence(normalized({ kind: 'recovery' }), ORG, false);
    expect(r).toMatchObject({ outcome: 'ignored', reason: 'replay' });
    expect(t.appended).toHaveLength(0);
  });
});
