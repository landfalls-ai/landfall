// escalation-sweep.native.spec.ts — the escalation sweep for an org on native
// on-call (specs/20261017-130858-native-oncall, FR-010, FR-013a, review #1, #2,
// #3, #12), with mocked OnCallService/IncidentsService like
// escalation-sweep.service.spec.ts. The policy here is the spec's US3 one:
// step 1 a schedule (wait 5), step 2 a person (wait 10), repeat 1.
import {
  ONCALL_EVENT_TYPES,
  buildEscalationChain,
  chainIdentity,
  escalationPagedEvent,
  escalationSkippedEvent,
  type EscalationConfig,
  type EscalationLevel,
  type OnCallEvent,
  type OnCallResponder,
  type StandingApprovalStatus,
} from '@landfall/oncall';
import type { IncidentsService } from '../incidents/incidents.service';
import type { EscalationConfigService } from './escalation-config.service';
import type { EscalationApprovalService } from './escalation-approval.service';
import { EscalationSweepService } from './escalation-sweep.service';
import type { OnCallService } from './oncall.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const TENANT = '11111111-1111-4111-8111-111111111111';
const SEQ = 5;
const NOW = Date.parse('2026-09-07T12:00:00.000Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function responder(id: string): OnCallResponder {
  return { responderId: id, displayName: id, slackReachable: 'unmatched', role: 'other', escalationPolicyRef: 'POL', provenance: { lookupSeq: -1, query: 'q' } };
}

function levels(opts: { skipStep2?: boolean } = {}): EscalationLevel[] {
  const step2: Omit<EscalationLevel, 'level'> = opts.skipStep2
    ? { responders: [], waitMinutes: 10, skipped: { reason: 'nobody-on-call', scheduleIds: ['S2'], scheduleNames: ['Platform secondary'] } }
    : { responders: [responder('bob')], waitMinutes: 10 };
  return [
    { level: 1, responders: [responder('alice')], waitMinutes: 5 },
    { level: 2, ...step2 },
    { level: 3, responders: [responder('alice')], waitMinutes: 5 },
    { level: 4, ...step2 },
  ];
}

const config = (): EscalationConfig => ({ timeoutMinutes: 30, fallbackResponders: [{ responderId: 'fallback', displayName: 'Fallback' }] });
const approved = (): StandingApprovalStatus => ({ valid: true, version: 'v1', approvedByUserId: 'admin', approvedByName: 'Admin', approvedAt: ago(100) });

function makeSweep(opts: { events?: OnCallEvent[]; sentAgo?: number; join?: string; skipStep2?: boolean }) {
  const chain = buildEscalationChain({ policyRef: 'POL', providerId: 'native', policyLevels: levels(opts), stableLevels: true, orgFallback: [] });
  let events = [...(opts.events ?? [])];
  const appendSystemEvent = jest.fn(async (_s: string, _i: string, ev: { type: string; payload: Record<string, unknown> }) => {
    events = [...events, { type: ev.type, payload: ev.payload }];
  });
  const incidents = { getTimeline: jest.fn(async () => events), appendSystemEvent } as unknown as IncidentsService;
  const sendEscalationPage = jest.fn().mockResolvedValue({ status: 'sent', messageId: 'm' });
  const oncall = {
    isOpen: jest.fn().mockResolvedValue(true),
    assembleJoinState: jest.fn().mockResolvedValue({
      resolution: { outcome: 'resolved', responders: [{ ...responder('alice'), role: 'primary' }], lookupSeq: SEQ, serviceRef: 'POL', query: '', at: ago(60) },
      joinStates: [{ responderId: 'alice', displayName: 'alice', role: 'primary', join: opts.join ?? 'not-joined', initials: 'A' }],
      sentAtByResponder: new Map([['alice', ago(opts.sentAgo ?? 6)]]),
    }),
    timeline: jest.fn(async () => events),
    resolveCategoryEscalationPolicy: jest.fn().mockResolvedValue(undefined),
    withReachability: jest.fn(async (_s: string, rs: OnCallResponder[]) => rs),
    sendEscalationPage,
  } as unknown as OnCallService;
  const sweep = new EscalationSweepService({} as never, {} as never, incidents, oncall, {} as EscalationConfigService, {} as EscalationApprovalService);
  const run = (approval: StandingApprovalStatus = approved()) =>
    (sweep as unknown as { sweepNativeIncident: (...a: unknown[]) => Promise<void> }).sweepNativeIncident(
      SLUG,
      INCIDENT,
      null,
      false,
      config(),
      approval,
      { nowMs: NOW, chain },
    );
  return { run, sendEscalationPage, appendSystemEvent, chainId: chainIdentity(chain), events: () => events };
}

const paged = (level: number, minAgo: number) => escalationPagedEvent(SEQ, level, ['x'], 'provider-policy', 'POL', ago(minAgo), 'native') as unknown as OnCallEvent;
const pagesSent = (m: jest.Mock) => m.mock.calls.map((c) => [c[2].level, c[2].responder.responderId]);

describe('native escalation sweep', () => {
  it('step 1 is the round itself: nothing before step 1’s 5-minute wait, then step 2, never level 1 again (review #2)', async () => {
    const early = makeSweep({ sentAgo: 4 });
    await early.run();
    expect(early.sendEscalationPage).not.toHaveBeenCalled();

    const due = makeSweep({ sentAgo: 6 });
    await due.run();
    expect(pagesSent(due.sendEscalationPage)).toEqual([[2, 'bob']]);
    expect(due.sendEscalationPage.mock.calls[0][2]).toMatchObject({ chainSource: 'provider-policy', policyRef: 'POL', providerId: 'native' });
  });

  it('waits step 2’s own 10 minutes, not the org’s 30, before the repeat pass', async () => {
    const waiting = makeSweep({ events: [paged(2, 9)] });
    await waiting.run();
    expect(waiting.sendEscalationPage).not.toHaveBeenCalled();

    const due = makeSweep({ events: [paged(2, 11)] });
    await due.run();
    expect(pagesSent(due.sendEscalationPage)).toEqual([[3, 'alice']]);
  });

  it('records a skipped step and pages the next one in the same tick (review #3)', async () => {
    const s = makeSweep({ skipStep2: true });
    await s.run();
    const skipped = s.appendSystemEvent.mock.calls.map((c) => c[2]).filter((e) => e.type === ONCALL_EVENT_TYPES.escalationSkipped);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].payload).toMatchObject({ resolutionSeq: SEQ, level: 2, chainId: s.chainId, reason: 'nobody-on-call', scheduleIds: ['S2'], scheduleNames: ['Platform secondary'] });
    expect(pagesSent(s.sendEscalationPage)).toEqual([[3, 'alice']]);
  });

  it('does not record the same skip twice', async () => {
    const already = escalationSkippedEvent(SEQ, 2, 'provider-policy', 'POL', 'provider-policy|native|POL', ['S2'], ago(1), 'native') as unknown as OnCallEvent;
    const s = makeSweep({ skipStep2: true, events: [already] });
    await s.run();
    expect(s.appendSystemEvent).not.toHaveBeenCalled();
    expect(pagesSent(s.sendEscalationPage)).toEqual([[3, 'alice']]);
  });

  it('runs the repeat pass and then reports the chain exhausted, once', async () => {
    const s = makeSweep({ events: [paged(2, 40), paged(3, 30), paged(4, 11)] });
    await s.run();
    expect(s.sendEscalationPage).not.toHaveBeenCalled();
    const exhausted = s.appendSystemEvent.mock.calls.map((c) => c[2]).filter((e) => e.type === ONCALL_EVENT_TYPES.escalationExhausted);
    expect(exhausted).toHaveLength(1);
    expect(exhausted[0].payload).toMatchObject({ levelsTried: [1, 2, 3, 4], policyRef: 'POL', providerId: 'native' });
    await s.run();
    expect(s.appendSystemEvent).toHaveBeenCalledTimes(1);
  });

  it('an acknowledgement stops it', async () => {
    const s = makeSweep({ sentAgo: 60, join: 'acknowledged' });
    await s.run();
    expect(s.sendEscalationPage).not.toHaveBeenCalled();
    expect(s.appendSystemEvent).not.toHaveBeenCalled();
  });

  it('without a valid standing approval it records a refusal instead of paging', async () => {
    const s = makeSweep({ sentAgo: 6 });
    await s.run({ valid: false, reason: 'approval-version-mismatch' });
    expect(s.sendEscalationPage).not.toHaveBeenCalled();
    expect(s.appendSystemEvent.mock.calls.map((c) => [c[2].type, c[2].payload.reason])).toEqual([
      [ONCALL_EVENT_TYPES.escalationRefused, 'approval-version-mismatch'],
    ]);
  });
});

describe('sweepTenant chooses the native path only for an org on native on-call', () => {
  function tenantSweep(oncallSource: string | null) {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      organization: { findUnique: jest.fn().mockResolvedValue({ slug: SLUG, oncallSource, oncallDefaultPolicyId: oncallSource ? 'POL' : null }) },
      incident: { findMany: jest.fn().mockResolvedValue([{ id: INCIDENT, category: null, categoryConfirmed: false }]) },
    };
    const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
    const sendEscalationPage = jest.fn().mockResolvedValue({ status: 'sent', messageId: 'm' });
    const oncall = {
      isOpen: jest.fn().mockResolvedValue(true),
      assembleJoinState: jest.fn().mockResolvedValue({
        resolution: { outcome: 'resolved', responders: [{ ...responder('alice'), role: 'primary' }], lookupSeq: SEQ, serviceRef: '', query: '', at: ago(60) },
        joinStates: [{ responderId: 'alice', displayName: 'alice', role: 'primary', join: 'not-joined', initials: 'A' }],
        sentAtByResponder: new Map([['alice', new Date(Date.now() - 60 * 60_000).toISOString()]]),
      }),
      timeline: jest.fn().mockResolvedValue([]),
      resolveCategoryEscalationPolicy: jest.fn(),
      resolveDefaultEscalationPolicy: jest.fn().mockResolvedValue({ policyRef: 'POL', providerId: 'native', levels: levels(), stableLevels: true }),
      withReachability: jest.fn(async (_s: string, rs: OnCallResponder[]) => rs),
      sendEscalationPage,
    } as unknown as OnCallService;
    const cfg = { getByTenantId: jest.fn().mockResolvedValue(config()) } as unknown as EscalationConfigService;
    const approvals = { getStatusByTenantId: jest.fn().mockResolvedValue(approved()) } as unknown as EscalationApprovalService;
    const incidents = { getTimeline: jest.fn().mockResolvedValue([]), appendSystemEvent: jest.fn() } as unknown as IncidentsService;
    const sweep = new EscalationSweepService({} as never, prisma as never, incidents, oncall, cfg, approvals);
    return { sweep, oncall, sendEscalationPage };
  }

  it('a PagerDuty or fallback org never reads native policy and escalates exactly as before (SC-004)', async () => {
    const { sweep, oncall, sendEscalationPage } = tenantSweep(null);
    await sweep.sweepTenant(TENANT);
    expect(oncall.resolveDefaultEscalationPolicy).not.toHaveBeenCalled();
    expect(oncall.withReachability).not.toHaveBeenCalled();
    expect(pagesSent(sendEscalationPage)).toEqual([[1, 'fallback']]);
    expect(sendEscalationPage.mock.calls[0][2]).toMatchObject({ chainSource: 'org-fallback' });
  });

  it('a native org builds its chain once per tick and pages step 2', async () => {
    const { sweep, oncall, sendEscalationPage } = tenantSweep('landfall');
    await sweep.sweepTenant(TENANT);
    expect(oncall.resolveDefaultEscalationPolicy).toHaveBeenCalledTimes(1);
    expect(pagesSent(sendEscalationPage)).toEqual([[2, 'bob']]);
  });
});
