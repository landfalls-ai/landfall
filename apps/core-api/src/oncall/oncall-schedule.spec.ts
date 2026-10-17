// oncall-schedule.spec.ts (story #212/#213, epic #193 P0-3) — OnCallService's
// schedule-resolution + live-handoff-warning read path, in isolation. The
// Testcontainers suite proves this against a real Postgres; what belongs here is
// the org-default-vs-explicit-ids fallback, the honest no-coverage/lookup-failed
// branches, and the handoff-warning derivation — same spirit as oncall-ack.spec.ts.
//
// pluggable-core US4: the service reads through the tenant's `OnCallReadPort`
// (`IntegrationsService.onCallReadPort(slug)`) rather than provider-named
// methods, so the fakes here are PORTS, and "PagerDuty not configured" is the
// port's named throw rather than an `undefined` return.
import { ConflictException } from '@nestjs/common';
import { OnCallProviderNotConfiguredError, type OnCallReadPort } from '@landfall/integrations';
import type { CommsService } from '../comms/comms.service';
import type { EdgeShareService } from '../edge/edge-share.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { IntegrationsService } from '../integrations/integrations.service';
import type { AckTicketService } from './ack-ticket.service';
import { OnCallService } from './oncall.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  orgByTenantId: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';

interface FakeEvent { seq: number; type: string; payload: Record<string, unknown> }

function fakeIncidents(initial: FakeEvent[] = []) {
  const timeline = [...initial];
  return {
    service: {
      async getTimeline() {
        return timeline.map((e) => ({ ...e, occurredAt: undefined }));
      },
      async appendSystemEvent(_slug: string, _id: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) {
        const next = timeline.length ? Math.max(...timeline.map((e) => e.seq)) + 1 : 0;
        if (dto.expectedSeq !== next) throw new ConflictException('seq taken');
        timeline.push({ seq: next, type: dto.type, payload: dto.payload });
        return {} as never;
      },
      async getState() {
        return { state: { status: 'open' } };
      },
    } as unknown as IncidentsService,
    timeline,
  };
}

/** A tenant-bound read port with the given members; everything else rejects loudly. */
function portWith(members: Partial<OnCallReadPort>): OnCallReadPort {
  const reject = (name: string) => jest.fn().mockRejectedValue(new Error(`unexpected ${name}`));
  return {
    providerId: 'pagerduty',
    readOnCall: reject('readOnCall'),
    readSchedules: reject('readSchedules'),
    readEscalationPolicy: reject('readEscalationPolicy'),
    defaultEscalationPolicyIds: jest.fn().mockResolvedValue(undefined),
    // Epic #640, senior design review M2 (research.md R0): new port member;
    // default to "no mapping" so every pre-existing test in this file (none
    // of which name category routing) keeps compiling and passing unchanged.
    categoryEscalationPolicyId: jest.fn().mockResolvedValue(undefined),
    ...members,
  };
}

function makeService(
  fake: ReturnType<typeof fakeIncidents>,
  port: Partial<OnCallReadPort> | (() => Promise<OnCallReadPort>) = {},
  warningMinutes: number | null = null,
): OnCallService {
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT_ID);
  persistence.orgByTenantId.mockResolvedValue({ onCallHandoffWarningMinutes: warningMinutes });
  const onCallReadPort = typeof port === 'function' ? jest.fn(port) : jest.fn(async () => portWith(port));
  return new OnCallService(
    fake.service,
    // `mapResponders` (private, used by `resolveSchedule`) always calls
    // `isRealEgress` — default it to simulation (false) unless a test overrides it.
    { isRealEgress: jest.fn().mockResolvedValue(false), onCallReadPort } as unknown as IntegrationsService,
    undefined as unknown as CommsService,
    undefined as unknown as EdgeShareService,
    undefined as unknown as AckTicketService,
    {} as never,
    // Landfall Edge US8: the chat-bridge index. The schedule path never reaches
    // it, so an undefined here is honest — a stub would suggest otherwise.
    undefined as never,
    // Contact details: the schedule path never pages.
    undefined as never,
  );
}

const SCHEDULE_RESULT = [
  {
    scheduleId: 'SCHED1',
    outcome: 'resolved' as const,
    current: { responders: [{ id: 'r1', name: 'Dana', role: 'primary' as const, escalationPolicyRef: '' }], startsAt: '2026-08-19T08:00:00.000Z', endsAt: '2026-08-19T16:00:00.000Z' },
    next: { responders: [{ id: 'r2', name: 'Ravi', role: 'primary' as const, escalationPolicyRef: '' }], startsAt: '2026-08-19T16:00:00.000Z', endsAt: '2026-08-20T00:00:00.000Z' },
  },
];

describe('OnCallService.resolveSchedule', () => {
  it('uses the org default when no arg is supplied', async () => {
    const fake = fakeIncidents();
    const readEscalationPolicy = jest.fn().mockResolvedValue([{ policyId: 'POLICY1', levels: [{ level: 1, responders: [], scheduleIds: ['SCHED1'] }] }]);
    const readSchedules = jest.fn().mockResolvedValue(SCHEDULE_RESULT);
    const defaultEscalationPolicyIds = jest.fn().mockResolvedValue(['POLICY1']);
    const svc = makeService(fake, { readEscalationPolicy, readSchedules, defaultEscalationPolicyIds });

    const res = await svc.resolveSchedule(SLUG, INCIDENT);
    expect(defaultEscalationPolicyIds).toHaveBeenCalledTimes(1);
    expect(readEscalationPolicy).toHaveBeenCalledWith({ policyIds: ['POLICY1'] });
    expect(readSchedules).toHaveBeenCalledWith({ scheduleIds: ['SCHED1'] });
    expect(res.outcome).toBe('resolved');
    expect(res.current?.responders[0].displayName).toBe('Dana');
    expect(res.next?.responders[0].displayName).toBe('Ravi');
  });

  it('an explicit arg overrides the org default', async () => {
    const fake = fakeIncidents();
    const readEscalationPolicy = jest.fn().mockResolvedValue([{ policyId: 'POLICY2', levels: [{ level: 1, responders: [], scheduleIds: ['SCHED1'] }] }]);
    const readSchedules = jest.fn().mockResolvedValue(SCHEDULE_RESULT);
    const defaultEscalationPolicyIds = jest.fn();
    const svc = makeService(fake, { readEscalationPolicy, readSchedules, defaultEscalationPolicyIds });

    await svc.resolveSchedule(SLUG, INCIDENT, { escalationPolicyIds: ['POLICY2'] });
    expect(defaultEscalationPolicyIds).not.toHaveBeenCalled();
    expect(readEscalationPolicy).toHaveBeenCalledWith({ policyIds: ['POLICY2'] });
  });

  it('no org default and no arg → honest no-coverage, no provider read', async () => {
    const fake = fakeIncidents();
    const readEscalationPolicy = jest.fn();
    const defaultEscalationPolicyIds = jest.fn().mockResolvedValue(undefined);
    const svc = makeService(fake, { readEscalationPolicy, defaultEscalationPolicyIds });

    const res = await svc.resolveSchedule(SLUG, INCIDENT);
    expect(res.outcome).toBe('no-coverage');
    expect(res.current).toBeNull();
    expect(readEscalationPolicy).not.toHaveBeenCalled();
  });

  it('provider not configured (the port’s named throw) → honest lookup-failed naming the provider', async () => {
    const fake = fakeIncidents();
    const readEscalationPolicy = jest.fn().mockRejectedValue(new OnCallProviderNotConfiguredError('pagerduty', TENANT_ID));
    const defaultEscalationPolicyIds = jest.fn().mockResolvedValue(['POLICY1']);
    const svc = makeService(fake, { readEscalationPolicy, defaultEscalationPolicyIds });

    const res = await svc.resolveSchedule(SLUG, INCIDENT);
    expect(res.outcome).toBe('lookup-failed');
    expect(res.detail).toMatch(/"pagerduty" is not configured/);
  });

  it('a tenant whose configured provider is unavailable → lookup-failed naming it (port resolution throws inside the same try)', async () => {
    const fake = fakeIncidents();
    const svc = makeService(fake, async () => {
      throw new Error('on-call provider "incident-io" is configured for this organization but is not available in this deployment');
    });

    const res = await svc.resolveSchedule(SLUG, INCIDENT);
    expect(res.outcome).toBe('lookup-failed');
    expect(res.detail).toMatch(/incident-io/);
  });

  it('PR review finding (blocking) — a genuine secrets-backend REJECTION from defaultEscalationPolicyIds must become lookup-failed, NEVER the false "not configured" no-coverage', async () => {
    const fake = fakeIncidents();
    const readEscalationPolicy = jest.fn();
    const defaultEscalationPolicyIds = jest.fn().mockRejectedValue(new Error('secrets backend unreachable'));
    const svc = makeService(fake, { readEscalationPolicy, defaultEscalationPolicyIds });

    const res = await svc.resolveSchedule(SLUG, INCIDENT);
    expect(res.outcome).toBe('lookup-failed');
    expect(res.detail).toBe('secrets backend unreachable');
    // The real fix under test: this must NOT be the "no default configured"
    // detail a swallowed error used to fall through to.
    expect(res.detail).not.toMatch(/no default escalation policy configured/);
    expect(readEscalationPolicy).not.toHaveBeenCalled();
  });

  it('a policy with no schedule-backed level → honest no-coverage', async () => {
    const fake = fakeIncidents();
    const readEscalationPolicy = jest.fn().mockResolvedValue([{ policyId: 'POLICY1', levels: [{ level: 1, responders: [{ id: 'r9', name: 'Static', role: 'other', escalationPolicyRef: '' }] }] }]);
    const defaultEscalationPolicyIds = jest.fn().mockResolvedValue(['POLICY1']);
    const svc = makeService(fake, { readEscalationPolicy, defaultEscalationPolicyIds });

    const res = await svc.resolveSchedule(SLUG, INCIDENT);
    expect(res.outcome).toBe('no-coverage');
    expect(res.detail).toMatch(/no schedule-backed level/);
  });

  it('adapter throw → honest lookup-failed, never fabricated', async () => {
    const fake = fakeIncidents();
    const readEscalationPolicy = jest.fn().mockRejectedValue(new Error('PagerDuty GET /escalation_policies HTTP 500'));
    const defaultEscalationPolicyIds = jest.fn().mockResolvedValue(['POLICY1']);
    const svc = makeService(fake, { readEscalationPolicy, defaultEscalationPolicyIds });

    const res = await svc.resolveSchedule(SLUG, INCIDENT);
    expect(res.outcome).toBe('lookup-failed');
    expect(res.detail).toMatch(/HTTP 500/);
  });

  it('PR review finding (blocking) — a level fed by MULTIPLE schedules is merged (de-duped current, most-urgent-boundary next), never skipped in favor of a lower-priority single-schedule level', async () => {
    const fake = fakeIncidents();
    // Level 1 is a split/follow-the-sun team backed by TWO schedules; level 2 is
    // a lower-priority, single-schedule secondary team. The correct answer uses
    // level 1 (the earliest level with ANY schedule coverage), not level 2.
    const readEscalationPolicy = jest.fn().mockResolvedValue([
      {
        policyId: 'POLICY1',
        levels: [
          { level: 1, responders: [], scheduleIds: ['SCHED-DAY', 'SCHED-NIGHT'] },
          { level: 2, responders: [], scheduleIds: ['SCHED-SECONDARY'] },
        ],
      },
    ]);
    const readSchedules = jest.fn().mockResolvedValue([
      {
        scheduleId: 'SCHED-DAY',
        outcome: 'resolved',
        current: { responders: [{ id: 'day', name: 'Day Person', role: 'primary', escalationPolicyRef: '' }], startsAt: '2026-08-19T08:00:00.000Z', endsAt: '2026-08-19T20:00:00.000Z' },
        next: { responders: [{ id: 'day2', name: 'Next Day Person', role: 'primary', escalationPolicyRef: '' }], startsAt: '2026-08-19T20:00:00.000Z', endsAt: '2026-08-20T08:00:00.000Z' },
      },
      {
        scheduleId: 'SCHED-NIGHT',
        outcome: 'resolved',
        // This schedule's CURRENT shift ends SOONER than SCHED-DAY's — it is the
        // more time-urgent boundary and must be the one the merge reports.
        current: { responders: [{ id: 'night', name: 'Night Person', role: 'primary', escalationPolicyRef: '' }], startsAt: '2026-08-19T08:00:00.000Z', endsAt: '2026-08-19T16:00:00.000Z' },
        next: { responders: [{ id: 'night2', name: 'Next Night Person', role: 'primary', escalationPolicyRef: '' }], startsAt: '2026-08-19T16:00:00.000Z', endsAt: '2026-08-20T08:00:00.000Z' },
      },
    ]);
    const svc = makeService(fake, { readEscalationPolicy, readSchedules });

    const res = await svc.resolveSchedule(SLUG, INCIDENT, { escalationPolicyIds: ['POLICY1'] });

    expect(readSchedules).toHaveBeenCalledWith({ scheduleIds: ['SCHED-DAY', 'SCHED-NIGHT'] });
    expect(res.outcome).toBe('resolved');
    // current: the DE-DUPED union of both schedules' current responders.
    expect(res.current?.responders.map((r) => r.displayName).sort()).toEqual(['Day Person', 'Night Person']);
    // next/boundary: paired with the schedule whose current shift ends SOONEST
    // (SCHED-NIGHT, 16:00), not a blended or arbitrary one.
    expect(res.current?.endsAt).toBe('2026-08-19T16:00:00.000Z');
    expect(res.next?.responders[0].displayName).toBe('Next Night Person');
    expect(res.next?.startsAt).toBe('2026-08-19T16:00:00.000Z');
  });
});

describe('OnCallService.resolveSchedule appends only on change (2026-09-28)', () => {
  const policy = [{ policyId: 'POLICY1', levels: [{ level: 1, responders: [], scheduleIds: ['SCHED1'] }] }];

  it('two identical resolutions append one row; the second answers with the first row\'s seq', async () => {
    const fake = fakeIncidents();
    const svc = makeService(fake, {
      readEscalationPolicy: jest.fn().mockResolvedValue(policy),
      readSchedules: jest.fn().mockResolvedValue(SCHEDULE_RESULT),
      defaultEscalationPolicyIds: jest.fn().mockResolvedValue(['POLICY1']),
    });

    const first = await svc.resolveSchedule(SLUG, INCIDENT);
    const second = await svc.resolveSchedule(SLUG, INCIDENT);
    const rows = fake.timeline.filter((e) => e.type === 'oncall.schedule.resolved');
    expect(rows).toHaveLength(1);
    expect(second.lookupSeq).toBe(first.lookupSeq);
  });

  it('a changed responder appends a new row', async () => {
    const fake = fakeIncidents();
    const readSchedules = jest
      .fn()
      .mockResolvedValueOnce(SCHEDULE_RESULT)
      .mockResolvedValueOnce([
        { ...SCHEDULE_RESULT[0], current: { ...SCHEDULE_RESULT[0].current, responders: [{ id: 'r3', name: 'Noa', role: 'primary' as const, escalationPolicyRef: '' }] } },
      ]);
    const svc = makeService(fake, {
      readEscalationPolicy: jest.fn().mockResolvedValue(policy),
      readSchedules,
      defaultEscalationPolicyIds: jest.fn().mockResolvedValue(['POLICY1']),
    });

    await svc.resolveSchedule(SLUG, INCIDENT);
    await svc.resolveSchedule(SLUG, INCIDENT);
    expect(fake.timeline.filter((e) => e.type === 'oncall.schedule.resolved')).toHaveLength(2);
  });

  it('a repeated identical failure is recorded once, a different failure again', async () => {
    const fake = fakeIncidents();
    const defaultEscalationPolicyIds = jest
      .fn()
      .mockRejectedValueOnce(new Error('secrets backend down'))
      .mockRejectedValueOnce(new Error('secrets backend down'))
      .mockRejectedValueOnce(new Error('timeout'));
    const svc = makeService(fake, { defaultEscalationPolicyIds });

    await svc.resolveSchedule(SLUG, INCIDENT);
    await svc.resolveSchedule(SLUG, INCIDENT);
    await svc.resolveSchedule(SLUG, INCIDENT);
    expect(fake.timeline.filter((e) => e.type === 'oncall.schedule.resolved')).toHaveLength(2);
  });
});

describe('OnCallService.getScheduleResolution', () => {
  it('handoffWarning is present when the boundary is inside the org window', async () => {
    const built = {
      seq: 0,
      type: 'oncall.schedule.resolved',
      payload: {
        lookupSeq: 0,
        outcome: 'resolved',
        scheduleRef: 'SCHED1',
        current: { responders: [{ responderId: 'r1', displayName: 'Dana', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} }], startsAt: '2026-08-19T08:00:00.000Z', endsAt: new Date(Date.now() + 5 * 60_000).toISOString() },
        next: { responders: [{ responderId: 'r2', displayName: 'Ravi', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} }], startsAt: new Date(Date.now() + 5 * 60_000).toISOString(), endsAt: '2026-08-20T00:00:00.000Z' },
        query: 'q',
        at: '2026-08-19T09:00:00.000Z',
      },
    };
    const fake = fakeIncidents([built]);
    const svc = makeService(fake, {}, 30);

    const { resolution, handoffWarning } = await svc.getScheduleResolution(SLUG, INCIDENT);
    expect(resolution.outcome).toBe('resolved');
    expect(handoffWarning).not.toBeNull();
    expect(handoffWarning?.outgoing.responderId).toBe('r1');
    expect(handoffWarning?.incoming.responderId).toBe('r2');
  });

  it('handoffWarning is null with no resolution data', async () => {
    const fake = fakeIncidents([]);
    const svc = makeService(fake, {}, 30);
    const { resolution, handoffWarning } = await svc.getScheduleResolution(SLUG, INCIDENT);
    expect(resolution.outcome).toBe('no-coverage');
    expect(handoffWarning).toBeNull();
  });

  it('falls back to the 30-minute default when the org has not set a window', async () => {
    const fake = fakeIncidents([]);
    const svc = makeService(fake, {}, null);
    const { handoffWarning } = await svc.getScheduleResolution(SLUG, INCIDENT);
    expect(handoffWarning).toBeNull(); // no resolution either way — asserts no throw on a null org value
  });
});

// specs/20261017-130858-native-oncall (review #1, #4): native only, PagerDuty unchanged.
describe('OnCallService native on-call', () => {
  const NATIVE_LEVELS = [
    { level: 1, responders: [{ id: 'u1', name: 'Alice', email: 'a@x.example', role: 'other' as const, escalationPolicyRef: 'POL' }], scheduleIds: ['S1'], waitMinutes: 5 },
    { level: 2, responders: [], waitMinutes: 10, skipped: { reason: 'nobody-on-call' as const, scheduleIds: ['S2'], scheduleNames: ['Secondary'] } },
  ];

  it('resolveOnCall with no body falls back to the default native policy: step 1 is the round', async () => {
    const fake = fakeIncidents();
    const readOnCall = jest.fn().mockResolvedValue({ outcome: 'resolved', responders: [{ id: 'u1', name: 'Alice', email: 'a@x.example', role: 'primary', escalationPolicyRef: 'POL' }] });
    const svc = makeService(fake, { providerId: 'native', readOnCall, defaultEscalationPolicyIds: jest.fn().mockResolvedValue(['POL']) });
    const res = await svc.resolveOnCall(SLUG, INCIDENT, {});
    expect(readOnCall).toHaveBeenCalledWith({ escalationPolicyIds: ['POL'], serviceIds: undefined });
    expect(res).toMatchObject({ outcome: 'resolved', serviceRef: 'POL', responders: [{ responderId: 'u1', escalationPolicyRef: 'POL' }] });
  });

  it('a native org with no default policy records an honest not-configured lookup-failed', async () => {
    const fake = fakeIncidents();
    const svc = makeService(fake, { providerId: 'native', defaultEscalationPolicyIds: jest.fn().mockResolvedValue(undefined) });
    const res = await svc.resolveOnCall(SLUG, INCIDENT, {});
    expect(res).toMatchObject({ outcome: 'lookup-failed', responders: [] });
    expect(res.detail).toMatch(/not-configured/);
  });

  it('a PagerDuty org with no body keeps its exact lookup-failed (SC-004)', async () => {
    const fake = fakeIncidents();
    const readOnCall = jest.fn();
    const svc = makeService(fake, { readOnCall, defaultEscalationPolicyIds: jest.fn().mockResolvedValue(['PD1']) });
    const res = await svc.resolveOnCall(SLUG, INCIDENT, {});
    expect(readOnCall).not.toHaveBeenCalled();
    expect(res).toMatchObject({ outcome: 'lookup-failed', query: '', serviceRef: '', detail: 'no service→escalation-policy mapping for the affected service' });
  });

  it('resolveDefaultEscalationPolicy is undefined for a PagerDuty org and stable levels for a native one', async () => {
    const pd = makeService(fakeIncidents(), { defaultEscalationPolicyIds: jest.fn().mockResolvedValue(['PD1']) });
    await expect(pd.resolveDefaultEscalationPolicy(SLUG)).resolves.toBeUndefined();

    const readEscalationPolicy = jest.fn().mockResolvedValue([{ policyId: 'POL', levels: NATIVE_LEVELS, stableLevels: true }]);
    const native = makeService(fakeIncidents(), { providerId: 'native', readEscalationPolicy, defaultEscalationPolicyIds: jest.fn().mockResolvedValue(['POL']) });
    const res = await native.resolveDefaultEscalationPolicy(SLUG, 123);
    expect(res).toMatchObject({ policyRef: 'POL', providerId: 'native', stableLevels: true });
    expect(res!.levels.map((l) => [l.level, l.waitMinutes, l.responders.map((r) => r.responderId), Boolean(l.skipped)])).toEqual([
      [1, 5, ['u1'], false],
      [2, 10, [], true],
    ]);
    // Widened without a Slack lookup: reachability is resolved only for the level paged.
    expect(res!.levels[0].responders[0]).toMatchObject({ slackReachable: 'unmatched', email: 'a@x.example' });
  });
});
