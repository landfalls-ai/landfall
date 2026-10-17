// escalation-sweep.routed.spec.ts — specs/20261017-oncall-routing-autopage
// (T010, review 3, 9, 10): an incident whose routing decision paged follows the
// ROUTED policy in both sweep paths, under the auto-page approval, and stops
// when the off switch is set. A chain with no routing decision is unchanged
// (the native and PagerDuty sweep specs, untouched, keep proving that).
import {
  buildEscalationChain,
  escalationPagedEvent,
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
const SEQ = 7;
const NOW = Date.parse('2026-10-14T03:30:00.000Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function responder(id: string, policy = 'p-routed'): OnCallResponder {
  return { responderId: id, displayName: id, slackReachable: 'unmatched', role: 'other', escalationPolicyRef: policy, provenance: { lookupSeq: -1, query: 'q' } };
}

const routedLevels: EscalationLevel[] = [
  { level: 1, responders: [responder('ravi')], waitMinutes: 5 },
  { level: 2, responders: [responder('mia')], waitMinutes: 10 },
];
const nativeRoutedChain = buildEscalationChain({ policyRef: 'p-routed', providerId: 'native', policyLevels: routedLevels, stableLevels: true });
const defaultChain = buildEscalationChain({
  policyRef: 'p-default',
  providerId: 'native',
  policyLevels: [{ level: 1, responders: [responder('dana', 'p-default')], waitMinutes: 5 }, { level: 2, responders: [responder('omar', 'p-default')], waitMinutes: 5 }],
  stableLevels: true,
});
const pdRoutedChain = buildEscalationChain({ policyRef: 'PROUTED', providerId: 'pagerduty', policyLevels: [{ level: 1, responders: [responder('ravi', 'PROUTED')] }, { level: 2, responders: [responder('mia', 'PROUTED')] }] });

const config = (): EscalationConfig => ({ timeoutMinutes: 30, fallbackResponders: [{ responderId: 'fallback', displayName: 'Fallback' }] });
const noStanding = (): StandingApprovalStatus => ({ valid: false, reason: 'no-approval' });
const valid = { valid: true as const, approvedByUserId: 'admin-1', rulesVersion: 'rv-1', decidedAt: ago(100), enabled: true };

function makeSweep(events: OnCallEvent[]) {
  let tl = [...events];
  const appendSystemEvent = jest.fn(async (_s: string, _i: string, ev: { type: string; payload: Record<string, unknown> }) => {
    tl = [...tl, { type: ev.type, payload: ev.payload }];
  });
  const incidents = { getTimeline: jest.fn(async () => tl), appendSystemEvent } as unknown as IncidentsService;
  const sendEscalationPage = jest.fn().mockResolvedValue({ status: 'sent', messageId: 'm' });
  const resolveCategoryEscalationPolicy = jest.fn().mockResolvedValue(undefined);
  const oncall = {
    isOpen: jest.fn().mockResolvedValue(true),
    assembleJoinState: jest.fn().mockResolvedValue({
      resolution: { outcome: 'resolved', responders: [responder('ravi')], lookupSeq: SEQ, serviceRef: 'p-routed', query: 'routing:d1', at: ago(20) },
      joinStates: [{ responderId: 'ravi', displayName: 'ravi', role: 'other', join: 'not-joined', initials: 'R' }],
      sentAtByResponder: new Map([['ravi', ago(6)]]),
    }),
    timeline: jest.fn(async () => tl),
    resolveCategoryEscalationPolicy,
    withReachability: jest.fn(async (_s: string, rs: OnCallResponder[]) => rs),
    sendEscalationPage,
  } as unknown as OnCallService;
  const sweep = new EscalationSweepService({} as never, {} as never, incidents, oncall, {} as EscalationConfigService, {} as EscalationApprovalService);
  const call = sweep as unknown as {
    sweepNativeIncident: (...a: unknown[]) => Promise<void>;
    sweepIncident: (...a: unknown[]) => Promise<void>;
  };
  return { call, sendEscalationPage, appendSystemEvent, resolveCategoryEscalationPolicy, events: () => tl };
}

const autoPaged = (chain: { policyRef: string; providerId?: string }, level: number, minAgo: number) =>
  escalationPagedEvent(SEQ, level, ['ravi'], 'provider-policy', chain.policyRef, ago(minAgo), chain.providerId) as unknown as OnCallEvent;

describe('routed chain in the native sweep (review 3, 9)', () => {
  it('escalates step 1 to step 2 of the ROUTED policy under the auto-page approval, not the default policy', async () => {
    const s = makeSweep([autoPaged(nativeRoutedChain, 1, 6)]);
    await s.call.sweepNativeIncident(SLUG, INCIDENT, 'infra', true, config(), noStanding(), { nowMs: NOW, chain: defaultChain }, { chain: nativeRoutedChain, authority: valid });
    expect(s.sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(s.sendEscalationPage.mock.calls[0][2]).toMatchObject({
      level: 2,
      responder: expect.objectContaining({ responderId: 'mia' }),
      chainSource: 'provider-policy',
      policyRef: 'p-routed',
      providerId: 'native',
      approvedByUserId: 'admin-1',
      routing: { rulesVersion: 'rv-1' },
    });
    // The routed tier is above the category: a confirmed category is never read.
    expect(s.resolveCategoryEscalationPolicy).not.toHaveBeenCalled();
  });

  it("waits the routed step's own wait first", async () => {
    const s = makeSweep([autoPaged(nativeRoutedChain, 1, 4)]);
    await s.call.sweepNativeIncident(SLUG, INCIDENT, null, false, config(), noStanding(), { nowMs: NOW, chain: defaultChain }, { chain: nativeRoutedChain, authority: valid });
    expect(s.sendEscalationPage).not.toHaveBeenCalled();
  });

  it('an invalid auto-page approval refuses, once, and pages nobody', async () => {
    const s = makeSweep([autoPaged(nativeRoutedChain, 1, 6)]);
    const invalid = { valid: false as const, reason: 'approval-version-mismatch' as const, rulesVersion: 'rv-2', enabled: true };
    const run = () => s.call.sweepNativeIncident(SLUG, INCIDENT, null, false, config(), noStanding(), { nowMs: NOW, chain: defaultChain }, { chain: nativeRoutedChain, authority: invalid });
    await run();
    await run();
    expect(s.sendEscalationPage).not.toHaveBeenCalled();
    const refused = s.events().filter((e) => e.type === 'oncall.escalation.refused');
    expect(refused).toHaveLength(1);
    expect(refused[0].payload).toMatchObject({ resolutionSeq: SEQ, reason: 'approval-version-mismatch' });
  });

  it('AUTO_PAGE_ENABLED=false stops a routed chain entirely', async () => {
    const s = makeSweep([autoPaged(nativeRoutedChain, 1, 60)]);
    await s.call.sweepNativeIncident(SLUG, INCIDENT, null, false, config(), noStanding(), { nowMs: NOW, chain: defaultChain }, { chain: nativeRoutedChain, authority: { ...valid, enabled: false } });
    expect(s.sendEscalationPage).not.toHaveBeenCalled();
    expect(s.appendSystemEvent).not.toHaveBeenCalled();
  });
});

describe('routed chain in the PagerDuty-sourced sweep (review 9)', () => {
  it('escalates along the routed PagerDuty policy, paged by Landfall under the auto-page approval', async () => {
    const s = makeSweep([autoPaged(pdRoutedChain, 1, 31)]);
    await s.call.sweepIncident(SLUG, INCIDENT, null, false, config(), noStanding(), { chain: pdRoutedChain, authority: valid });
    expect(s.sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(s.sendEscalationPage.mock.calls[0][2]).toMatchObject({ level: 2, policyRef: 'PROUTED', providerId: 'pagerduty', routing: { rulesVersion: 'rv-1' } });
  });

  it('the off switch stops it, and the 056 standing approval is never what authorizes it', async () => {
    const off = makeSweep([autoPaged(pdRoutedChain, 1, 31)]);
    await off.call.sweepIncident(SLUG, INCIDENT, null, false, config(), { valid: true, version: 'v', approvedByUserId: 'x', approvedByName: 'X', approvedAt: ago(1) }, { chain: pdRoutedChain, authority: { ...valid, enabled: false } });
    expect(off.sendEscalationPage).not.toHaveBeenCalled();
  });

  it('without a routing decision the call is exactly the pre-routing one', async () => {
    const a = makeSweep([autoPaged({ policyRef: '' }, 1, 31)]);
    const b = makeSweep([autoPaged({ policyRef: '' }, 1, 31)]);
    const standing: StandingApprovalStatus = { valid: true, version: 'v1', approvedByUserId: 'admin', approvedByName: 'Admin', approvedAt: ago(100) };
    await a.call.sweepIncident(SLUG, INCIDENT, null, false, config(), standing);
    await b.call.sweepIncident(SLUG, INCIDENT, null, false, config(), standing, undefined);
    expect(b.sendEscalationPage.mock.calls).toEqual(a.sendEscalationPage.mock.calls);
    expect(a.sendEscalationPage.mock.calls[0][2]).not.toHaveProperty('routing');
    expect(a.sendEscalationPage.mock.calls[0][2]).toMatchObject({ chainSource: 'org-fallback', standingApprovalVersion: 'v1' });
  });
});
