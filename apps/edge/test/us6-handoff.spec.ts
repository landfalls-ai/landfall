// us6-handoff.spec.ts — US6 AS5 / FR-039, NARROWED (Landfall Edge T169;
// `contracts/acp-extension.md` §7, plan.md correction 3).
//
// ⚠️ THE SPEC ASSUMED A CAPABILITY THAT DOES NOT EXIST, AND THE ADAPTER
// ADVERTISES A FIELD THAT MAKES IT LOOK LIKE IT DOES. Every target adapter
// advertises `loadSession: true` (5/5, T002). But the Claude adapter's resume
// path passes `resume: params.sessionId` straight into the SDK, which resolves
// against *THAT MACHINE'S* local transcript store via a locally-spawned binary.
// There is no wire format for moving a session to another laptop and no stable
// network transport to reach the first one.
//
// So `loadSession` is not evidence a cross-machine handoff will work; it is
// evidence of the opposite kind — the call SUCCEEDS locally and finds nothing.
// That is why the machine comparison is made FIRST, before the capability is
// even read, and why this file asserts that ordering directly.
//
// ⚠️ RECONSTRUCTION IS NOT A DEGRADED RESUME. It is the correct mechanism, and
// it is better than a moved session would be: the timeline is the authoritative
// record (FR-001, A7), so what the incoming investigator receives is what the
// ROOM knows — not what one laptop's transcript happened to contain, which would
// carry the outgoing investigator's private local context onto somebody else's
// machine.
import type { IncidentDelivery } from '@landfall/contracts';

import { buildHandoffContext, decideHandoff } from '../src/daemon/acp/handoff';
import { CONTEXT_FRAMING } from '../src/daemon/acp/context-block';

function delivery(seq: number, text: string): IncidentDelivery {
  return {
    seq,
    tier: 'available-on-read',
    trigger: 'exclusionary',
    ruleId: 'peer-finding',
    attribution: { displayName: 'Dana R.', actorKind: 'member' },
    entry: { type: 'note', text },
  } as IncidentDelivery;
}

describe('T169 — which mechanism a handoff uses', () => {
  it('same machine + loadSession → a genuine ACP resume', () => {
    const decision = decideHandoff({ fromMachineId: 'm1', toMachineId: 'm1', loadSession: true });
    expect(decision.mode).toBe('session-load');
  });

  it('DIFFERENT machines → timeline reconstruction, even when loadSession is advertised', () => {
    // ⚠️ THE ORDERING IS THE ASSERTION. `loadSession: true` here is the case that
    // would fool a design that read the capability first — five of five adapters
    // advertise it, and on a different machine every one of them resolves
    // against a transcript store that does not contain the session.
    const decision = decideHandoff({ fromMachineId: 'm1', toMachineId: 'm2', loadSession: true });
    expect(decision.mode).toBe('timeline-reconstruction');
    expect(decision.reason).toContain('cannot be moved between machines');
  });

  it('same machine WITHOUT loadSession → reconstruction too', () => {
    const decision = decideHandoff({ fromMachineId: 'm1', toMachineId: 'm1', loadSession: false });
    expect(decision.mode).toBe('timeline-reconstruction');
    expect(decision.reason).toContain('does not advertise loadSession');
  });
});

describe('T169 — the reconstructed context', () => {
  const entries = [
    delivery(4810, 'CloudFront 5xx started at 14:02'),
    delivery(4815, 'origin health checks are green'),
    delivery(4819, 'origin rollback ruled out — 5xx predates the deploy by 11 minutes'),
  ];

  it('uses the SAME framing and attribution rules as an ordinary context block', () => {
    // The failure they prevent is unchanged, and a handoff is when the WHOLE of
    // somebody else's work arrives at once — the worst moment for an agent to
    // lose track of whose finding is whose.
    const context = buildHandoffContext({ incidentId: 'inc-1', entries });
    expect(context.text.startsWith(CONTEXT_FRAMING)).toBe(true);
    expect(context.text).toContain('Dana R. (member)');
    expect(context.text).toContain('[seq 4819]');
  });

  it('says the context was REBUILT, not copied from the previous machine', () => {
    const context = buildHandoffContext({
      incidentId: 'inc-1',
      entries,
      outgoingDisplayName: 'Dana R.',
      incomingDisplayName: 'Sam T.',
    });
    expect(context.text).toContain('Shift hand-off from Dana R. to Sam T.');
    expect(context.text).toContain('rebuilt from the war room timeline, not copied from the previous machine');
  });

  it('carries line claims as READ-ONLY, and says ownership does NOT transfer', () => {
    // ⚠️ FR-039: ownership transfers ONLY on explicit confirmation by the
    // incoming investigator, NEVER implicitly with the session. A handoff that
    // moved claims automatically would silently make somebody the owner of work
    // they have not read, and FR-029's arbitration would then show a holder who
    // never claimed anything.
    const context = buildHandoffContext({
      incidentId: 'inc-1',
      entries,
      lineClaims: [{ label: 'cloudfront/origin', holderDisplayName: 'Dana R.' }],
    });
    expect(context.text).toContain('ownership does NOT transfer with this hand-off');
    expect(context.text).toContain('cloudfront/origin — held by Dana R.');
  });

  it('carries the MOST RECENT entries, in seq order, and says how many it left behind', () => {
    const many = Array.from({ length: 30 }, (_, i) => delivery(i, `entry ${i}`));
    const context = buildHandoffContext({ incidentId: 'inc-1', entries: many, maxEntries: 5 });
    expect(context.entriesCarried).toBe(5);
    expect(context.entriesDeferred).toBe(25);
    // A handoff is about what is happening NOW.
    expect(context.text).toContain('[seq 29]');
    expect(context.text).not.toContain('[seq 24]');
    // ⚠️ AND IT SAYS SO. A handoff that arrived thin has to be VISIBLE rather
    // than assumed complete — otherwise the incoming investigator reads silence
    // as "that is everything".
    expect(context.text).toContain('25 earlier entries are in the Landfall panel');
  });

  it('drops an unattributed entry rather than handing it over unattributed', () => {
    const bad = { ...delivery(1, 'mystery'), attribution: undefined } as unknown as IncidentDelivery;
    const context = buildHandoffContext({ incidentId: 'inc-1', entries: [bad, ...entries] });
    expect(context.text).not.toContain('mystery');
    expect(context.entriesCarried).toBe(3);
  });

  it('produces a stable, attributable uri for the reconstructed block', () => {
    const context = buildHandoffContext({ incidentId: 'inc-1', entries });
    expect(context.uri).toBe('landfall://incident/inc-1/context?asOfSeq=4819');
  });
});
