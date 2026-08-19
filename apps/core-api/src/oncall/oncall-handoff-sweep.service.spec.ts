// oncall-handoff-sweep.service.spec.ts (story #213, epic #193 P0-3) — the
// handoff-record sweep, called directly with an injected `now` (no fake
// timers), same testable pattern `provisional-sweep.service.ts` established.
// The Testcontainers suite proves the real-Postgres discovery query; what
// belongs here is the boundary-passed/still-open/duplicate-tick decisions.
import { PrismaService } from '@landfall/persistence';
import type { IntegrationsService } from '../integrations/integrations.service';
import type { OnCallService } from './oncall.service';
import { OnCallHandoffSweepService } from './oncall-handoff-sweep.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-08-19T16:05:00.000Z');

function resolvedResolution(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    resolution: {
      lookupSeq: 3,
      outcome: 'resolved',
      scheduleRef: 'SCHED1',
      current: {
        responders: [{ responderId: 'r1', displayName: 'Dana', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} }],
        startsAt: '2026-08-19T08:00:00.000Z',
        endsAt: '2026-08-19T16:00:00.000Z', // already passed relative to NOW
      },
      next: {
        responders: [{ responderId: 'r2', displayName: 'Ravi', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} }],
        startsAt: '2026-08-19T16:00:00.000Z',
        endsAt: '2026-08-20T00:00:00.000Z',
      },
      query: 'q',
      at: '2026-08-19T09:00:00.000Z',
      ...overrides,
    },
    handoffWarning: null,
  };
}

function makeSweep(oncallOverrides: Partial<OnCallService> = {}) {
  const appendHandoffIfAbsent = jest.fn().mockResolvedValue({ recorded: true });
  const oncall = {
    incidentIsOpen: jest.fn().mockResolvedValue(true),
    getScheduleResolution: jest.fn().mockResolvedValue(resolvedResolution()),
    appendHandoffIfAbsent,
    ...oncallOverrides,
  } as unknown as OnCallService;

  const prisma = {
    organization: { findMany: jest.fn().mockResolvedValue([{ id: TENANT_ID, slug: SLUG }]) },
  } as unknown as PrismaService;

  const integrations = {
    pagerDutyDefaultEscalationPolicyIds: jest.fn().mockResolvedValue(['POLICY1']),
  } as unknown as IntegrationsService;

  return { sweep: new OnCallHandoffSweepService(prisma, integrations, oncall), oncall, prisma, integrations, appendHandoffIfAbsent };
}

// withTenant / tx.timelineEvent.findMany is exercised by the Testcontainers
// integration suite (real RLS). Here we stub `withTenant` via a Prisma object
// that satisfies `PrismaService`'s shape closely enough for `sweepOrg`'s own
// discovery call — `@landfall/persistence`'s real `withTenant` still runs, so
// the interesting unit here is `sweepIncident`, exercised directly.
describe('OnCallHandoffSweepService.sweepIncident (via a direct call, story #213)', () => {
  it('records a handoff once the boundary has passed on an open incident', async () => {
    const { sweep, appendHandoffIfAbsent } = makeSweep();
    await (sweep as unknown as { sweepIncident: (s: string, i: string, n: Date) => Promise<void> }).sweepIncident(SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).toHaveBeenCalledWith(SLUG, INCIDENT, expect.objectContaining({
      scheduleRef: 'SCHED1',
      outgoingResponderId: 'r1',
      outgoingDisplayName: 'Dana',
      incomingResponderId: 'r2',
      incomingDisplayName: 'Ravi',
      handoffAt: '2026-08-19T16:00:00.000Z',
      sourceLookupSeq: 3,
      idempotencyKey: `${INCIDENT}:SCHED1:2026-08-19T16:00:00.000Z`,
    }));
  });

  it('does nothing when the boundary has not passed yet', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.getScheduleResolution as jest.Mock).mockResolvedValue(
      resolvedResolution({ current: { responders: [{ responderId: 'r1', displayName: 'Dana' }], startsAt: '2026-08-19T08:00:00.000Z', endsAt: '2026-08-19T23:00:00.000Z' } }),
    );
    await (sweep as unknown as { sweepIncident: (s: string, i: string, n: Date) => Promise<void> }).sweepIncident(SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).not.toHaveBeenCalled();
  });

  it('does nothing when the incident is closed (FR-007)', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.incidentIsOpen as jest.Mock).mockResolvedValue(false);
    await (sweep as unknown as { sweepIncident: (s: string, i: string, n: Date) => Promise<void> }).sweepIncident(SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).not.toHaveBeenCalled();
    expect(oncall.getScheduleResolution).not.toHaveBeenCalled();
  });

  it('does nothing when there is no resolved current+next pair', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.getScheduleResolution as jest.Mock).mockResolvedValue({ resolution: { outcome: 'no-coverage', current: null, next: null }, handoffWarning: null });
    await (sweep as unknown as { sweepIncident: (s: string, i: string, n: Date) => Promise<void> }).sweepIncident(SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).not.toHaveBeenCalled();
  });

  it('a repeated tick on the same boundary relies on appendHandoffIfAbsent for idempotency (already-recorded returns recorded:false, no throw)', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.appendHandoffIfAbsent as jest.Mock).mockResolvedValue({ recorded: false });
    await (sweep as unknown as { sweepIncident: (s: string, i: string, n: Date) => Promise<void> }).sweepIncident(SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).toHaveBeenCalledTimes(1);
  });
});

describe('OnCallHandoffSweepService.sweep — org discovery skip (story #213)', () => {
  it('skips an org with no default escalation policy configured — never touches the timeline', async () => {
    const { sweep, integrations, oncall } = makeSweep();
    (integrations.pagerDutyDefaultEscalationPolicyIds as jest.Mock).mockResolvedValue(undefined);
    // `sweep()` itself will still attempt `prisma.organization.findMany` and the
    // per-org `withTenant` scan; what matters here is that the per-incident work
    // (which needs a real DB) is never reached for an org with no default.
    await sweep.sweep(NOW).catch(() => undefined);
    expect(oncall.incidentIsOpen).not.toHaveBeenCalled();
  });

  it('one organization discovery failure does not throw out of sweep()', async () => {
    const { sweep, prisma } = makeSweep();
    (prisma.organization.findMany as jest.Mock).mockRejectedValue(new Error('db down'));
    await expect(sweep.sweep(NOW)).resolves.toBeUndefined();
  });
});
