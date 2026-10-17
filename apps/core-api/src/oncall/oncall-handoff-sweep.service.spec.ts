// oncall-handoff-sweep.service.spec.ts (story #213, epic #193 P0-3) — the
// handoff-record sweep, called directly with an injected `now` (no fake
// timers), same testable pattern `provisional-sweep.service.ts` established.
// The Testcontainers suite proves the real-Postgres discovery query; what
// belongs here is the boundary-passed/still-open/duplicate-tick/multi-boundary
// decisions.
import type { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import type { IntegrationsService } from '../integrations/integrations.service';
import type { OnCallService } from './oncall.service';
import type { CatchUpService } from './catch-up.service';
import { OnCallHandoffSweepService } from './oncall-handoff-sweep.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-08-19T16:05:00.000Z');

function shift(responderId: string, displayName: string, startsAt: string, endsAt: string) {
  return {
    responders: [{ responderId, displayName, slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} }],
    startsAt,
    endsAt,
  };
}

function resolvedResolution(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    resolution: {
      lookupSeq: 3,
      outcome: 'resolved',
      scheduleRef: 'SCHED1',
      current: shift('r1', 'Dana', '2026-08-19T08:00:00.000Z', '2026-08-19T16:00:00.000Z'), // already passed relative to NOW
      next: shift('r2', 'Ravi', '2026-08-19T16:00:00.000Z', '2026-08-20T00:00:00.000Z'),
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
    isOpen: jest.fn().mockResolvedValue(true),
    getScheduleResolution: jest.fn().mockResolvedValue(resolvedResolution()),
    // Live re-resolve (the fix for the multi-boundary finding): defaults to
    // reporting Ravi (r2) now current, mirroring what a live PagerDuty read
    // would show once the boundary in `resolvedResolution()`'s fixture has
    // passed.
    resolveSchedule: jest.fn().mockResolvedValue(resolvedResolution({ current: shift('r2', 'Ravi', '2026-08-19T16:00:00.000Z', '2026-08-20T00:00:00.000Z') }).resolution),
    appendHandoffIfAbsent,
    ...oncallOverrides,
  } as unknown as OnCallService;

  // `$transaction` runs the callback against a fake transaction client, so
  // `withTenant` (and the per-org discovery query) can run without a database.
  // Discovery goes through the SECURITY DEFINER enumerator (`$queryRaw`,
  // migration 0079) and then reads each tenant's slug under RLS.
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    timelineEvent: { findMany: jest.fn().mockResolvedValue([{ incidentId: INCIDENT }]) },
    organization: { findUnique: jest.fn().mockResolvedValue({ slug: SLUG }) },
  };
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ tenant_id: TENANT_ID }]),
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaService;

  // pluggable-core US4: the sweep reads the org default through the tenant's
  // on-call READ port. `defaultEscalationPolicyIds` is the seam a test overrides.
  const defaultEscalationPolicyIds = jest.fn().mockResolvedValue(['POLICY1']);
  const integrations = {
    onCallReadPort: jest.fn(async () => ({ providerId: 'pagerduty', defaultEscalationPolicyIds })),
    defaultEscalationPolicyIds,
  } as unknown as IntegrationsService;

  // specs/20261017-103618-handoff-brief: the catch-up service is the LAST
  // constructor parameter; the sweep hands it every open incident it enumerates.
  const catchUp = { deliverPendingHandoffBriefs: jest.fn().mockResolvedValue(undefined) } as unknown as CatchUpService;

  return {
    sweep: new OnCallHandoffSweepService({ runsBackgroundRole: () => true } as unknown as AppConfigService, prisma, integrations, oncall, catchUp),
    oncall,
    prisma,
    integrations,
    appendHandoffIfAbsent,
    catchUp,
  };
}

function callSweepIncident(sweep: OnCallHandoffSweepService, slug: string, incident: string, now: Date): Promise<void> {
  return (sweep as unknown as { sweepIncident: (s: string, i: string, n: Date) => Promise<void> }).sweepIncident(slug, incident, now);
}

// withTenant / tx.timelineEvent.findMany is exercised by the Testcontainers
// integration suite (real RLS). Here we stub `withTenant` via a Prisma object
// that satisfies `PrismaService`'s shape closely enough for `sweepOrg`'s own
// discovery call — `@landfall/persistence`'s real `withTenant` still runs, so
// the interesting unit here is `sweepIncident`, exercised directly.
describe('OnCallHandoffSweepService.sweepIncident (via a direct call, story #213)', () => {
  it('records a handoff once the boundary has passed on an open incident, via a LIVE re-resolve for the incoming responder', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    await callSweepIncident(sweep, SLUG, INCIDENT, NOW);
    expect(oncall.resolveSchedule).toHaveBeenCalledWith(SLUG, INCIDENT);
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

  it('does nothing when the boundary has not passed yet, and never calls the live resolve', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.getScheduleResolution as jest.Mock).mockResolvedValue(
      resolvedResolution({ current: shift('r1', 'Dana', '2026-08-19T08:00:00.000Z', '2026-08-19T23:00:00.000Z') }),
    );
    await callSweepIncident(sweep, SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).not.toHaveBeenCalled();
    expect(oncall.resolveSchedule).not.toHaveBeenCalled();
  });

  it('does nothing when the incident is closed (FR-007)', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.isOpen as jest.Mock).mockResolvedValue(false);
    await callSweepIncident(sweep, SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).not.toHaveBeenCalled();
    expect(oncall.getScheduleResolution).not.toHaveBeenCalled();
  });

  it('does nothing when there is no resolved current pair', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.getScheduleResolution as jest.Mock).mockResolvedValue({ resolution: { outcome: 'no-coverage', current: null, next: null }, handoffWarning: null });
    await callSweepIncident(sweep, SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).not.toHaveBeenCalled();
  });

  it('does nothing when the live re-resolve reports no one currently on call (an honest gap, not a fabricated incoming responder)', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.resolveSchedule as jest.Mock).mockResolvedValue({ outcome: 'no-coverage', scheduleRef: 'SCHED1', current: null, next: null, query: 'q', at: NOW.toISOString(), lookupSeq: 4 });
    await callSweepIncident(sweep, SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).not.toHaveBeenCalled();
  });

  it('a repeated tick on the same boundary relies on appendHandoffIfAbsent for idempotency (already-recorded returns recorded:false, no throw)', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();
    (oncall.appendHandoffIfAbsent as jest.Mock).mockResolvedValue({ recorded: false });
    await callSweepIncident(sweep, SLUG, INCIDENT, NOW);
    expect(appendHandoffIfAbsent).toHaveBeenCalledTimes(1);
  });

  it('PR review finding: a SECOND boundary crossing later in a long-open incident IS recorded, not silently dropped (FR-006, spec.md Edge Case #5)', async () => {
    const { sweep, appendHandoffIfAbsent, oncall } = makeSweep();

    // --- Tick 1: Alice -> Bob, at T1. The "before" snapshot is the room's own
    // last recorded resolution; the "after" is what a live PagerDuty read
    // reports once the boundary has passed. ---
    const T1 = '2026-08-19T16:00:00.000Z';
    const T2 = '2026-08-20T00:00:00.000Z';
    (oncall.getScheduleResolution as jest.Mock).mockResolvedValueOnce(
      resolvedResolution({ lookupSeq: 10, current: shift('alice', 'Alice', '2026-08-19T08:00:00.000Z', T1), next: shift('bob', 'Bob', T1, T2) }),
    );
    (oncall.resolveSchedule as jest.Mock).mockResolvedValueOnce(
      resolvedResolution({ lookupSeq: 11, current: shift('bob', 'Bob', T1, T2), next: shift('carol', 'Carol', T2, '2026-08-20T08:00:00.000Z') }).resolution,
    );

    const tick1Now = new Date(T1);
    await callSweepIncident(sweep, SLUG, INCIDENT, tick1Now);

    expect(appendHandoffIfAbsent).toHaveBeenNthCalledWith(1, SLUG, INCIDENT, expect.objectContaining({
      outgoingResponderId: 'alice',
      incomingResponderId: 'bob',
      handoffAt: T1,
      idempotencyKey: `${INCIDENT}:SCHED1:${T1}`,
    }));

    // --- Tick 2, later: the incident is STILL open. The "before" snapshot this
    // time is what tick 1's live re-resolve just wrote (Bob current, ends T2) —
    // not the original Alice snapshot — which is exactly the fix: each tick
    // compares against the PREVIOUS tick's own live result, so a second,
    // independent boundary (Bob -> Carol) is noticed and recorded too. ---
    (oncall.getScheduleResolution as jest.Mock).mockResolvedValueOnce(
      resolvedResolution({ lookupSeq: 11, current: shift('bob', 'Bob', T1, T2), next: shift('carol', 'Carol', T2, '2026-08-20T08:00:00.000Z') }),
    );
    (oncall.resolveSchedule as jest.Mock).mockResolvedValueOnce(
      resolvedResolution({ lookupSeq: 12, current: shift('carol', 'Carol', T2, '2026-08-20T08:00:00.000Z'), next: null }).resolution,
    );

    const tick2Now = new Date(T2);
    await callSweepIncident(sweep, SLUG, INCIDENT, tick2Now);

    expect(appendHandoffIfAbsent).toHaveBeenCalledTimes(2);
    expect(appendHandoffIfAbsent).toHaveBeenNthCalledWith(2, SLUG, INCIDENT, expect.objectContaining({
      outgoingResponderId: 'bob',
      outgoingDisplayName: 'Bob',
      incomingResponderId: 'carol',
      incomingDisplayName: 'Carol',
      handoffAt: T2,
      idempotencyKey: `${INCIDENT}:SCHED1:${T2}`,
    }));
    // The two recorded handoffs carry DIFFERENT idempotency keys — this is what
    // proves the second boundary was genuinely noticed, not a duplicate of the
    // first swallowed by `appendHandoffIfAbsent`'s own dedup.
    const keys = (appendHandoffIfAbsent as jest.Mock).mock.calls.map((c) => c[2].idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });
});

describe('OnCallHandoffSweepService.sweep — org discovery skip (story #213)', () => {
  it('skips an org with no default escalation policy configured — never touches the timeline', async () => {
    const { sweep, integrations, oncall } = makeSweep();
    ((integrations as unknown as { defaultEscalationPolicyIds: jest.Mock }).defaultEscalationPolicyIds).mockResolvedValue(undefined);
    // `sweep()` itself will still run tenant discovery and the
    // per-org `withTenant` scan; what matters here is that the per-incident work
    // (which needs a real DB) is never reached for an org with no default.
    await sweep.sweep(NOW).catch(() => undefined);
    expect(oncall.isOpen).not.toHaveBeenCalled();
  });

  it('one organization discovery failure does not throw out of sweep()', async () => {
    const { sweep, prisma } = makeSweep();
    (prisma.$queryRaw as unknown as jest.Mock).mockRejectedValue(new Error('db down'));
    await expect(sweep.sweep(NOW)).resolves.toBeUndefined();
  });
});

describe('OnCallHandoffSweepService.sweep: the handoff brief (specs/20261017-103618-handoff-brief, R4)', () => {
  it('hands every enumerated open incident to deliverPendingHandoffBriefs after its own handoff check', async () => {
    const { sweep, catchUp, appendHandoffIfAbsent } = makeSweep();
    await sweep.sweep(NOW);
    expect(appendHandoffIfAbsent).toHaveBeenCalledTimes(1);
    expect(catchUp.deliverPendingHandoffBriefs).toHaveBeenCalledWith(SLUG, INCIDENT, NOW);
  });

  it('still delivers the backlog when the handoff check itself returns early or throws', async () => {
    const { sweep, catchUp, oncall } = makeSweep();
    (oncall.getScheduleResolution as jest.Mock).mockRejectedValue(new Error('pagerduty down'));
    await sweep.sweep(NOW);
    expect(catchUp.deliverPendingHandoffBriefs).toHaveBeenCalledWith(SLUG, INCIDENT, NOW);
  });

  it('a brief failure never breaks the sweep', async () => {
    const { sweep, catchUp } = makeSweep();
    (catchUp.deliverPendingHandoffBriefs as jest.Mock).mockRejectedValue(new Error('comms down'));
    await expect(sweep.sweep(NOW)).resolves.toBeUndefined();
  });
});
