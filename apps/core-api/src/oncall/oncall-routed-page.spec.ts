// oncall-routed-page.spec.ts — specs/20261017-oncall-routing-autopage (review 2,
// 7, 8): the routed page through `sendEscalationPage`, the routed round, and the
// routed policy read. Over an in-memory timeline.
import { ConflictException } from '@nestjs/common';
import { COMMS_EVENT_TYPES } from '@landfall/comms';
import { ONCALL_EVENT_TYPES, type OnCallResponder } from '@landfall/oncall';
import type { PrismaService } from '@landfall/persistence';
import type { CommsService } from '../comms/comms.service';
import type { EdgeShareService } from '../edge/edge-share.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { IntegrationsService } from '../integrations/integrations.service';
import type { ChatBridgeBindingService } from '../triggers/chat-bridge-binding.service';
import type { MemberContactService } from '../member-contact/member-contact.service';
import type { AckTicketService } from './ack-ticket.service';
import { OnCallService } from './oncall.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(async () => '0199a0f0-0000-7000-8000-0000000000a1'),
}));

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const APPROVER = '0199a0f0-0000-7000-8000-0000000000e1';

const DANA: OnCallResponder = {
  responderId: 'dana',
  displayName: 'Dana Ops',
  email: 'dana@acme.example',
  slackHandle: 'U0DANA',
  slackReachable: 'reachable',
  role: 'other',
  escalationPolicyRef: 'p-platform',
  provenance: { lookupSeq: 0, query: 'native' },
};

interface Ev { seq: number; type: string; actorType?: string; actorId?: string; payload: Record<string, unknown> }

function harness(port?: { providerId: string; readEscalationPolicy: jest.Mock }) {
  const timeline: Ev[] = [];
  const nextSeq = () => (timeline.length ? Math.max(...timeline.map((e) => e.seq)) + 1 : 0);
  const appendAs = (actorType: string) => async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorId: string) => {
    if (dto.expectedSeq !== nextSeq()) throw new ConflictException('seq');
    timeline.push({ seq: nextSeq(), type: dto.type, actorType, actorId, payload: dto.payload });
    return {};
  };
  const incidents = {
    getTimeline: jest.fn(async () => timeline.map((e) => ({ ...e }))),
    getState: jest.fn(async () => ({ state: { severity: 'sev1', entity: 'service:checkout' } })),
    appendEvent: jest.fn(appendAs('human')),
    appendSystemEvent: jest.fn(appendAs('system')),
  } as unknown as IncidentsService;
  const comms = {
    approve: jest.fn(async () => ({ status: 'approved' })),
    approveByRule: jest.fn(async () => ({ status: 'approved' })),
    send: jest.fn(async () => ({ status: 'sent' })),
  };
  const edgeShare = { mint: jest.fn(async () => ({ shareUrl: 'https://app.example/j/abc', instructions: 'join here' })) };
  const ackTickets = { mintAckLink: jest.fn(async () => 'https://api.example/ack/t') } as unknown as AckTicketService;
  const integrations = { onCallReadPort: jest.fn(async () => port), isRealEgress: jest.fn(async () => false) };
  const service = new OnCallService(
    incidents,
    integrations as unknown as IntegrationsService,
    comms as unknown as CommsService,
    edgeShare as unknown as EdgeShareService,
    ackTickets,
    {} as unknown as PrismaService,
    undefined as unknown as ChatBridgeBindingService,
    { resolveContactForResponder: jest.fn(async () => undefined) } as unknown as MemberContactService,
  );
  return { service, timeline, comms, edgeShare };
}

const routedArgs = (responder: OnCallResponder) => ({
  responder,
  level: 1,
  resolutionSeq: 0,
  chainSource: 'provider-policy' as const,
  policyRef: 'p-platform',
  providerId: 'native',
  approvedByUserId: APPROVER,
  standingApprovalVersion: '',
  routing: { rulesVersion: 'rv-1' },
});

describe('sendEscalationPage for a routed chain', () => {
  it('drafts as the system rule actor, approves under routing-auto-page, mints the link as the approver', async () => {
    const h = harness();
    const res = await h.service.sendEscalationPage(SLUG, INCIDENT, routedArgs(DANA));
    expect(res.status).toBe('sent');
    const draft = h.timeline.find((e) => e.type === COMMS_EVENT_TYPES.drafted)!;
    expect(draft).toMatchObject({ actorType: 'system', actorId: 'routing-auto-page' });
    expect(draft.payload).toMatchObject({ kind: 'page', channel: 'U0DANA', rulesVersion: 'rv-1', approvedByUserId: APPROVER, rule: 'routing-auto-page' });
    expect(draft.payload).not.toHaveProperty('standingApprovalVersion');
    expect(h.comms.approveByRule).toHaveBeenCalledWith(SLUG, INCIDENT, expect.any(String), expect.any(String), 'routing-auto-page');
    expect(h.comms.approve).not.toHaveBeenCalled();
    expect(h.comms.send).toHaveBeenCalledWith(SLUG, INCIDENT, 'routing-auto-page', expect.any(String));
    expect(h.edgeShare.mint).toHaveBeenCalledWith(SLUG, INCIDENT, { sub: APPROVER, email: '' });
    expect(h.timeline.find((e) => e.type === ONCALL_EVENT_TYPES.escalationPaged)?.payload).toMatchObject({ level: 1, chainSource: 'provider-policy', policyRef: 'p-platform' });
  });

  it('refuses the unreachable sentinel before drafting anything', async () => {
    const h = harness();
    const nobody = { ...DANA, email: undefined, slackHandle: undefined, slackReachable: 'unmatched' as const };
    expect(await h.service.sendEscalationPage(SLUG, INCIDENT, routedArgs(nobody))).toEqual({ status: 'rejected', messageId: '', reason: 'unreachable' });
    expect(h.timeline).toHaveLength(0);
  });

  it('a rule approval the gate refuses is a rejection, never a throw', async () => {
    const h = harness();
    h.comms.approveByRule.mockRejectedValueOnce(new Error('refused'));
    expect(await h.service.sendEscalationPage(SLUG, INCIDENT, routedArgs(DANA))).toMatchObject({ status: 'rejected', reason: 'refused' });
    expect(h.comms.send).not.toHaveBeenCalled();
  });

  it('a second call for the same responder, round and level is drafted-only', async () => {
    const h = harness();
    await h.service.sendEscalationPage(SLUG, INCIDENT, routedArgs(DANA));
    expect((await h.service.sendEscalationPage(SLUG, INCIDENT, routedArgs(DANA))).status).toBe('drafted-only');
    expect(h.comms.send).toHaveBeenCalledTimes(1);
  });

  it('a standing-approval page is unchanged: human draft, approve(), no routing fields', async () => {
    const h = harness();
    await h.service.sendEscalationPage(SLUG, INCIDENT, { ...routedArgs(DANA), routing: undefined, standingApprovalVersion: 'v9', chainSource: 'org-fallback', policyRef: '' });
    const draft = h.timeline.find((e) => e.type === COMMS_EVENT_TYPES.drafted)!;
    expect(draft).toMatchObject({ actorType: 'human', actorId: APPROVER });
    expect(draft.payload).toMatchObject({ standingApprovalVersion: 'v9' });
    expect(draft.payload).not.toHaveProperty('rulesVersion');
    expect(h.comms.approve).toHaveBeenCalled();
    expect(h.comms.approveByRule).not.toHaveBeenCalled();
  });
});

describe('appendRoutedRoundOnce', () => {
  it('appends one round per query, and racing callers read the same seq', async () => {
    const h = harness();
    const round = { query: 'routing:d1', serviceRef: 'p-platform', responders: [DANA] };
    const [a, b] = await Promise.all([h.service.appendRoutedRoundOnce(SLUG, INCIDENT, round), h.service.appendRoutedRoundOnce(SLUG, INCIDENT, round)]);
    expect(a).toBe(b);
    const rounds = h.timeline.filter((e) => e.type === ONCALL_EVENT_TYPES.resolved);
    expect(rounds).toHaveLength(1);
    expect(rounds[0].payload).toMatchObject({ outcome: 'resolved', query: 'routing:d1', lookupSeq: a });
  });
});

describe('resolveRoutedEscalationPolicy', () => {
  const levels = [
    { level: 1, responders: [], waitMinutes: 5, skipped: { reason: 'nobody-on-call', scheduleIds: ['s1'] } },
    { level: 2, responders: [{ id: 'dana', name: 'Dana', email: 'dana@acme.example', role: 'other', escalationPolicyRef: 'p-platform' }], waitMinutes: 10 },
  ];

  it('reads a native policy with stable levels in a native org', async () => {
    const port = { providerId: 'native', readEscalationPolicy: jest.fn(async () => [{ policyId: 'p-platform', levels }]) };
    const h = harness(port);
    const r = await h.service.resolveRoutedEscalationPolicy(SLUG, { provider: 'native', id: 'p-platform' });
    expect(r).toMatchObject({ policyRef: 'p-platform', providerId: 'native', stableLevels: true });
    expect(r!.levels.map((l) => [l.level, l.responders.length, l.waitMinutes])).toEqual([[1, 0, 5], [2, 1, 10]]);
  });

  it('refuses a policy of the other provider, and reads a PagerDuty one without writing to it', async () => {
    const pd = { providerId: 'pagerduty', readEscalationPolicy: jest.fn(async () => [{ policyId: 'PABC', levels }]) };
    const h = harness(pd);
    expect(await h.service.resolveRoutedEscalationPolicy(SLUG, { provider: 'native', id: 'p-platform' })).toBeUndefined();
    const r = await h.service.resolveRoutedEscalationPolicy(SLUG, { provider: 'pagerduty', id: 'PABC' });
    expect(r).toMatchObject({ policyRef: 'PABC', providerId: 'pagerduty', stableLevels: false });
    expect(r!.levels).toHaveLength(1);
    expect(Object.keys(pd)).toEqual(['providerId', 'readEscalationPolicy']);
  });
});
