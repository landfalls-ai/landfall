// triggers.service.vendor-status.spec.ts — specs/20260825-vendor-status-watch.
//
// M1/M2 REGRESSION COVERAGE (senior design review, explicitly demanded): the original draft
// called `ingest()` directly from `ingestVendorStatus`, which unconditionally opens a new
// incident with NO dedup lookup — every poll of a still-open advisory would have opened another
// incident forever, and a vendor's own "resolved" update would never have produced
// `trigger.recovered`. This spec mirrors `triggers.service.dedup.spec.ts`'s decision-stubbed
// pattern exactly (the decision transaction itself, `decideForExternalRef`, is exercised for real
// by the poll job's own integration spec) to pin the FIXED mechanism: `ingestVendorStatus` must
// route through the same `ingestIdentityBearing` core every other identity-bearing source uses.
import { TriggersService } from './triggers.service';
import type { NormalizedTrigger } from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';

const ORG: TriggerOrg = { id: '22222222-2222-7222-8222-222222222222', slug: 'acme' } as TriggerOrg;

function normalized(overrides: Partial<NormalizedTrigger> = {}): NormalizedTrigger {
  return {
    source: 'vendor-status',
    title: 'External dependency disruption: Cloudflare CDN (cloudflare)',
    occurredAt: '2026-09-10T09:00:00.000Z',
    entityHints: ['33333333-3333-7333-8333-333333333333'],
    severityHints: { priority: 'major' },
    rawSummary: 'Cloudflare is investigating elevated error rates in the CDN.',
    rawPayload: {},
    externalRef: {
      system: 'vendor-status',
      id: 'cloudflare:inc-123',
      deliveryId: 'cloudflare:inc-123:2026-09-10T09:00:00.000Z',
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
    outcome: 'opened', incidentId: 'inc-new', tenantId: ORG.id, entity: { kind: 'external_dependency', id: 'elem-1' }, proposedSeverity: 'sev2', workspaceUrl: 'https://app.test/o/acme/incidents/inc-new',
  });
  return { service, appended, audit, ingest };
}

describe('TriggersService.ingestVendorStatus — M2 dedup/recovery regression', () => {
  it('a fresh advisory with no existing room opens, passing the vendor-status identity through', async () => {
    const t = build({ existingIncidentId: null, replay: false });
    const r = await t.service.ingestVendorStatus(normalized(), ORG, false);
    expect(r.outcome).toBe('opened');
    expect(t.ingest).toHaveBeenCalledWith(
      expect.anything(),
      ORG,
      'vendor-status',
      'internal',
      true,
      { system: 'vendor-status', id: 'cloudflare:inc-123', deliveryId: 'cloudflare:inc-123:2026-09-10T09:00:00.000Z' },
    );
  });

  it('M1/M2 REGRESSION: a still-open advisory\'s re-poll ATTACHES — never opens a second incident', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    const r = await t.service.ingestVendorStatus(normalized(), ORG, false);
    expect(r).toMatchObject({ outcome: 'attached', incidentId: 'inc-1' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toEqual([
      { type: 'trigger.repeated', actor: 'vendor-status', payload: expect.objectContaining({ kind: 'repeat', source: 'vendor-status' }) },
    ]);
  });

  it('M1/M2 REGRESSION: an unchanged re-poll (replayed delivery id) is a true no-op — attaches without a new appended event', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: true });
    const r = await t.service.ingestVendorStatus(normalized(), ORG, false);
    expect(r).toMatchObject({ outcome: 'attached', incidentId: 'inc-1' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toHaveLength(0);
  });

  it('M2 REGRESSION: a vendor "resolved" update on an open room appends exactly one trigger.recovered, status untouched', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: false });
    const r = await t.service.ingestVendorStatus(normalized({ kind: 'recovery' }), ORG, false);
    expect(r).toMatchObject({ outcome: 'recorded', incidentId: 'inc-1' });
    expect(t.appended.map((e) => e.type)).toEqual(['trigger.recovered']);
    expect(t.appended[0].payload).toMatchObject({ source: 'vendor-status' });
    expect(t.appended.some((e) => e.type === 'status.changed')).toBe(false);
  });

  it('a resolved update with no open room is ignored and writes nothing (FR-015)', async () => {
    const t = build({ existingIncidentId: null, replay: false });
    const r = await t.service.ingestVendorStatus(normalized({ kind: 'recovery' }), ORG, false);
    expect(r).toMatchObject({ outcome: 'ignored', reason: 'no-open-incident', incidentId: '', workspaceUrl: '' });
    expect(t.ingest).not.toHaveBeenCalled();
    expect(t.appended).toHaveLength(0);
  });

  it('a replayed recovery delivery is ignored without appending (dedup applies to recoveries too)', async () => {
    const t = build({ existingIncidentId: 'inc-1', replay: true });
    const r = await t.service.ingestVendorStatus(normalized({ kind: 'recovery' }), ORG, false);
    expect(r).toMatchObject({ outcome: 'ignored', reason: 'replay' });
    expect(t.appended).toHaveLength(0);
  });
});
