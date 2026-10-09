// comms.spec.ts — feature-009 gate. Status-update drafting + the egress gate:
// nothing sends without a human approval bound to the current version; at most
// once; no-adapter rejected; simulation adapter only.

import {
  approvedEvent,
  buildMilestoneMessage,
  buildStatusUpdate,
  canSend,
  draftedEvent,
  reduceMessage,
  selectAdapter,
  sentEvent,
  SimulationCommsAdapter,
  versionOf,
  type CommsEvent,
} from '../src';

const ID = 'msg-1';
const CHANNEL = '#incidents';
const BODY = '[SEV-2] We are mitigating a CloudFront 5xx spike.';
const T0 = Date.parse('2026-07-23T12:00:00Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const adapters = [new SimulationCommsAdapter()];
const hasAdapter = (channel: string) => selectAdapter(adapters, channel) !== undefined;

function ev(built: { type: string; payload: Record<string, unknown> }, actorType: 'human' | 'system' = 'system'): CommsEvent {
  return { type: built.type, actorType, payload: built.payload };
}

describe('comms status-update draft (feature 009)', () => {
  it('US1/SC-001: includes severity, impact, status, next-update; sends nothing', () => {
    const d = buildStatusUpdate({ severity: 'SEV-2', impact: 'Checkout is degraded.', status: 'mitigating', entity: 'web-edge', nextUpdateMins: 30 });
    expect(d.severity).toBe('SEV-2');
    expect(d.impact).toContain('Checkout');
    // 2026-09-28: the status reads in the status-page vocabulary; a room that
    // is mitigating has identified the problem.
    expect(d.status).toBe('identified');
    expect(d.text).toContain('30 minutes');
    expect(d.text).toContain('web-edge');
  });

  it('milestone messages format known + unknown milestones', () => {
    expect(buildMilestoneMessage('resolved', 'All clear.')).toContain('resolved');
    expect(buildMilestoneMessage('custom-thing', 'x')).toContain('custom-thing');
  });
});

describe('comms egress gate (feature 009, Constitution V)', () => {
  it('INV-1: cannot send without approval', () => {
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0)))];
    const d = canSend(reduceMessage(ID, events), hasAdapter(CHANNEL));
    expect(d.ok).toBe(false);
    expect(d.reason).toBe('not-approved');
  });

  it('happy path: human approval of current version → sendable', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, v, 'user-a', iso(1000)), 'human')];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).ok).toBe(true);
  });

  it('INV-2: an agent (system) approval does not authorize a send', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, v, 'agent', iso(1000)), 'system')];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).reason).toBe('approver-not-human');
  });

  it('version binding: editing the message after approval invalidates it', () => {
    const staleV = versionOf(CHANNEL, 'a different message');
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, staleV, 'user-a', iso(1000)), 'human')];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).reason).toBe('version-mismatch');
  });

  it('INV-3: at most once', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [
      ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))),
      ev(approvedEvent(ID, v, 'user-a', iso(1000)), 'human'),
      ev(sentEvent(ID, v, CHANNEL, { ok: true, simulated: true, output: 'ok' }, 'user-a', iso(2000))),
    ];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).reason).toBe('already-sent');
  });

  it('INV-4: no adapter → rejected', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, v, 'user-a', iso(1000)), 'human')];
    expect(canSend(reduceMessage(ID, events), false).reason).toBe('no-adapter');
  });

  it('INV-5: the simulation adapter labels simulated, sends nothing real', async () => {
    const r = await new SimulationCommsAdapter().send({ channel: CHANNEL, body: BODY }, { tenantId: 't', incidentId: 'i', sentBy: 'user-a' });
    expect(r.simulated).toBe(true);
    expect(r.output).toContain('[simulated]');
  });
});
