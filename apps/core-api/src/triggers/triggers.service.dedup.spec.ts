// triggers.service.dedup.spec.ts — 20260904-090804 (alert dedup and recovery):
// the open / attach / record / ignore decision table, with the decision
// transaction stubbed (it is exercised for real by
// test/integration/trigger-dedup.integration-spec.ts).
import { TriggersService } from './triggers.service';
import type { NormalizedTrigger } from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';

const ORG: TriggerOrg = { id: '11111111-1111-7111-8111-111111111111', slug: 'acme' } as TriggerOrg;

function normalized(overrides: Partial<NormalizedTrigger> = {}): NormalizedTrigger {
  return {
    source: 'datadog',
    title: '[core-api] Log volume above expected on dev',
    occurredAt: '2026-09-04T09:41:00.000Z',
    entityHints: ['service:core-api'],
    severityHints: { priority: 'P3', state: 'error' },
    rawSummary: 'core-api is logging above its expected volume on dev.',
    rawPayload: {},
    externalRef: { system: 'datadog', id: 'datadog:alert:987', deliveryId: 'evt-1' },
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
  jest.spyOn(service as unknown as { nextSeq: () => Promise<number> }, 'nextSeq').mockResolvedValue(7);
  const ingest = jest.spyOn(service as unknown as { ingest: (...a: unknown[]) => Promise<unknown> }, 'ingest').mockResolvedValue({
    outcome: 'opened', incidentId: 'inc-new', tenantId: ORG.id, entity: { kind: 'service', id: 'core-api' }, proposedSeverity: 'sev3', workspaceUrl: 'https://app.test/o/acme/incidents/inc-new',
  });
  return { service, appended, audit, ingest };
}

describe('TriggersService.ingestAutomated — open / attach / record / ignore', () => {
  it('a source without an identity opens exactly as before', async () => {
    const t = build({ existingIncidentId: null, replay: false });
    const r = await t.service.ingestAutomated(normalized({ externalRef: undefined, deliveryIdSource: undefined, kind: undefined, source: 'coralogix' }), ORG);
    expect(r.outcome).toBe('opened');
    expect(t.ingest).toHaveBeenCalledWith(expect.anything(), ORG, 'coralogix', 'token');
    expect(t.appended).toHaveLength(0);
  });

  it('a trigger with no open room opens, passing the identity to the trigger entry', async () => {
    const t = build({ existingIncidentId: null, replay: false });
    const r = await t.service.ingestAutomated(normalized(), ORG);
    expect(r.outcome).toBe('opened');
    expect(t.ingest).toHaveBeenCalledWith(expect.anything(), ORG, 'datadog', 'token', true, { system: 'datadog', id: 'datadog:alert:987', deliveryId: 'evt-1' });
  });

  it('a trigger with an open room attaches: one trigger.repeated, no open, no status change', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    const r = await t.service.ingestAutomated(normalized(), ORG);
    expect(r).toMatchObject({ outcome: 'attached', incidentId: 'inc-1', workspaceUrl: 'https://app.test/o/acme/incidents/inc-1' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toEqual([
      { type: 'trigger.repeated', actor: 'datadog', payload: expect.objectContaining({ kind: 'repeat', source: 'datadog', message: 'core-api is logging above its expected volume on dev.', state: 'error' }) },
    ]);
    expect(t.appended.some((e) => e.type === 'status.changed')).toBe(false);
    expect(t.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'trigger.followed-up', targetId: 'inc-1' }));
  });

  it('a recovery with an open room is recorded: one trigger.recovered, status untouched', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    const r = await t.service.ingestAutomated(normalized({ kind: 'recovery', severityHints: { state: 'success' } }), ORG);
    expect(r).toMatchObject({ outcome: 'recorded', incidentId: 'inc-1' });
    expect(t.appended.map((e) => e.type)).toEqual(['trigger.recovered']);
    expect(t.appended[0].payload).toMatchObject({ source: 'datadog', state: 'success' });
  });

  it('a recovery with no open room is ignored and writes nothing', async () => {
    const t = build({ existingIncidentId: null, replay: false });
    const r = await t.service.ingestAutomated(normalized({ kind: 'recovery' }), ORG);
    expect(r).toMatchObject({ outcome: 'ignored', reason: 'no-open-incident', incidentId: '', workspaceUrl: '' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toHaveLength(0);
  });

  it('no-data with an open room is recorded as a no-data repeat; without one it is ignored', async () => {
    const withRoom = build({ existingIncidentId: 'inc-1', replay: false });
    expect((await withRoom.service.ingestAutomated(normalized({ kind: 'no-data' }), ORG)).outcome).toBe('recorded');
    expect(withRoom.appended[0]).toMatchObject({ type: 'trigger.repeated', payload: expect.objectContaining({ kind: 'no-data' }) });
    const noRoom = build({ existingIncidentId: null, replay: false });
    expect(await noRoom.service.ingestAutomated(normalized({ kind: 'no-data' }), ORG)).toMatchObject({ outcome: 'ignored', reason: 'no-open-incident' });
  });

  it('a replayed provider delivery attaches (trigger) or is ignored (recovery) without appending', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: true });
    expect(await t.service.ingestAutomated(normalized(), ORG)).toMatchObject({ outcome: 'attached', incidentId: 'inc-1' });
    expect(await t.service.ingestAutomated(normalized({ kind: 'recovery' }), ORG)).toMatchObject({ outcome: 'ignored', reason: 'replay' });
    expect(t.appended).toHaveLength(0);
  });

  it('asks the decision to skip the replay check for a derived delivery id', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    await t.service.ingestAutomated(normalized({ deliveryIdSource: 'derived' }), ORG);
    const decide = (t.service as unknown as { decideForExternalRef: jest.Mock }).decideForExternalRef;
    expect(decide).toHaveBeenCalledWith(ORG.id, expect.anything(), false);
  });

  it('retries a stale-seq conflict when appending a follow-up, then gives up', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    const incidents = (t.service as unknown as { incidents: { appendSystemEvent: jest.Mock } }).incidents;
    incidents.appendSystemEvent
      .mockRejectedValueOnce(new Error('expectedSeq stale, retry'))
      .mockRejectedValueOnce(new Error('expectedSeq stale, retry'));
    expect((await t.service.ingestAutomated(normalized(), ORG)).outcome).toBe('attached');
    expect(incidents.appendSystemEvent).toHaveBeenCalledTimes(3);
    incidents.appendSystemEvent.mockRejectedValue(new Error('expectedSeq stale, retry'));
    await expect(t.service.ingestAutomated(normalized(), ORG)).rejects.toThrow(/stale/);
  });
});
