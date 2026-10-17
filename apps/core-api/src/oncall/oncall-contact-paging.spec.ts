// oncall-contact-paging.spec.ts — pages follow the person's saved contact order,
// and no contact value ever reaches the timeline
// (specs/20261017-oncall-contact-details, plan.md M2/M3/M4/S7).
//
// The two send sites in OnCallService (`pageResponders`, `sendEscalationPage`)
// over an in-memory timeline. The structural half: the `oncall.resolved` and
// `comms.message.drafted` payloads carry no phone, no time zone and no contact
// order, by key or by value, whatever the contact lookup returned.
import { ConflictException } from '@nestjs/common';
import { COMMS_EVENT_TYPES } from '@landfall/comms';
import { ONCALL_EVENT_TYPES, type OnCallResponder, type PagingContact } from '@landfall/oncall';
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
  resolveTenantIdBySlug: jest.fn(async () => TENANT),
}));

const SLUG = 'acme';
const TENANT = '0199a0f0-0000-7000-8000-0000000000a1';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const DANA_ID = '0199a0f0-0000-7000-8000-0000000000d1';

/** Values that must never appear on the timeline. */
const PHONE = '+442079460958';
const ZONE = 'Pacific/Chatham';

/** A native responder, reachable in Slack (simulation: the email as handle). */
const DANA: OnCallResponder = {
  responderId: DANA_ID,
  displayName: 'Dana Ops',
  email: 'dana@acme.example',
  slackHandle: 'dana@acme.example',
  slackReachable: 'reachable',
  role: 'primary',
  escalationPolicyRef: 'policy-1',
  provenance: { lookupSeq: 0, query: 'native' },
};

interface Ev {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

function harness(contact: PagingContact | undefined) {
  const timeline: Ev[] = [
    {
      seq: 0,
      type: ONCALL_EVENT_TYPES.resolved,
      payload: { lookupSeq: 0, outcome: 'resolved', serviceRef: 'checkout', query: 'native', responders: [DANA], at: '2026-10-17T10:00:00.000Z' },
    },
  ];
  const nextSeq = () => (timeline.length ? Math.max(...timeline.map((e) => e.seq)) + 1 : 0);
  const append = async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
    if (dto.expectedSeq !== nextSeq()) throw new ConflictException('seq');
    timeline.push({ seq: nextSeq(), type: dto.type, payload: dto.payload });
    return {};
  };
  const incidents = {
    getTimeline: jest.fn(async () => timeline.map((e) => ({ ...e }))),
    getState: jest.fn(async () => ({ state: { severity: 'sev2', entity: 'service:checkout' } })),
    appendEvent: jest.fn(append),
    appendSystemEvent: jest.fn(append),
  } as unknown as IncidentsService;
  const comms = {
    // The real CommsService.draft merges `extra` onto the drafted payload.
    draft: jest.fn(async (_s: string, _i: string, _a: string, b: { channel: string; body: string; kind: string }, extra?: Record<string, unknown>) => {
      timeline.push({ seq: nextSeq(), type: COMMS_EVENT_TYPES.drafted, payload: { messageId: 'm1', version: 'v0', channel: b.channel, body: b.body, kind: b.kind, ...extra } });
      return { messageId: 'm1', version: 'v0', status: 'drafted' };
    }),
    approve: jest.fn(async () => ({ status: 'approved' })),
    send: jest.fn(async () => ({ status: 'sent' })),
  } as unknown as CommsService;
  const edgeShare = { mint: jest.fn(async () => ({ shareUrl: 'https://app.example/j/abc', instructions: 'join here' })) } as unknown as EdgeShareService;
  const ackTickets = { mintAckLink: jest.fn(async () => 'https://api.example/ack/t') } as unknown as AckTicketService;
  const memberContact = { resolveContactForResponder: jest.fn(async () => contact) };
  const service = new OnCallService(
    incidents,
    undefined as unknown as IntegrationsService,
    comms,
    edgeShare,
    ackTickets,
    {} as unknown as PrismaService,
    undefined as unknown as ChatBridgeBindingService,
    memberContact as unknown as MemberContactService,
  );
  const drafts = () => timeline.filter((e) => e.type === COMMS_EVENT_TYPES.drafted).map((e) => e.payload);
  const resolved = () => timeline.filter((e) => e.type === ONCALL_EVENT_TYPES.resolved).map((e) => e.payload);
  return { service, timeline, drafts, resolved, memberContact };
}

/** S7: no contact value, and no contact field name, in a payload. */
function expectNoContactValues(payload: Record<string, unknown>): void {
  const s = JSON.stringify(payload);
  expect(s).not.toContain(PHONE);
  expect(s).not.toContain('7946');
  expect(s).not.toContain(ZONE);
  // Field names, at any depth. A method KIND ('phone' as `preferred`) is allowed.
  const keys: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (keys.push(k), walk(x));
  };
  walk(payload);
  for (const key of ['phone', 'phoneE164', 'timeZone', 'time_zone', 'order', 'contactOrder', 'hasPhone', 'secondEmail']) {
    expect(keys).not.toContain(key);
  }
}

describe('pageResponders follows the saved order (M3/M4)', () => {
  it('order email goes by email even when Slack is reachable; contactChoice is recorded, kinds only', async () => {
    const h = harness({ order: ['email'], hasPhone: true });
    await h.service.pageResponders(SLUG, INCIDENT, { sub: 'admin', email: 'admin@acme.example' });
    expect(h.memberContact.resolveContactForResponder).toHaveBeenCalledWith(TENANT, expect.objectContaining({ responderId: DANA_ID }));
    const [draft] = h.drafts();
    expect(draft).toMatchObject({ kind: 'page', channel: 'email:dana@acme.example', contactChoice: { preferred: 'email', used: 'email' } });
    expectNoContactValues(draft);
    for (const r of h.resolved()) expectNoContactValues(r);
  });

  it('phone first records the note and pages the next usable method', async () => {
    const h = harness({ order: ['phone', 'slack'], hasPhone: true });
    await h.service.pageResponders(SLUG, INCIDENT, { sub: 'admin', email: 'admin@acme.example' });
    const [draft] = h.drafts();
    expect(draft).toMatchObject({ channel: 'dana@acme.example', contactChoice: { preferred: 'phone', used: 'slack', note: 'phone-unsupported' } });
    expectNoContactValues(draft);
  });

  it('no saved details: today\'s page, with no contactChoice', async () => {
    const h = harness(undefined);
    await h.service.pageResponders(SLUG, INCIDENT, { sub: 'admin', email: 'admin@acme.example' });
    const [draft] = h.drafts();
    expect(draft.channel).toBe('dana@acme.example');
    expect(draft).not.toHaveProperty('contactChoice');
  });
});

describe('sendEscalationPage follows the saved order (M3/M4)', () => {
  it('records contactChoice on the drafted escalation page and nothing else from the contact', async () => {
    const h = harness({ order: ['email', 'slack'], hasPhone: false, secondEmail: 'dana.home@example.org' });
    const res = await h.service.sendEscalationPage(SLUG, INCIDENT, {
      responder: DANA,
      level: 2,
      resolutionSeq: 0,
      chainSource: 'org-fallback',
      policyRef: '',
      approvedByUserId: 'admin',
      standingApprovalVersion: 'v1',
    });
    expect(res.status).toBe('sent');
    const [draft] = h.drafts();
    // The account email comes first; the second email is only a fallback.
    expect(draft).toMatchObject({ channel: 'email:dana@acme.example', escalationLevel: 2, contactChoice: { preferred: 'email', used: 'email' } });
    expectNoContactValues(draft);
    for (const e of h.timeline) expectNoContactValues(e.payload);
  });
});
