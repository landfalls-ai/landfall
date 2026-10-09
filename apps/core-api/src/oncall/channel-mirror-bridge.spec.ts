// channel-mirror-bridge.spec.ts — the OUTBOUND half of the chat bridge
// (Landfall Edge US8, T195/T196; spec.md FR-052/FR-054/FR-055).
//
// ⚠️ THE LOAD-BEARING ASSERTION IN THIS FILE IS THE ONE ABOUT NOT SENDING.
// US8 scenario 1's "entries appear in the connected channel" implies
// auto-posting, and auto-posting around `CommsService`'s draft → approve → send
// gate would be the ONLY path in this codebase that writes to a customer's
// workspace with no human decision behind it (Principle V). The bridge is
// allowed to skip the per-message click ONLY under a standing approval that is
// content-hash-bound to the exact configuration a human approved — so
// "no approval → drafted, never sent" and "edited config → the approval stops
// working" are the two things that must never quietly stop being true.

import { chatBridgeVersionOf } from '@landfall/oncall';
import { ChannelMirrorService } from './channel-mirror.service';
import type { ChatBridgeBinding } from '../triggers/chat-bridge-binding.service';
import { ChatBridgeBindingService } from '../triggers/chat-bridge-binding.service';

const TENANT = '22222222-2222-4222-8222-222222222222';
const INCIDENT = 'inc-1';
const SLUG = 'acme';
const APPROVER = '33333333-3333-4333-8333-333333333333';

const CONFIG = { channelRef: 'C0INC', workspaceRef: 'T0ACME', inboundVotesEnabled: true };

function binding(overrides: Partial<ChatBridgeBinding> = {}): ChatBridgeBinding {
  return {
    id: 'b-1',
    tenantId: TENANT,
    externalId: 'slack:T0ACME:C0INC',
    incidentId: INCIDENT,
    channelRef: CONFIG.channelRef,
    inboundVotesEnabled: CONFIG.inboundVotesEnabled,
    approvedVersion: chatBridgeVersionOf(CONFIG),
    approvedByUserId: APPROVER,
    approvedByName: 'Dana Ops',
    approvedAt: '2026-08-31T12:00:00.000Z',
    ...overrides,
  };
}

interface Harness {
  service: ChannelMirrorService;
  appended: Array<{ type: string; payload: Record<string, unknown> }>;
  drafts: Array<Record<string, unknown>>;
  approvals: unknown[][];
  sends: unknown[][];
}

function harness(options: {
  binding?: ChatBridgeBinding | null;
  realEgress?: boolean;
  timeline?: Array<{ seq: number; type: string; payload: Record<string, unknown> }>;
  open?: boolean;
} = {}): Harness {
  const appended: Harness['appended'] = [];
  const drafts: Harness['drafts'] = [];
  const approvals: unknown[][] = [];
  const sends: unknown[][] = [];
  const timeline = options.timeline ?? [];

  const incidents = {
    getTimeline: jest.fn(async () => timeline),
    getState: jest.fn(async () => ({ state: { status: options.open === false ? 'resolved' : 'open' } })),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, ev: { type: string; payload: Record<string, unknown> }) => {
      appended.push({ type: ev.type, payload: ev.payload });
    }),
  };
  const comms = {
    draft: jest.fn(async (_slug: string, _id: string, _actor: string, body: Record<string, unknown>) => {
      drafts.push(body);
      return { messageId: `msg-${drafts.length}`, version: 'v1', status: 'drafted' as const, body: String(body.body) };
    }),
    approve: jest.fn(async (...args: unknown[]) => {
      approvals.push(args);
      return { messageId: 'msg-1', status: 'approved' as const };
    }),
    send: jest.fn(async (...args: unknown[]) => {
      sends.push(args);
      return { messageId: 'msg-1', status: 'sent' as const };
    }),
  };
  const integrations = { isRealEgress: jest.fn(async () => options.realEgress ?? true) };
  const bindings = {
    findForIncident: jest.fn(async () => (options.binding === undefined ? binding() : options.binding)),
    // The REAL fold, not a stub: the whole property under test is that an edited
    // configuration stops matching the grant, and a stubbed status would assert
    // nothing about it.
    approvalStatus: (b: ChatBridgeBinding) =>
      new ChatBridgeBindingService(null as never).approvalStatus(b),
  };
  const config = { runsBackgroundRole: () => true, oncallMirrorEnabled: true, oncallMirrorMaxPerMin: 30 };

  const service = new ChannelMirrorService(
    {} as never,
    incidents as never,
    comms as never,
    integrations as never,
    {} as never,
    config as never,
    bindings as never,
  );
  return { service, appended, drafts, approvals, sends };
}

/** Drive the private bridge path the NATS subscription calls. Reached through
 * the class rather than through NATS so the assertions are about the decision,
 * not about the bus. */
function bridge(h: Harness, event: { seq: number; type: string; payload: Record<string, unknown> }) {
  return (h.service as unknown as {
    bridgeEntry: (
      slug: string,
      tenantId: string,
      incidentId: string,
      event: unknown,
    ) => Promise<{ posted: boolean; reason?: string }>;
  }).bridgeEntry(SLUG, TENANT, INCIDENT, event);
}

const FINDING = { seq: 5, type: 'agent.finding', payload: { displayName: 'Dana Ops', kind: 'member', summary: 'p99 tripled' } };
const PROPOSAL = { seq: 6, type: 'proposal.opened', payload: { proposalId: 'p-1', statement: 'Roll back', displayName: 'Dana Ops', kind: 'member' } };

describe('with a valid standing approval', () => {
  it('walks the FULL gate — draft, approve, send — attributed to the human who granted it', async () => {
    const h = harness();
    await expect(bridge(h, FINDING)).resolves.toMatchObject({ posted: true });
    expect(h.drafts).toHaveLength(1);
    // Inside the SAME comms.message.* family as every other outbound message,
    // never a parallel path (T196).
    expect(h.drafts[0]).toMatchObject({ kind: 'bridge-entry', channel: 'C0INC' });
    expect(h.drafts[0].body).toContain('New finding — Dana Ops');
    // ⚠️ THE APPROVAL NAMES THE HUMAN, not the service. A standing approval is
    // what authorizes skipping the per-message click; the record must still say
    // who authorized it — exactly what `sendEscalationPage` does.
    expect(h.approvals[0]?.[2]).toBe(APPROVER);
    expect(h.sends[0]?.[2]).toBe(APPROVER);
    expect(h.appended.at(-1)).toMatchObject({
      type: 'chat.bridge.entry',
      payload: { outcome: 'sent', standingApprovalVersion: chatBridgeVersionOf(CONFIG) },
    });
  });

  it('puts a vote affordance ONLY on a proposal, and only when inbound votes are on', async () => {
    const withVotes = harness();
    await bridge(withVotes, PROPOSAL);
    expect(withVotes.drafts[0].actions).toEqual([
      { id: 'landfall-vote:support', label: 'Support', value: 'p-1', style: 'primary' },
      { id: 'landfall-vote:oppose', label: 'Oppose', value: 'p-1', style: 'danger' },
    ]);

    // A finding is not votable.
    const finding = harness();
    await bridge(finding, FINDING);
    expect(finding.drafts[0].actions).toBeUndefined();

    // ⚠️ AND AN OUTPUT-ONLY BRIDGE GETS NO BUTTONS. Buttons whose click the
    // inbound route would refuse are worse than none: the voter believes they
    // voted. The binding's own `inboundVotesEnabled` is the gate, and it is part
    // of the hashed configuration.
    const outputOnly = harness({
      binding: binding({
        inboundVotesEnabled: false,
        approvedVersion: chatBridgeVersionOf({ ...CONFIG, inboundVotesEnabled: false }),
      }),
    });
    await bridge(outputOnly, PROPOSAL);
    expect(outputOnly.drafts[0].actions).toBeUndefined();
  });
});

describe('without a valid standing approval — Principle V', () => {
  it('DRAFTS and stops; nothing is approved and nothing is sent', async () => {
    const h = harness({ binding: binding({ approvedVersion: undefined, approvedByUserId: undefined }) });
    await expect(bridge(h, FINDING)).resolves.toMatchObject({ posted: false, reason: 'no-approval' });
    expect(h.drafts).toHaveLength(1); // the draft exists — it is the record
    expect(h.approvals).toEqual([]);
    expect(h.sends).toEqual([]);
    expect(h.appended.at(-1)).toMatchObject({
      type: 'chat.bridge.entry',
      payload: { outcome: 'drafted-awaiting-approval', reason: 'no-approval' },
    });
  });

  it('an EDITED configuration invalidates the grant structurally — no flag to forget', async () => {
    // The approval was granted for #C0INC; the binding now points at #C0OTHER.
    // Nothing was explicitly revoked, and nothing needs to have been: the
    // version no longer matches the configuration, so the bridge falls back to
    // drafting. This is the whole reason the version is a CONTENT HASH.
    const stale = binding({ channelRef: 'C0OTHER', approvedVersion: chatBridgeVersionOf(CONFIG) });
    const h = harness({ binding: stale });
    await expect(bridge(h, FINDING)).resolves.toMatchObject({ reason: 'approval-version-mismatch' });
    expect(h.sends).toEqual([]);
  });
});

describe('default posture and containment (US8 scenario 3 / FR-054)', () => {
  it('with real egress OFF, records a dry-run preview and calls no adapter', async () => {
    const h = harness({ realEgress: false });
    await expect(bridge(h, FINDING)).resolves.toMatchObject({ posted: true, reason: 'simulated' });
    expect(h.drafts).toEqual([]);
    expect(h.appended.at(-1)).toMatchObject({ type: 'chat.bridge.entry', payload: { egressMode: 'simulated' } });
  });

  it('no binding → the bridge does nothing at all, silently and cheaply', async () => {
    const h = harness({ binding: null });
    await expect(bridge(h, FINDING)).resolves.toEqual({ posted: false, reason: 'no-binding' });
    expect(h.appended).toEqual([]);
    expect(h.drafts).toEqual([]);
  });

  it('an event outside the allow-list produces nothing (loop safety)', async () => {
    const h = harness();
    await expect(bridge(h, { seq: 7, type: 'chat.bridge.entry', payload: {} })).resolves.toEqual({
      posted: false,
      reason: 'not-bridgeable',
    });
    expect(h.appended).toEqual([]);
  });
});

describe('at-most-once and freeze-on-close', () => {
  it('is keyed on the SOURCE EVENT’s seq, not on the rendered text', async () => {
    const already = harness({
      timeline: [{ seq: 9, type: 'chat.bridge.entry', payload: { sourceSeq: 5, hash: 'bdead' } }],
    });
    await expect(bridge(already, FINDING)).resolves.toEqual({ posted: false, reason: 'already-bridged' });

    // ⚠️ AND TWO DIFFERENT EVENTS THAT RENDER IDENTICALLY BOTH POST. A content
    // hash would silently swallow the second — a LOST entry, not a saved
    // duplicate. Two people reporting the same symptom minutes apart is a real
    // and ordinary thing.
    const sameText = harness({
      timeline: [{ seq: 9, type: 'chat.bridge.entry', payload: { sourceSeq: 4, hash: 'whatever' } }],
    });
    await expect(bridge(sameText, FINDING)).resolves.toMatchObject({ posted: true });
  });

  it('freezes once the incident is closed — EXCEPT for the closing entry itself', async () => {
    const closed = harness({ open: false });
    await expect(bridge(closed, FINDING)).resolves.toEqual({ posted: false, reason: 'frozen' });

    // A bridge that froze BEFORE posting "resolved" would leave a channel whose
    // last word is an open investigation, which is freeze-on-close failing in
    // the direction it exists to prevent.
    const resolving = harness({ open: false });
    await expect(
      bridge(resolving, { seq: 8, type: 'incident.resolved', payload: { kind: 'system', summary: 'origin rolled back' } }),
    ).resolves.toMatchObject({ posted: true });
  });
});
