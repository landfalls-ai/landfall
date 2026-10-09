// governance.service.spec.ts — the cheap half of T015/T014b's proof. The
// integration suite (`test/integration/governance-view.integration-spec.ts`)
// drives the real route over HTTP against Testcontainers; this pins, in the
// fast job that runs on every PR: the roster mapping (FR-030's denominator is
// the LIVE-lease count, never `members.length`), the span name a dashboard
// keys on, and that a fold placeholder becomes a display name through the ONE
// identity seam rather than a second lookup.
import type { TimelineEvent } from '@landfall/contracts';
import { JoinedHumansService, type JoinedHumansRoster } from '../edge/joined-humans.service';
import {
  GOVERNANCE_VIEW_SPAN,
  GovernanceService,
  needsNameResolution,
  PLACEHOLDER_DISPLAY_NAMES,
  toRosterInput,
} from './governance.service';

const spans: string[] = [];
const spanAttrs: Record<string, string>[] = [];
jest.mock('@landfall/observability', () => ({
  withSpan: jest.fn(async (name: string, fn: () => unknown, attrs?: Record<string, string>) => {
    spans.push(name);
    spanAttrs.push(attrs ?? {});
    return fn();
  }),
  setActiveSpanAttribute: jest.fn(),
}));

const TENANT = '00000000-0000-7000-8000-000000000001';
jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === 'acme' ? TENANT : null)),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({ organization: { findUnique: async () => ({ retractionDeliveryMode: 'always-interrupt' }) } }),
  ),
}));

const NOW = Date.parse('2026-09-03T12:00:00.000Z');
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();

/** A timeline with one incident, one web-only human (u-1, no name on any
 * payload) who staged a claim 10 s ago, and one human (u-2, named) with an
 * agent bound whose lease has EXPIRED (last seen two hours ago). Seqs are not
 * contiguous on purpose — the fold sorts by seq and must not assume density. */
function fixture(): TimelineEvent[] {
  return [
    { seq: 0, type: 'incident.opened', actorType: 'system', actorId: 'system', occurredAt: iso(-3_600_000), payload: { title: 'CloudFront 5xx' } },
    // u-2's presence: a human-authored row two hours ago (the roster fold
    // keys a web-only human off any event they authored)...
    {
      seq: 1,
      type: 'chat.message',
      actorType: 'human',
      actorId: 'u-2',
      occurredAt: iso(-7_200_000),
      payload: { text: 'looking at the LB', displayName: 'Grace', kind: 'member' },
    },
    // ...and their agent's join. ⚠️ `kind: 'agent'` is the shape the governance
    // fold binds an agent on (`governance.ts`, the `edge.participant.joined`
    // case); the roster fold skips it, which is why the row above exists.
    {
      seq: 3,
      type: 'edge.participant.joined',
      actorType: 'human',
      actorId: 'u-2',
      occurredAt: iso(-7_100_000),
      payload: { humanActorId: 'u-2', agentInstanceId: 'inst-2', displayName: 'Grace', kind: 'agent', edgeAgentLabel: 'Claude Code' },
    },
    {
      seq: 2,
      type: 'claim.staged',
      actorType: 'human',
      actorId: 'u-1',
      // 10 s ago: inside the 45 s lease (`HEARTBEAT_LEASE_MS` = `DEFAULT_STALE_MS`)
      occurredAt: iso(-10_000),
      payload: { claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', humanActorId: 'u-1', agentInstanceId: '', kind: 'member', at: iso(-10_000) },
    },
  ] as unknown as TimelineEvent[];
}

function make(opts: { timeline?: TimelineEvent[]; names?: Record<string, string> } = {}) {
  const timeline = opts.timeline ?? fixture();
  const incidents = {
    getTimelineByTenant: jest.fn(async () => timeline),
  };
  const gate = {
    effectiveGate: jest.fn(async () => ({ mode: 'on', gateEnabled: true, gateEnabledAt: iso(-86_400_000), policy: { bars: {} } })),
  };
  const names = opts.names ?? { 'u-1': 'Ada Lovelace' };
  const participants = {
    resolve: jest.fn(async (_slug: string, _incident: string, humanActorId: string) => ({
      humanActorId,
      agentInstanceId: '',
      displayName: names[humanActorId] ?? 'Member',
      kind: 'member' as const,
    })),
  };
  // The REAL fold: `foldRoster` is pure, and a mocked roster would test the
  // mock's idea of a lease rather than the one FR-030 is computed against.
  const joinedHumans = new JoinedHumansService(incidents as never);
  const service = new GovernanceService({} as never, incidents as never, gate as never, joinedHumans, participants as never);
  return { service, incidents, gate, participants, joinedHumans };
}

describe('GovernanceService.view (T015/T014b)', () => {
  beforeEach(() => {
    spans.length = 0;
    spanAttrs.length = 0;
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => jest.useRealTimers());

  it('runs under the `governance.view` span with identifiers only', async () => {
    const { service } = make();
    await service.view('acme', 'inc-1');
    expect(spans).toEqual([GOVERNANCE_VIEW_SPAN]);
    expect(GOVERNANCE_VIEW_SPAN).toBe('governance.view');
    expect(spanAttrs[0]).toEqual({ 'incident.id': 'inc-1', 'tenant.id': TENANT });
    // never content: no statement, reason or display name on the span
    for (const v of Object.values(spanAttrs[0]!)) expect(v).not.toMatch(/origin pool|Ada|Grace/);
  });

  it('maps the roster: members with their lease, and the denominator is the LIVE count', () => {
    const roster: JoinedHumansRoster = {
      members: [
        { voterKey: 'human:u-1', humanActorId: 'u-1', displayName: 'Ada', kind: 'member', joinedAtMs: 0, lastActiveMs: NOW, leaseLive: true },
        { voterKey: 'human:u-2', humanActorId: 'u-2', displayName: 'Grace', kind: 'guest', joinedAtMs: 0, lastActiveMs: 0, leaseLive: false },
      ],
      denominator: [],
    } as unknown as JoinedHumansRoster;
    roster.denominator = roster.members.filter((m) => m.leaseLive);

    expect(toRosterInput(roster)).toEqual({
      members: [
        { humanActorId: 'u-1', displayName: 'Ada', kind: 'member', leaseLive: true },
        { humanActorId: 'u-2', displayName: 'Grace', kind: 'guest', leaseLive: false },
      ],
      joinedHumanCount: 1,
    });
  });

  it('feeds the real fold: an expired-lease human is on the roster but out of the denominator', async () => {
    const { service } = make();
    const view = await service.view('acme', 'inc-1');

    const byId = new Map(view.roster.map((r) => [r.member.humanActorId, r]));
    // u-1 authored a claim 10 s ago → live; u-2 joined two hours ago → expired
    expect(byId.get('u-1')?.leaseLive).toBe(true);
    expect(byId.get('u-2')?.leaseLive).toBe(false);
    // u-2 has an agent bound through the join grant; u-1 is web-only
    expect(byId.get('u-2')?.noAgentBound).toBe(false);
    expect(byId.get('u-2')?.agents.map((a) => a.agentInstanceId)).toEqual(['inst-2']);
    expect(byId.get('u-1')?.noAgentBound).toBe(true);

    // the projection carries the gate and the tenant's retraction setting
    expect(view.status.gateMode).toBe('on');
    expect(view.status.retractionMode).toBe('always-interrupt');
    expect(view.headSeq).toBe(3);
    expect(view.items).toHaveLength(1);
    expect(view.items[0]!.state).toBe('waiting');
  });

  it('resolves fold placeholders to display names through ParticipantActorService — once per human', async () => {
    const { service, participants } = make({ names: { 'u-1': 'Ada Lovelace' } });
    const view = await service.view('acme', 'inc-1');

    // u-1's payloads carried no name: the fold said 'Member' (item) and
    // 'Participant' (roster). Both now read the same resolved name.
    expect(view.items[0]!.proposer.displayName).toBe('Ada Lovelace');
    expect(view.roster.find((r) => r.member.humanActorId === 'u-1')?.member.displayName).toBe('Ada Lovelace');
    // u-2 was named at write time — not looked up again
    expect(view.roster.find((r) => r.member.humanActorId === 'u-2')?.member.displayName).toBe('Grace');
    expect(participants.resolve).toHaveBeenCalledTimes(1);
    expect(participants.resolve).toHaveBeenCalledWith('acme', 'inc-1', 'u-1');
  });

  it('keeps the placeholder when the identity lookup fails, rather than 500ing the read', async () => {
    const { service, participants } = make();
    participants.resolve.mockRejectedValueOnce(new Error('user store unavailable'));
    const view = await service.view('acme', 'inc-1');
    // Still a fold placeholder ('Participant' — the roster's, which the fold
    // prefers for a joined human — or 'Member'), never a raw id, never a throw.
    expect(PLACEHOLDER_DISPLAY_NAMES.has(view.items[0]!.proposer.displayName)).toBe(true);
    expect(view.items[0]!.proposer.displayName).not.toBe('u-1');
  });

  it('404s an unknown organization before touching the timeline', async () => {
    const { service, incidents } = make();
    await expect(service.view('nope', 'inc-1')).rejects.toMatchObject({ status: 404 });
    expect(incidents.getTimelineByTenant).not.toHaveBeenCalled();
    expect(spans).toEqual([]);
  });

  it('needsNameResolution: placeholders for a real human only — never an agent, never an empty id', () => {
    expect(needsNameResolution({ displayName: 'Member', kind: 'member', humanActorId: 'u-1' })).toBe(true);
    expect(needsNameResolution({ displayName: 'Participant', kind: 'guest', humanActorId: 'guest:1' })).toBe(true);
    expect(needsNameResolution({ displayName: '', kind: 'member', humanActorId: 'u-1' })).toBe(true);
    expect(needsNameResolution({ displayName: 'Ada', kind: 'member', humanActorId: 'u-1' })).toBe(false);
    expect(needsNameResolution({ displayName: 'Agent', kind: 'agent', humanActorId: 'u-1', agentLabel: 'x' })).toBe(false);
    expect(needsNameResolution({ displayName: 'Member', kind: 'member', humanActorId: '' })).toBe(false);
  });
});

// ── feature 20260904-095747 (D4, T031): the fold options, shared with the record ─
describe('GovernanceService.optionsFor (20260904-095747, FR-016)', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('returns the SAME gate and roster the view is built with, in both shapes', async () => {
    const { service } = make();
    const opts = await service.optionsFor('acme', 'inc-1');

    // governance half: what `projectGovernance` takes
    expect(opts.governance.gate).toEqual({ mode: 'on', policy: { bars: {} }, gateEnabledAt: iso(-86_400_000) });
    expect(opts.governance.now).toBe(new Date(NOW).toISOString());
    // FR-030's denominator: u-1 is live (10 s ago), u-2's lease expired
    expect(opts.governance.roster.joinedHumanCount).toBe(1);
    expect(opts.governance.roster.members.map((m) => [m.humanActorId, m.leaseLive])).toEqual(
      expect.arrayContaining([
        ['u-1', true],
        ['u-2', false],
      ]),
    );
    // admission half: what `projectClaims` takes — enforcement, policy, when
    expect(opts.admission).toEqual({ gateEnabled: true, policy: { bars: {} }, gateEnabledAt: iso(-86_400_000), now: new Date(NOW).toISOString() });

    // and the view agrees with it, because it is the same fold
    const view = await service.view('acme', 'inc-1');
    expect(view.status.gateMode).toBe(opts.governance.gate.mode);
    expect(view.roster.filter((r) => r.leaseLive)).toHaveLength(opts.governance.roster.joinedHumanCount);
  });

  it('a report-only organization reports mode shadow with enforcement OFF', async () => {
    const { service, gate } = make();
    gate.effectiveGate.mockResolvedValueOnce({ mode: 'shadow', gateEnabled: false, policy: { bars: {} } } as never);
    const opts = await service.optionsFor('acme', 'inc-1');
    expect(opts.governance.gate).toEqual({ mode: 'shadow', policy: { bars: {} } });
    expect(opts.admission.gateEnabled).toBe(false);
    expect(opts.admission.gateEnabledAt).toBeUndefined();
  });

  it('404s an unknown organization before touching the timeline', async () => {
    const { service, incidents } = make();
    await expect(service.optionsFor('nope', 'inc-1')).rejects.toMatchObject({ status: 404 });
    expect(incidents.getTimelineByTenant).not.toHaveBeenCalled();
  });
});
