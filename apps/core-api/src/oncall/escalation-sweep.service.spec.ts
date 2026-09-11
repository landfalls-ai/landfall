// escalation-sweep.service.spec.ts (epic #640, story #645, senior design
// review M1/S1/S2) — `EscalationSweepService.sweepIncident`, in isolation,
// with fully mocked `IncidentsService`/`OnCallService`. Same pattern
// `oncall-handoff-sweep.service.spec.ts` already established for this class
// of periodic-sweep test: call the PRIVATE `sweepIncident` directly (cast to
// unknown) rather than exercising the Testcontainers-only `sweepTenant`
// discovery path.
//
// THE HEADLINE TEST HERE is the M1 regression (below): an incident escalates
// once on the org's default chain, a human confirms a category mid-round
// whose mapped policy is a DIFFERENT chain, and the NEXT escalation attempt
// must page that chain's OWN level 1 — never skip to level 2, never report
// chain-exhausted. This is the exact critical finding the senior design
// review caught in the original plan.
import {
  ONCALL_EVENT_TYPES,
  escalationPagedEvent,
  type EscalationConfig,
  type OnCallEvent,
  type StandingApprovalStatus,
} from '@landfall/oncall';
import type { IncidentsService } from '../incidents/incidents.service';
import type { EscalationConfigService } from './escalation-config.service';
import type { EscalationApprovalService } from './escalation-approval.service';
import { EscalationSweepService } from './escalation-sweep.service';
import { OnCallService } from './oncall.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';

function config(overrides: Partial<EscalationConfig> = {}): EscalationConfig {
  return { timeoutMinutes: 5, fallbackResponders: [], ...overrides };
}

function approved(): StandingApprovalStatus & { history: [] } {
  return { valid: true, version: 'v1', approvedByUserId: 'admin-1', approvedByName: 'Admin', approvedAt: '2026-01-01T00:00:00.000Z', history: [] };
}

/** A page long enough ago that it is guaranteed outstanding past any
 * realistic `timeoutMinutes` used in these tests, regardless of when the
 * test itself runs (no injectable clock in `sweepIncident`). */
const LONG_AGO = new Date(Date.now() - 60 * 60_000).toISOString();
/** A page sent moments ago — never outstanding past a 5-minute timeout. */
const JUST_NOW = new Date().toISOString();

function responder(id: string) {
  return {
    responderId: id,
    displayName: id,
    slackReachable: 'reachable' as const,
    role: 'primary' as const,
    escalationPolicyRef: '',
    provenance: { lookupSeq: 1, query: 'q' },
  };
}

/** Builds the fakes + service, and a helper to call the PRIVATE `sweepIncident`. */
function makeSweep(opts: {
  isOpen?: boolean;
  resolutionSeq?: number;
  roundEvents?: OnCallEvent[];
  resolveCategoryEscalationPolicy?: jest.Mock;
  sendEscalationPage?: jest.Mock;
} = {}) {
  const resolutionSeq = opts.resolutionSeq ?? 5;
  const roundEvents = opts.roundEvents ?? [];

  const incidents = {
    // Deliberately NOT implementing getState: senior design review S2 —
    // sweepIncident must read category/categoryConfirmed from its OWN
    // parameters, never a separate getState() call. If the implementation
    // regresses to calling it, any test that reaches that code path throws
    // "getState is not a function" and fails loudly.
    getTimeline: jest.fn().mockResolvedValue(roundEvents),
    appendSystemEvent: jest.fn().mockResolvedValue(undefined),
  } as unknown as IncidentsService;

  const sendEscalationPage = opts.sendEscalationPage ?? jest.fn().mockResolvedValue({ status: 'sent', messageId: 'm1' });
  const resolveCategoryEscalationPolicy = opts.resolveCategoryEscalationPolicy ?? jest.fn().mockResolvedValue(undefined);
  const oncall = {
    isOpen: jest.fn().mockResolvedValue(opts.isOpen ?? true),
    assembleJoinState: jest.fn().mockResolvedValue({
      resolution: { outcome: 'resolved', responders: [responder('orig-1')], lookupSeq: resolutionSeq, serviceRef: '', query: '', at: '2026-01-01T00:00:00.000Z' },
      joinStates: [{ responderId: 'orig-1', displayName: 'orig-1', role: 'primary', join: 'not-joined', initials: 'O' }],
      sentAtByResponder: new Map([['orig-1', LONG_AGO]]),
    }),
    timeline: jest.fn().mockResolvedValue(roundEvents),
    resolveCategoryEscalationPolicy,
    sendEscalationPage,
  } as unknown as OnCallService;

  const sweep = new EscalationSweepService({} as never, {} as never, incidents, oncall, {} as EscalationConfigService, {} as EscalationApprovalService);

  const callSweepIncident = (category: string | null, categoryConfirmed: boolean, cfg: EscalationConfig, approvalStatus: StandingApprovalStatus) =>
    (
      sweep as unknown as {
        sweepIncident: (slug: string, incidentId: string, category: string | null, categoryConfirmed: boolean, config: EscalationConfig, approvalStatus: StandingApprovalStatus) => Promise<void>;
      }
    ).sweepIncident(SLUG, INCIDENT, category, categoryConfirmed, cfg, approvalStatus);

  return { sweep, incidents, oncall, resolveCategoryEscalationPolicy, sendEscalationPage, callSweepIncident, resolutionSeq };
}

/** An `oncall.escalation.paged` event, shaped exactly like the real builder's
 * output — chain provenance included (required params on the real builder). */
function pagedOnChain(level: number, resolutionSeq: number, chain: { source: string; policyRef?: string; providerId?: string }): OnCallEvent {
  return escalationPagedEvent(resolutionSeq, level, ['someone'], chain.source as never, chain.policyRef ?? '', LONG_AGO, chain.providerId) as unknown as OnCallEvent;
}

describe('EscalationSweepService.sweepIncident — category routing (epic #640, story #645)', () => {
  it('an org with no category mapping behaves byte-identically to before this feature (FR-002)', async () => {
    const { callSweepIncident, resolveCategoryEscalationPolicy, sendEscalationPage } = makeSweep({
      roundEvents: [],
    });
    await callSweepIncident(null, false, config({ fallbackResponders: [{ responderId: 'fallback-1', displayName: 'Fallback' }] }), approved());

    expect(resolveCategoryEscalationPolicy).not.toHaveBeenCalled();
    expect(sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(sendEscalationPage.mock.calls[0][2]).toMatchObject({ chainSource: 'org-fallback', level: 1 });
  });

  it('a category with categoryConfirmed=false is treated exactly like unclassified (FR-006) — resolveCategoryEscalationPolicy never called', async () => {
    const { callSweepIncident, resolveCategoryEscalationPolicy } = makeSweep({ roundEvents: [] });
    await callSweepIncident('security', false, config({ fallbackResponders: [{ responderId: 'f1', displayName: 'F' }] }), approved());
    expect(resolveCategoryEscalationPolicy).not.toHaveBeenCalled();
  });

  it('S1: resolveCategoryEscalationPolicy is called only AFTER the outstanding-timeout gate — never when nothing is outstanding', async () => {
    const { sweep, oncall, resolveCategoryEscalationPolicy, callSweepIncident } = makeSweep({ roundEvents: [] });
    // Override: the original page was sent moments ago — never outstanding past a 5-minute timeout.
    (oncall.assembleJoinState as jest.Mock).mockResolvedValue({
      resolution: { outcome: 'resolved', responders: [responder('orig-1')], lookupSeq: 5, serviceRef: '', query: '', at: '2026-01-01T00:00:00.000Z' },
      joinStates: [{ responderId: 'orig-1', displayName: 'orig-1', role: 'primary', join: 'not-joined', initials: 'O' }],
      sentAtByResponder: new Map([['orig-1', JUST_NOW]]),
    });
    void sweep;
    await callSweepIncident('security', true, config(), approved());
    expect(resolveCategoryEscalationPolicy).not.toHaveBeenCalled();
  });

  it('a resolved category policy routes the page to it, not the org-fallback chain (SC-002)', async () => {
    const { callSweepIncident, sendEscalationPage } = makeSweep({
      roundEvents: [],
      resolveCategoryEscalationPolicy: jest.fn().mockResolvedValue({
        policyRef: 'PSEC001',
        providerId: 'pagerduty',
        levels: [{ level: 1, responders: [responder('security-primary')] }],
      }),
    });
    await callSweepIncident('security', true, config({ fallbackResponders: [{ responderId: 'fallback-1', displayName: 'F' }] }), approved());

    expect(sendEscalationPage).toHaveBeenCalledTimes(1);
    const args = sendEscalationPage.mock.calls[0][2];
    expect(args).toMatchObject({ chainSource: 'provider-policy', policyRef: 'PSEC001', level: 1 });
    expect(args.responder.responderId).toBe('security-primary');
  });

  it('a category with no configured mapping falls back to the org default chain, a page still goes out (FR-007/SC-003)', async () => {
    const { callSweepIncident, sendEscalationPage } = makeSweep({ roundEvents: [] });
    await callSweepIncident('billing', true, config({ fallbackResponders: [{ responderId: 'fallback-1', displayName: 'F' }] }), approved());
    expect(sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(sendEscalationPage.mock.calls[0][2]).toMatchObject({ chainSource: 'org-fallback' });
  });

  it('a resolveCategoryEscalationPolicy failure degrades to "no mapping" for this tick, a page still goes out (research.md R5)', async () => {
    const { callSweepIncident, sendEscalationPage } = makeSweep({
      roundEvents: [],
      resolveCategoryEscalationPolicy: jest.fn().mockRejectedValue(new Error('pagerduty transient error')),
    });
    await callSweepIncident('security', true, config({ fallbackResponders: [{ responderId: 'fallback-1', displayName: 'F' }] }), approved());
    expect(sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(sendEscalationPage.mock.calls[0][2]).toMatchObject({ chainSource: 'org-fallback' });
  });

  // THE M1 REGRESSION TEST (senior design review, research.md R0). Reproduces
  // the review's exact critical finding end-to-end through the real
  // `EscalationSweepService`: an incident escalates once on the DEFAULT chain
  // (level 1 paged, same paging round), a human then confirms 'security',
  // which maps to a DIFFERENT policy. The NEXT escalation attempt must target
  // the security chain's OWN level 1 — never skip to level 2 (the default
  // chain's next level), and never report chain-exhausted.
  it('a category confirmed mid-round, switching to a DIFFERENT policy chain: the next page targets that chain\'s OWN level 1 responder (senior design review M1)', async () => {
    const RESOLUTION_SEQ = 42;
    // The default (org-fallback) chain already escalated once: level 1 paged,
    // long enough ago to be outstanding past any configured timeout.
    const roundEvents = [pagedOnChain(1, RESOLUTION_SEQ, { source: 'org-fallback' })];

    const { callSweepIncident, sendEscalationPage, oncall } = makeSweep({
      resolutionSeq: RESOLUTION_SEQ,
      roundEvents,
      resolveCategoryEscalationPolicy: jest.fn().mockResolvedValue({
        policyRef: 'PSEC001',
        providerId: 'pagerduty',
        levels: [{ level: 1, responders: [responder('security-primary')] }, { level: 2, responders: [responder('security-secondary')] }],
      }),
    });
    // The "someone already escalated" branch reads the LAST paged event for
    // the current level from `oncall.timeline()` (not `roundEvents` directly)
    // — already wired via makeSweep's `roundEvents` option, restated here for
    // clarity that this is deliberate, not incidental.
    void oncall;

    await callSweepIncident('security', true, config({ fallbackResponders: [{ responderId: 'fallback-1', displayName: 'F' }] }), approved());

    // MUST send exactly one page: to the security chain's LEVEL 1 responder.
    expect(sendEscalationPage).toHaveBeenCalledTimes(1);
    const args = sendEscalationPage.mock.calls[0][2];
    expect(args.chainSource).toBe('provider-policy');
    expect(args.policyRef).toBe('PSEC001');
    expect(args.level).toBe(1); // NOT 2 — the bug would have skipped straight here
    expect(args.responder.responderId).toBe('security-primary'); // NOT security-secondary
  });

  it('the OTHER M1 failure mode: a security chain with FEWER levels than the default chain\'s attempted count would report chain-exhausted without the fix — proven NOT to happen', async () => {
    const RESOLUTION_SEQ = 43;
    // Default chain already escalated TWICE (levels 1 and 2).
    const roundEvents = [
      pagedOnChain(1, RESOLUTION_SEQ, { source: 'org-fallback' }),
      pagedOnChain(2, RESOLUTION_SEQ, { source: 'org-fallback' }),
    ];
    const { callSweepIncident, sendEscalationPage, incidents } = makeSweep({
      resolutionSeq: RESOLUTION_SEQ,
      roundEvents,
      resolveCategoryEscalationPolicy: jest.fn().mockResolvedValue({
        policyRef: 'PSEC002',
        providerId: 'pagerduty',
        levels: [{ level: 1, responders: [responder('security-only')] }], // only ONE level
      }),
    });

    await callSweepIncident('security', true, config({ fallbackResponders: [{ responderId: 'fallback-1', displayName: 'F' }] }), approved());

    // Must page the security chain's level 1 — NOT report chain-exhausted.
    expect(sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(sendEscalationPage.mock.calls[0][2]).toMatchObject({ level: 1, policyRef: 'PSEC002' });
    expect((incidents.appendSystemEvent as jest.Mock).mock.calls.some((c) => (c[2] as { type?: string })?.type === ONCALL_EVENT_TYPES.escalationExhausted)).toBe(false);
  });
});
