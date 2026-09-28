// applied-externally.spec.ts — suggest-only remediation, 2026-09-28: every
// suggestion (Beacon's and any agent's) can be recorded as applied outside
// Landfall, and the record must name a real suggestion.
import { BadRequestException } from '@nestjs/common';
import { resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import type { AppendEvent, TimelineEvent } from '@landfall/contracts';
import { appliedSourceSeq, checkAppliedExternallySource } from './applied-externally';
import { IncidentsService } from './incidents.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(),
  resolveTenantIdBySlug: jest.fn(),
}));

const record = (payload: Record<string, unknown>): AppendEvent => ({
  type: 'remediation.applied-externally',
  expectedSeq: 9,
  payload,
});
const beacon: TimelineEvent = {
  seq: 4,
  type: 'remediation.proposed',
  payload: { remediationId: 'rem-fast', version: 'v1', track: 'fast-stabilization', kind: 'action', description: 'Roll the origin back' },
};
const agent: TimelineEvent = {
  seq: 6,
  type: 'edge.action.proposed',
  payload: { description: 'Drain the connection pool', humanActorId: 'u-ravi', displayName: 'Ravi IC' },
};

describe('checkAppliedExternallySource', () => {
  it("accepts a record of an agent's suggestion, keyed by its seq alone", () => {
    const dto = record({ sourceSeq: 6, action: 'drained it with kubectl' });
    expect(checkAppliedExternallySource(dto, agent)).toEqual(dto);
  });

  it("fills in Beacon's remediationId when the client left it out", () => {
    const out = checkAppliedExternallySource(record({ sourceSeq: 4, action: 'rolled back' }), beacon);
    expect(out.payload).toEqual({ sourceSeq: 4, action: 'rolled back', remediationId: 'rem-fast' });
  });

  it('keeps a matching remediationId and refuses a mismatched one', () => {
    const dto = record({ sourceSeq: 4, remediationId: 'rem-fast', action: 'rolled back' });
    expect(checkAppliedExternallySource(dto, beacon)).toEqual(dto);
    expect(() => checkAppliedExternallySource(record({ sourceSeq: 4, remediationId: 'rem-other' }), beacon)).toThrow(BadRequestException);
    expect(() => checkAppliedExternallySource(record({ sourceSeq: 6, remediationId: 'rem-fast' }), agent)).toThrow(BadRequestException);
  });

  it('refuses a record that names no suggestion', () => {
    expect(() => checkAppliedExternallySource(record({ sourceSeq: 2 }), undefined)).toThrow(/does not name a suggestion/);
    expect(() =>
      checkAppliedExternallySource(record({ sourceSeq: 2 }), { seq: 2, type: 'agent.finding', payload: { text: 'x' } }),
    ).toThrow(/does not name a suggestion/);
  });

  it('refuses a record of a Beacon lane with nothing in it', () => {
    const none: TimelineEvent = { seq: 5, type: 'remediation.proposed', payload: { remediationId: 'rem-mit', kind: 'none', insufficientEvidence: true } };
    expect(() => checkAppliedExternallySource(record({ sourceSeq: 5 }), none)).toThrow(/nothing to apply/);
  });
});

describe('appliedSourceSeq', () => {
  it('reads a whole, non-negative seq and nothing else', () => {
    expect(appliedSourceSeq({ sourceSeq: 0 })).toBe(0);
    expect(appliedSourceSeq({ sourceSeq: 7 })).toBe(7);
    expect(appliedSourceSeq({ sourceSeq: -1 })).toBeUndefined();
    expect(appliedSourceSeq({ sourceSeq: '7' })).toBeUndefined();
    expect(appliedSourceSeq(undefined)).toBeUndefined();
  });
});

describe('IncidentsService.appendEvent — remediation.applied-externally', () => {
  const TENANT = '11111111-1111-4111-8111-111111111111';
  const INCIDENT = '33333333-3333-4333-8333-333333333333';

  function build(source: TimelineEvent | undefined) {
    jest.mocked(resolveTenantIdBySlug).mockResolvedValue(TENANT);
    jest.mocked(withTenant).mockReset();
    const prisma = { user: { findUnique: jest.fn(async () => ({ displayName: 'Dana Ops', email: 'dana@acme.test' })) } };
    const analytics = { capture: jest.fn() };
    const service = new IncidentsService(
      prisma as never,
      {} as never,
      { writeTuples: jest.fn() } as never,
      { publishIncidentEvent: jest.fn() } as never,
      {} as never,
      {} as never,
      analytics as never,
    );
    jest.spyOn(service, 'resolveTenantId').mockResolvedValue(TENANT);
    const read = jest.spyOn(service, 'getTimelineByTenant').mockResolvedValue(source ? [source as never] : []);
    const append = jest
      .spyOn(service as unknown as { appendInternal: (...a: unknown[]) => Promise<unknown> }, 'appendInternal')
      .mockImplementation(async (_s, _i, dto) => ({ seq: 9, ...(dto as object) }));
    return { service, read, append, analytics };
  }

  afterEach(() => jest.restoreAllMocks());

  it('reads only the one suggestion event, then appends with the server-stamped name', async () => {
    const { service, read, append, analytics } = build(agent);
    await service.appendEvent('acme', INCIDENT, record({ sourceSeq: 6, action: 'drained it' }), 'u-dana');
    expect(read).toHaveBeenCalledWith(TENANT, INCIDENT, 6, ['remediation.proposed', 'edge.action.proposed'], 5);
    expect(append).toHaveBeenCalledWith(
      'acme',
      INCIDENT,
      expect.objectContaining({ payload: { sourceSeq: 6, action: 'drained it', displayName: 'Dana Ops' } }),
      'human',
      'u-dana',
    );
    expect(analytics.capture).toHaveBeenCalledWith('u-dana', 'remediation.applied_externally', expect.anything());
  });

  it("stamps Beacon's remediationId onto the appended record", async () => {
    const { service, append } = build(beacon);
    await service.appendEvent('acme', INCIDENT, record({ sourceSeq: 4, action: 'rolled back' }), 'u-dana');
    expect(append).toHaveBeenCalledWith(
      'acme',
      INCIDENT,
      expect.objectContaining({ payload: expect.objectContaining({ sourceSeq: 4, remediationId: 'rem-fast' }) }),
      'human',
      'u-dana',
    );
  });

  it('refuses a record naming no suggestion, and appends nothing', async () => {
    const { service, append, analytics } = build(undefined);
    await expect(service.appendEvent('acme', INCIDENT, record({ sourceSeq: 2, action: 'x' }), 'u-dana')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(append).not.toHaveBeenCalled();
    expect(analytics.capture).not.toHaveBeenCalled();
  });

  it('never reads the timeline for any other event type', async () => {
    const { service, read, append } = build(undefined);
    await service.appendEvent('acme', INCIDENT, { type: 'widget.pinned', expectedSeq: 3, payload: { sourceSeq: 2 } }, 'u-dana');
    expect(read).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledTimes(1);
  });
});
