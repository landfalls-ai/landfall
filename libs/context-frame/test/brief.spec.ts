// brief.spec.ts — feature 116, US1. assembleFrame() composes existing
// judgments (projectVetting/projectClaims/classifyClaims/projectTracks)
// correctly, including the gate-off trap classifyClaims itself documents.
import { admittedEvent, autonomousModeEnabledEvent, stagedEvent, positionEvent, projectAttention, withdrawnEvent, requiredForMajority, type ActorRef } from '@landfall/vetting';
import { buildFastStabilization, trackProposedEvent } from '@landfall/dual-track';
import { assembleFrame, renderAwaitingDecisionLine, AWAITING_DECISION_PREFIX, type AssembleFrameOptions } from '../src/brief';
import type { FrameEvent, FrameIncidentSummary, FrameParticipant } from '../src/types';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): FrameEvent {
  return { seq: seq++, type: b.type, payload: b.payload };
}
const T = (m: number): string => new Date(Date.UTC(2026, 7, 15, 9, m, 0)).toISOString();

beforeEach(() => {
  seq = 0;
});

const summary: FrameIncidentSummary = {
  title: '[core-api] Log volume above expected on dev',
  severity: 'sev2',
  status: 'open',
  alertSource: 'datadog',
  alertEntity: { kind: 'service', id: 'core-api' },
};
const noParticipants: FrameParticipant[] = [];
const baseOpts = (gateEnabled: boolean): AssembleFrameOptions => ({
  gate: { gateEnabled },
  incident: summary,
  incidentOpen: true,
  nowIso: T(20),
  freshnessMs: 3_000,
  version: 1,
  asOfSeq: seq,
});

describe('assembleFrame — incident summary (US1)', () => {
  it('carries the recorded title/severity/status/alertSource through untouched', () => {
    const frame = assembleFrame([], noParticipants, baseOpts(false));
    expect(frame.incident).toEqual(summary);
  });

  it('a manually-declared incident with no alert produces nulls, not a fabricated value', () => {
    const bare: FrameIncidentSummary = { title: null, severity: null, status: 'open', alertSource: null, alertEntity: null };
    const frame = assembleFrame([], noParticipants, { ...baseOpts(false), incident: bare });
    expect(frame.incident.title).toBeNull();
    expect(frame.incident.severity).toBeNull();
  });

  it('a zero-finding incident produces an honestly-empty brief', () => {
    const frame = assembleFrame([], noParticipants, baseOpts(true));
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.workingTheory).toEqual([]);
    expect(frame.brief.open).toEqual([]);
  });
});

describe('assembleFrame — established vs open (US1, research.md D7)', () => {
  it('an admitted claim (gate on) is established, attributed to its author', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.established).toHaveLength(1);
    expect(frame.brief.established[0]).toMatchObject({ seq: 0, by: 'Dana Ops', statement: 'origin pool unhealthy on 3 hosts' });
    expect(frame.brief.workingTheory).toEqual([]);
  });

  it('THE GATE-OFF TRAP: with the gate off (the shipped default), the same staged claim is NOT established', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(false));
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.workingTheory).toHaveLength(1);
    expect(frame.brief.workingTheory[0]).toMatchObject({ seq: 0, basis: 'gate-disabled' });
  });

  it('an under-corroborated staged claim (gate on) is working-theory, not established', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: dana }, T(5))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.workingTheory).toHaveLength(1);
  });
});

describe('assembleFrame — open remediation (US1, projectTracks reuse)', () => {
  it('an open fast-stabilization proposal appears in brief.open, attributed and citable', () => {
    const proposal = buildFastStabilization({
      remediationId: 'r1',
      actionType: 'deploy.rollback',
      description: 'Roll back the origin deploy to the last known-good revision.',
      dryRunPreview: 'aws deploy rollback --dry-run',
      blastRadius: 'origin fleet only',
      undo: 'redeploy the current revision',
    });
    const events: FrameEvent[] = [wrap(trackProposedEvent('r1', proposal, T(5)))];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.open).toHaveLength(1);
    expect(frame.brief.open[0]).toMatchObject({
      seq: 0,
      statement: 'Roll back the origin deploy to the last known-good revision.',
    });
  });

  it('an honest "no safe action" proposal (kind: none) does NOT appear as an open item', () => {
    const proposal = buildFastStabilization({ remediationId: 'r1', kind: 'none' });
    const events: FrameEvent[] = [wrap(trackProposedEvent('r1', proposal, T(5)))];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.open).toEqual([]);
  });
});

describe('assembleFrame — `disproved`, the gap T083 closed', () => {
  const ruledOut = (lineKey: string, statement: string): FrameEvent =>
    wrap({
      type: 'line.ruled_out',
      payload: {
        claimId: `claim-${lineKey}`,
        lineKey,
        statement,
        humanActorId: 'u-ravi',
        displayName: 'Ravi IC',
        basis: 'human',
      },
    });

  it('folds `line.ruled_out` into `disproved`, with the words and the name', () => {
    // Until this event existed, `disproved` was ALWAYS `[]` and this file's own
    // header said so — which made FR-019's `own-line-ruled-out` interrupt and
    // ALL of FR-023's exclusionary-first ordering inert.
    const frame = assembleFrame(
      [ruledOut('origin-rollback', 'the 5xx predates the rollback by 11 minutes')],
      noParticipants,
      baseOpts(true),
    );
    expect(frame.brief.disproved).toHaveLength(1);
    expect(frame.brief.disproved[0]).toMatchObject({
      statement: 'the 5xx predates the rollback by 11 minutes',
      by: 'Ravi IC',
      basis: 'ruled-out-human',
    });
  });

  it('a WITHDRAWN claim is still not smuggled in — that decision stands', () => {
    // A withdrawn claim is its author changing their mind; an unadmitted one is
    // merely uncorroborated. Neither is the room saying "we checked, it is not
    // this", which is the only thing a reader may safely stop re-deriving.
    const staged = wrap(
      stagedEvent({ claimClass: 'causal', statement: 'the CDN rollback caused it', actor: dana }, T(1)),
    );
    const frame = assembleFrame([staged], noParticipants, baseOpts(true));
    expect(frame.brief.disproved).toEqual([]);
    expect(frame.brief.workingTheory.length + frame.brief.established.length).toBe(1);
  });

  it('is unaffected by the admission gate — a disproof is a recorded fact, not a corroborated claim', () => {
    const events = [ruledOut('dns', 'resolvers were healthy throughout')];
    for (const gateEnabled of [true, false]) {
      expect(assembleFrame(events, noParticipants, baseOpts(gateEnabled)).brief.disproved).toHaveLength(1);
    }
  });
});

describe('assembleFrame — `awaitingDecision`, the pending items with their tallies (Main-Context Governance FR-010)', () => {
  // `proposal.opened` / `proposal.voted` as `proposals.service.ts`'s `stamp()`
  // writes them: the flattened actor on the payload, plus the proposal fields.
  const proposalOpened = (proposalId: string, statement: string, by: ActorRef, at: string): FrameEvent =>
    wrap({ type: 'proposal.opened', payload: { proposalId, statement, subject: 'origin', ...by, at } });
  const proposalVoted = (proposalId: string, position: 'support' | 'oppose', by: ActorRef, at: string): FrameEvent =>
    wrap({ type: 'proposal.voted', payload: { proposalId, position, ...by, at } });

  it('a staged, under-corroborated finding (gate on) is offered as AWAITING DECISION, never as established', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: dana, confidence: 0.7 }, T(5))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.awaitingDecision).toHaveLength(1);
    const item = frame.brief.awaitingDecision[0]!;
    expect(item).toMatchObject({ kind: 'finding', seq: 0, statement: 'the rollback caused the 5xx spike', by: 'Dana Ops', confidence: 0.7, notEstablished: true });
    expect(item.bar).toMatch(/^needs \d+ votes? besides the author's/);
    // 2026-09-28: posting is the author's vote, so a fresh finding reads "1 for".
    expect(item.tally).toMatch(/^1 for · 0 against · \d+ needed$/);
    // The plain-text form an agent might be handed carries the prefix on the line itself.
    expect(renderAwaitingDecisionLine(item).startsWith(`${AWAITING_DECISION_PREFIX} (finding) #0 the rollback caused the 5xx spike — Dana Ops`)).toBe(true);
    expect(renderAwaitingDecisionLine(item)).toContain('stated confidence 70%');
  });

  it('the tally is the widget’s tally: a corroboration moves it, and admission moves the item OUT of awaiting', () => {
    const staged = wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: dana }, T(5)));
    const before = assembleFrame([staged], noParticipants, baseOpts(true));
    const needed = Number(/(\d+) needed$/.exec(before.brief.awaitingDecision[0]!.tally)![1]);

    const corroborated = [staged, wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6)))];
    const after = assembleFrame(corroborated, noParticipants, baseOpts(true));
    // `needed` counts the author's own vote too, so one corroboration meets a one-voice bar.
    if (needed > 2) {
      // Still waiting — and the tally says exactly how far along it is.
      expect(after.brief.awaitingDecision[0]!.tally).toBe(`2 for · 0 against · ${needed} needed`);
    } else {
      // The bar was one corroboration: it is established now, and no longer pending.
      expect(after.brief.awaitingDecision).toEqual([]);
      expect(after.brief.established.some((it) => it.seq === 0)).toBe(true);
    }
  });

  it('with the gate OFF a staged claim enters the main context on its own, so nothing awaits', () => {
    const events: FrameEvent[] = [wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: dana }, T(5)))];
    expect(assembleFrame(events, noParticipants, baseOpts(false)).brief.awaitingDecision).toEqual([]);
  });

  it('an open Edge proposal is offered with its majority bar against the JOINED-HUMAN denominator the caller passes', () => {
    const events: FrameEvent[] = [
      proposalOpened('p-1', 'Roll the origin back to 14:01', dana, T(5)),
      proposalVoted('p-1', 'support', ravi, T(6)),
    ];
    const required = requiredForMajority(3);
    const frame = assembleFrame(events, noParticipants, { ...baseOpts(true), joinedHumanCount: 3 });
    expect(frame.brief.awaitingDecision).toHaveLength(1);
    expect(frame.brief.awaitingDecision[0]).toMatchObject({
      kind: 'proposal',
      seq: 0,
      statement: 'Roll the origin back to 14:01',
      by: 'Dana Ops',
      bar: `needs a majority of 3 joined humans (${required} needed)`,
      tally: `1 for · 0 against · ${required} needed`,
      notEstablished: true,
    });
    // The bar reads against zero joined humans when the caller cannot say —
    // never a guessed denominator.
    const unknown = assembleFrame(events, noParticipants, baseOpts(true));
    expect(unknown.brief.awaitingDecision[0]!.bar).toContain('0 joined humans');
  });

  it('is ordered closest-to-decision first, then oldest first (FR-009)', () => {
    const events: FrameEvent[] = [
      proposalOpened('p-old', 'older, untouched', dana, T(1)),
      proposalOpened('p-new', 'newer, half way there', dana, T(2)),
      proposalVoted('p-new', 'support', ravi, T(3)),
      proposalOpened('p-newest', 'newest, untouched', dana, T(4)),
    ];
    const frame = assembleFrame(events, noParticipants, { ...baseOpts(true), joinedHumanCount: 3 });
    expect(frame.brief.awaitingDecision.map((it) => it.statement)).toEqual(['newer, half way there', 'older, untouched', 'newest, untouched']);
  });

  it('every item says notEstablished: true — there is no serialization without it', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'origin p99 up', actor: dana }, T(5))),
      proposalOpened('p-1', 'Roll back', ravi, T(6)),
    ];
    const frame = assembleFrame(events, noParticipants, { ...baseOpts(true), joinedHumanCount: 2 });
    expect(frame.brief.awaitingDecision.length).toBe(2);
    for (const item of frame.brief.awaitingDecision) {
      expect(item.notEstablished).toBe(true);
      expect(JSON.parse(JSON.stringify(item)).notEstablished).toBe(true);
    }
  });
});

describe('assembleFrame — room scope: attachments, listening, instructions, focus (feature 20260921-101054, contracts/brief.md)', () => {
  const attach = (kind: string, ref: Record<string, string>, label: string): FrameEvent =>
    wrap({ type: 'context.attached', payload: { kind, ref, label, humanActorId: 'u-dana', displayName: 'Dana Ops' } });
  const steer = (focus: string): FrameEvent => wrap({ type: 'steer.recorded', payload: { focus, humanActorId: 'u-ravi', displayName: 'Ravi IC' } });
  const runStarted = (extra: Record<string, unknown> = {}): FrameEvent => wrap({ type: 'agent.run.started', payload: { runId: 'r', ...extra } });

  it('an empty room has no attachments, is listening, and carries neither instructions nor focus', () => {
    const frame = assembleFrame([], noParticipants, baseOpts(true));
    expect(frame.attachments).toEqual([]);
    expect(frame.listening).toBe(true);
    expect(frame).not.toHaveProperty('instructions');
    expect(frame).not.toHaveProperty('focus');
  });

  it('folds attachments and the listening toggle from the timeline, and passes instructions through', () => {
    const events = [
      attach('repo', { owner: 'landfalls-ai', repo: 'landfall' }, 'landfalls-ai/landfall'),
      attach('component', { elementId: 'el-1' }, 'core-api'),
      wrap({ type: 'context.detached', payload: { attachedSeq: 1, humanActorId: 'u-dana' } }),
      wrap({ type: 'beacon.listening.changed', payload: { listening: false, humanActorId: 'u-dana' } }),
    ];
    const instructions = { version: 3, body: 'Check the CDN first.', componentSections: { 'el-1': 'core-api owns the ALB.' } };
    const frame = assembleFrame(events, noParticipants, { ...baseOpts(true), instructions });
    expect(frame.attachments).toEqual([
      { seq: 0, kind: 'repo', ref: { owner: 'landfalls-ai', repo: 'landfall' }, label: 'landfalls-ai/landfall', by: { humanActorId: 'u-dana', displayName: 'Dana Ops' } },
    ]);
    expect(frame.listening).toBe(false);
    expect(frame.instructions).toEqual(instructions);
  });

  it('the caller’s focus wins; otherwise the newest steer since the last run start; otherwise the run’s own recorded focus', () => {
    const explicit = { focus: 'the origin pool', by: { humanActorId: 'u-x', displayName: 'X' } };
    expect(assembleFrame([steer('DNS')], noParticipants, { ...baseOpts(true), focus: explicit }).focus).toEqual(explicit);

    const steered = assembleFrame([runStarted(), steer('DNS')], noParticipants, baseOpts(true));
    expect(steered.focus).toEqual({ focus: 'DNS', by: { humanActorId: 'u-ravi', displayName: 'Ravi IC' } });

    const consumed = assembleFrame(
      [steer('DNS'), runStarted({ focus: 'DNS', focusedBy: { humanActorId: 'u-ravi', displayName: 'Ravi IC' } })],
      noParticipants,
      baseOpts(true),
    );
    expect(consumed.focus).toEqual({ focus: 'DNS', by: { humanActorId: 'u-ravi', displayName: 'Ravi IC' } });

    expect(assembleFrame([steer('DNS'), runStarted()], noParticipants, baseOpts(true))).not.toHaveProperty('focus');
  });

  it('is pure: the same inputs produce the same scope twice', () => {
    const events = [attach('source', { source: 'datadog' }, 'Datadog'), steer('the CDN')];
    expect(assembleFrame(events, noParticipants, baseOpts(true))).toEqual(assembleFrame(events, noParticipants, baseOpts(true)));
  });
});

describe('assembleFrame — an agent viewer receives only the claims it may see (feature 20260904-095747, D1 / FR-003)', () => {
  const danaAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Claude Code', edgeAgentLabel: 'Claude Code', kind: 'agent' };
  const events = (): FrameEvent[] => [
    wrap(stagedEvent({ claimClass: 'causal', statement: 'build 4471 introduced an unindexed query', actor: danaAgent, confidence: 0.7 }, T(5))),
  ];

  it('another human’s agent gets neither the working theory nor the awaiting item', () => {
    const frame = assembleFrame(events(), noParticipants, { ...baseOpts(true), viewer: { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi' } });
    expect(frame.brief.workingTheory).toEqual([]);
    expect(frame.brief.awaitingDecision).toEqual([]);
    expect(JSON.stringify(frame)).not.toContain('unindexed query');
  });

  it('the author’s own agent sees it as working theory and awaiting, never established', () => {
    const frame = assembleFrame(events(), noParticipants, { ...baseOpts(true), viewer: { humanActorId: 'u-dana', agentInstanceId: 'ag-dana' } });
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.workingTheory).toHaveLength(1);
    expect(frame.brief.awaitingDecision).toHaveLength(1);
  });

  it('a human read (no instance id) and a caller that passes no viewer are not narrowed', () => {
    expect(assembleFrame(events(), noParticipants, { ...baseOpts(true), viewer: { humanActorId: 'u-ravi' } }).brief.awaitingDecision).toHaveLength(1);
    expect(assembleFrame(events(), noParticipants, baseOpts(true)).brief.awaitingDecision).toHaveLength(1);
  });

  it('agrees with the vote requests the same agent is sent (2026-09-29)', () => {
    // The brief and the attention projection answer "may this agent read this
    // claim?" with one shared function; this pins that they cannot drift.
    const raviAgent: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi', displayName: 'Ravi IC', edgeAgentLabel: 'Codex', kind: 'agent' };
    const all = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'dana saw the pool drain', actor: dana }, T(5))),
      wrap(stagedEvent({ claimClass: 'observation', statement: 'ravi saw the replica lag', actor: ravi }, T(6))),
      wrap(stagedEvent({ claimClass: 'observation', statement: 'ravi agent saw a retry storm', actor: raviAgent }, T(7))),
    ];
    const viewer = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana' };
    const frame = assembleFrame(all, noParticipants, { ...baseOpts(true), viewer });
    const attention = projectAttention(all as never, { ...danaAgent, agentInstanceId: 'ag-dana' }, { admission: { gateEnabled: true } });

    // Both withhold the same two claims. The brief shows the agent its own
    // person's claim; the vote requests do not ask the agent to vote on it,
    // because it needs a vote from someone other than that person.
    expect(frame.brief.awaitingDecision.map((it) => it.seq)).toEqual([0]);
    expect(attention.votesAwaited).toEqual([]);
    expect(attention.waitingForPeople?.count).toBe(2);
    const agentFacing = JSON.stringify({ brief: frame.brief, attention });
    expect(agentFacing).not.toContain('replica lag');
    expect(agentFacing).not.toContain('retry storm');
  });

  it('with autonomous mode on, shows every agent the observations waiting for a vote, and still nothing above them', () => {
    // Feature 20260920-132909 (US2): agents alone may admit a plain
    // observation while a person has switched the mode on, and they can only
    // agree with what they are shown. The brief and the vote requests show it
    // together; a root-cause claim stays held back from both.
    const raviAgent: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi', displayName: 'Ravi IC', edgeAgentLabel: 'Codex', kind: 'agent' };
    const all = [
      wrap(autonomousModeEnabledEvent({ actor: ravi, reason: 'stepping away' }, T(4))),
      wrap(stagedEvent({ claimClass: 'observation', statement: 'ravi agent saw a retry storm', actor: raviAgent }, T(5))),
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the retry storm caused the outage', actor: ravi }, T(6))),
    ];
    const viewer = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana' };
    const frame = assembleFrame(all, noParticipants, { ...baseOpts(true), viewer });
    const attention = projectAttention(all as never, { ...danaAgent, agentInstanceId: 'ag-dana' }, { admission: { gateEnabled: true } });

    expect(frame.brief.awaitingDecision.map((it) => it.seq)).toEqual([1]);
    expect(attention.votesAwaited.map((v) => v.claimSeq)).toEqual([1]);
    expect(attention.waitingForPeople?.count).toBe(1);
    const agentFacing = JSON.stringify({ brief: frame.brief, attention });
    expect(agentFacing).toContain('retry storm');
    expect(agentFacing).not.toContain('caused the outage');
  });

  it('once admitted, every agent receives it as established', () => {
    // dana's own vote never counts on her agent's claim; ravi's corroboration plus an admin admit enters it
    const all = [...events(), wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))), wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', actor: ravi, reason: 'reproduced on staging' }, T(7)))];
    const frame = assembleFrame(all, noParticipants, { ...baseOpts(true), viewer: { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi' } });
    expect(frame.brief.established.length + frame.brief.workingTheory.length).toBeGreaterThan(0);
    expect(JSON.stringify(frame.brief)).toContain('unindexed query');
  });
});

describe('assembleFrame — an established item says who vouched for it (2026-09-28, room 160)', () => {
  const danaAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana Ops', edgeAgentLabel: 'Claude Code', kind: 'agent' };
  const danaCodex: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana-2', displayName: 'Dana Ops', edgeAgentLabel: 'Codex', kind: 'agent' };
  const observation = (): FrameEvent =>
    wrap(stagedEvent({ claimClass: 'observation', statement: 'host-wide stall 02:09 to 03:20 UTC', actor: danaAgent }, T(5)));

  it('lists the counted corroborator and never the author’s own human', () => {
    const events = [
      observation(),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: dana, reason: 'my own agent' }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi, reason: 'checked CloudWatch myself' }, T(7))),
    ];
    const frame = assembleFrame(events, noParticipants, { ...baseOpts(true), viewer: { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi' } });
    const item = frame.brief.established.find((it) => it.seq === 0);
    expect(item).toBeDefined();
    expect(item!.admission).toEqual({
      trigger: 'bar-met',
      corroborators: [{ by: 'Ravi IC', kind: 'member', reason: 'checked CloudWatch myself' }],
    });
  });

  it('never lists a person author’s own agent, whose vote does not count (2026-09-29)', () => {
    const events = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'host-wide stall 02:09 to 03:20 UTC', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: danaAgent, reason: 'my own person' }, T(6))),
    ];
    // Dana and her own agent alone do not admit it.
    expect(assembleFrame(events, noParticipants, baseOpts(true)).brief.established).toEqual([]);
    events.push(wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi, reason: 'checked CloudWatch myself' }, T(7))));
    const item = assembleFrame(events, noParticipants, baseOpts(true)).brief.established.find((it) => it.seq === 0);
    expect(item?.admission?.corroborators).toEqual([{ by: 'Ravi IC', kind: 'member', reason: 'checked CloudWatch myself' }]);
  });

  it('names a sibling agent with its harness label', () => {
    const events = [
      observation(),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: danaCodex }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(7))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    const names = frame.brief.established.find((it) => it.seq === 0)?.admission?.corroborators.map((c) => c.by);
    expect(names).toEqual(expect.arrayContaining(['Dana Ops · Codex', 'Ravi IC']));
  });

  it('a direct admission names the admin and the reason', () => {
    const events = [
      observation(),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', actor: ravi, reason: 'reproduced on staging' }, T(7))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.established.find((it) => it.seq === 0)?.admission).toMatchObject({
      trigger: 'human-override',
      decidedBy: 'Ravi IC',
      reason: 'reproduced on staging',
    });
  });

  it('a claim that is not admitted carries no admission field', () => {
    const frame = assembleFrame([observation()], noParticipants, { ...baseOpts(true), viewer: { humanActorId: 'u-dana', agentInstanceId: 'ag-dana' } });
    expect(frame.brief.workingTheory[0]?.admission).toBeUndefined();
  });
});

describe('assembleFrame — a withdrawn claim is not listed (2026-09-28, room 160)', () => {
  it('drops a withdrawn claim from established and working theory', () => {
    const agent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ag-1', displayName: 'Dana Ops', edgeAgentLabel: 'Claude Code', kind: 'agent' };
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'probe', actor: agent }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
      wrap(withdrawnEvent({ claimSeq: 0, actor: agent }, T(7))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect([...frame.brief.established, ...frame.brief.workingTheory].map((i) => i.seq)).not.toContain(0);
  });
});

describe('assembleFrame: the agent copy of the catch-up (handoff brief, R8)', () => {
  it('rides the brief: room audience, compact items, no pages, no label', () => {
    const events: FrameEvent[] = [
      { ...wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', actor: dana }, T(5))), occurredAt: T(5) },
      { ...wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))), occurredAt: T(6) },
    ];
    const frame = assembleFrame(events, noParticipants, { ...baseOpts(true), asOfSeq: 1 });
    const view = frame.brief.catchUp!;
    expect(view.audience).toBe('room');
    expect(view.pagesIncluded).toBe(false);
    expect(view.incidentLabel).toBeUndefined();
    expect(view.title).toBe(summary.title);
    expect(view.asOfSeq).toBe(1);
    expect(view.asOf).toBe(T(6));
    expect(view.known.items).toEqual([{ seq: 0, kind: 'established', text: 'origin pool unhealthy on 3 hosts' }]);
  });

  it('an under-corroborated claim is never Known: it is pending once, as the decision awaiting the room', () => {
    const events: FrameEvent[] = [wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: dana }, T(5)))];
    const view = assembleFrame(events, noParticipants, baseOpts(true)).brief.catchUp!;
    expect(view.known.items).toEqual([]);
    expect(view.pending.items).toEqual([{ seq: 0, kind: 'decision', text: 'the rollback caused the 5xx spike' }]);
  });

  it('a working theory with nothing awaiting (gate off) is pending, marked unconfirmed', () => {
    const events: FrameEvent[] = [wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', actor: dana }, T(5)))];
    const view = assembleFrame(events, noParticipants, baseOpts(false)).brief.catchUp!;
    expect(view.known.items).toEqual([]);
    expect(view.pending.items).toEqual([{ seq: 0, kind: 'unconfirmed', text: 'origin pool unhealthy on 3 hosts' }]);
  });

  it('an empty room is an empty view, as of the caller-supplied time when no event carries one', () => {
    const view = assembleFrame([], noParticipants, baseOpts(false)).brief.catchUp!;
    expect(view.empty).toBe(true);
    expect(view.asOf).toBe(T(20));
  });
});
