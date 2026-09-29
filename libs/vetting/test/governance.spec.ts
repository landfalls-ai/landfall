// governance.spec.ts — Main-Context Governance Visibility T006
// (specs/20260903-101046-shared-context-governance, data-model.md §1–§3, §8).
//
// The projection composes three existing folds and adds one event family. The
// failures worth a test here are the SILENT ones: a quarantined *staged* claim
// showing up as "removed from the main context" (it never entered), a pull
// recorded before an item entered counting as "has it", a member with no agent
// reading as "current", or two replays of the same events producing different
// orderings for the widget.
import {
  CLAIM_EVENT_TYPES,
  GOVERNANCE_EVENT_TYPES,
  PROPOSAL_EVENT_TYPES,
  VETTING_EVENT_TYPES,
  admittedEvent,
  buildMainContextSection,
  flaggedEvent,
  lastMainContextChangeSeq,
  positionEvent,
  projectGovernance,
  quarantinedEvent,
  restoredEvent,
  stagedEvent,
  votedEvent,
  withdrawnEvent,
  type ActorRef,
  type VettingEvent,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const lee: ActorRef = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee SRE', kind: 'member' };
const kim: ActorRef = { humanActorId: 'u-kim', agentInstanceId: '', displayName: 'Kim', kind: 'member' };
const danaAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Claude Code', edgeAgentLabel: 'Claude Code', kind: 'agent' };
const leeAgent: ActorRef = { humanActorId: 'u-lee', agentInstanceId: 'ag-lee', displayName: 'Cursor', edgeAgentLabel: 'Cursor', kind: 'agent' };

const T0 = Date.parse('2026-09-03T10:00:00.000Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

let seq = 0;
function ev(type: string, payload: Record<string, unknown>, minute: number): VettingEvent {
  seq += 1;
  return { seq, type, payload: { at: at(minute), ...payload }, occurredAt: at(minute) };
}
function built(b: { type: string; payload: Record<string, unknown> }, minute: number): VettingEvent {
  return ev(b.type, b.payload, minute);
}
function base(a: ActorRef) {
  return { humanActorId: a.humanActorId, agentInstanceId: a.agentInstanceId, edgeAgentLabel: a.edgeAgentLabel, displayName: a.displayName, kind: a.kind };
}
function joined(a: ActorRef, minute: number): VettingEvent {
  return ev('edge.participant.joined', base(a), minute);
}
function pulled(a: ActorRef, throughSeq: number, minute: number, channel: 'agent-session' | 'edge-companion' | 'connector' = 'agent-session'): VettingEvent {
  return ev(GOVERNANCE_EVENT_TYPES.pulled, { ...base(a), channel, route: 'delta', throughSeq }, minute);
}

const roster = {
  members: [
    { humanActorId: 'u-dana', displayName: 'Dana Ops', kind: 'member' as const, leaseLive: true },
    { humanActorId: 'u-lee', displayName: 'Lee SRE', kind: 'member' as const, leaseLive: true },
    { humanActorId: 'u-kim', displayName: 'Kim', kind: 'member' as const, leaseLive: true },
  ],
  joinedHumanCount: 3,
};

beforeEach(() => {
  seq = 0;
});

/** A room where one finding is admitted by corroboration and one proposal is open. */
function room(): VettingEvent[] {
  const events: VettingEvent[] = [];
  events.push(ev('incident.opened', { title: 'Checkout 5xx' }, 0)); // 1
  events.push(joined(dana, 1), joined(danaAgent, 1), joined(lee, 1), joined(leeAgent, 1), joined(kim, 1)); // 2..6
  // finding by Dana's agent, stated confidence 0.7, corroborated by Lee → admitted
  events.push(built(stagedEvent({ claimClass: 'observation', statement: 'Origin latency doubled at 09:58', actor: danaAgent, confidence: 0.7 }, at(2)), 2)); // 7
  const findingSeq = seq;
  events.push(built(positionEvent({ claimSeq: findingSeq, position: 'corroborate', reason: 'matches my CloudWatch graph', actor: lee }, at(3)), 3)); // 8
  events.push(built(admittedEvent({ claimSeq: findingSeq, trigger: 'bar-met', actor: lee }, at(3)), 3)); // 9
  // proposal by Lee's agent with a signal, one human vote so far
  events.push(ev(PROPOSAL_EVENT_TYPES.opened, { ...base(leeAgent), proposalId: 'p-1', statement: 'cdn-edge-1 is implicated', subject: 'cdn-edge-1' }, 4)); // 10
  events.push(ev(PROPOSAL_EVENT_TYPES.signal, { ...base(leeAgent), proposalId: 'p-1', position: 'support', confidence: 0.8, examinedArtifacts: ['a1'] }, 4)); // 11
  events.push(ev(PROPOSAL_EVENT_TYPES.voted, { ...base(dana), proposalId: 'p-1', position: 'support', castVia: 'web' }, 5)); // 12
  return events;
}

describe('projectGovernance — one list for findings and proposals (FR-004, FR-009)', () => {
  it('interleaves a waiting proposal and a waiting finding, closest to decision first, then by age', () => {
    const events = room();
    // a second, un-corroborated finding: closeness 0, older than the proposal? No — staged after.
    events.push(built(stagedEvent({ claimClass: 'causal', statement: 'DNS is flapping', actor: kim }, at(6)), 6));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const waiting = g.items.filter((i) => i.state === 'waiting');
    expect(waiting.map((i) => i.kind)).toEqual(['proposal', 'finding']);
    // proposal: 1 of 2 required → 0.5; causal finding: 0 of 2 → 0
    expect(waiting[0].closenessToDecision).toBeCloseTo(0.5);
    expect(waiting[0].bar).toEqual({ kind: 'majority', joinedHumans: 3, required: 2 });
    expect(waiting[1].closenessToDecision).toBe(0);
    expect(waiting[1].bar.kind).toBe('corroboration');
  });

  it('shows the agent proposer, its stated confidence and the room-derived level as two values (FR-005, R12)', () => {
    const g = projectGovernance(room(), { gate: { mode: 'on' }, roster });
    const finding = g.items.find((i) => i.kind === 'finding')!;
    expect(finding.proposer.kind).toBe('agent');
    expect(finding.proposer.agentLabel).toBe('Claude Code');
    expect(finding.statedConfidence).toBe(0.7);
    expect(finding.derivedLevel).toBe('corroborated');
  });

  it('a repeat vote by the same human REPLACES the earlier one in positions (FR-008)', () => {
    const events = room();
    events.push(ev(PROPOSAL_EVENT_TYPES.voted, { ...base(dana), proposalId: 'p-1', position: 'oppose', reason: 'second look', castVia: 'web' }, 6));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const p = g.items.find((i) => i.kind === 'proposal')!;
    expect(p.positions).toHaveLength(1);
    expect(p.positions[0]).toMatchObject({ by: { displayName: 'Dana Ops' }, position: 'oppose', reason: 'second look' });
    expect(p.tally).toEqual({ for: 0, against: 1, required: 2, humanFor: 0, humanAgainst: 1 });
    expect(p.contributorKeys).toEqual(['agent:ag-lee']); // the opener only; Dana no longer supports it
  });

  it('keeps agent signals out of positions and the tally (FR-006)', () => {
    const g = projectGovernance(room(), { gate: { mode: 'on' }, roster });
    const p = g.items.find((i) => i.kind === 'proposal')!;
    expect(p.signals).toHaveLength(1);
    expect(p.signals[0].confidence).toBe(0.8);
    expect(p.positions).toHaveLength(1);
    expect(p.tally).toEqual({ for: 1, against: 0, required: 2, humanFor: 1, humanAgainst: 0 });
  });
});

describe('entry trails (FR-011)', () => {
  it('records when, why and who for a bar-met finding', () => {
    const g = projectGovernance(room(), { gate: { mode: 'on' }, roster });
    const f = g.items.find((i) => i.kind === 'finding')!;
    expect(f.state).toBe('in-context');
    expect(f.entry?.reason).toBe('bar-met');
    expect(f.entry?.atSeq).toBe(9);
    expect(f.entry?.contributions.map((c) => [c.by.displayName, c.position, c.reason])).toEqual([['Lee SRE', 'support', 'matches my CloudWatch graph']]);
  });

  it('records a proposal verdict with its denominator snapshot', () => {
    const events = room();
    events.push(ev(PROPOSAL_EVENT_TYPES.voted, { ...base(lee), proposalId: 'p-1', position: 'support', castVia: 'web' }, 6));
    events.push(
      ev(PROPOSAL_EVENT_TYPES.decided, { proposalId: 'p-1', verdict: 'accepted', subject: 'cdn-edge-1', statement: 'cdn-edge-1 is implicated', snapshot: { joinedHumanCount: 3, required: 2, humanFor: 2, humanAgainst: 0, voterKeys: ['human:u-dana', 'human:u-lee'] } }, 6),
    );
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const p = g.items.find((i) => i.kind === 'proposal')!;
    expect(p.state).toBe('in-context');
    expect(p.entry?.reason).toBe('majority');
    expect(p.entry?.snapshot).toEqual({ joinedHumanCount: 3, required: 2, humanFor: 2, humanAgainst: 0 });
    expect(p.anchorSeq).toBe(seq);
  });

  it('names gate-off entry plainly when no claim.admitted exists (FR-011 gate reason)', () => {
    const events: VettingEvent[] = [built(stagedEvent({ claimClass: 'causal', statement: 'x', actor: kim }, at(1)), 1)];
    const g = projectGovernance(events, { gate: { mode: 'off' }, roster });
    expect(g.items[0].state).toBe('in-context');
    expect(g.items[0].entry?.reason).toBe('gate-off');
    expect(g.status.gateMode).toBe('off');
  });

  it('passes the grandfathered trigger through', () => {
    const events: VettingEvent[] = [built(stagedEvent({ claimClass: 'causal', statement: 'old', actor: kim }, at(1)), 1)];
    const g = projectGovernance(events, { gate: { mode: 'on', gateEnabledAt: at(5) }, roster, now: at(10) });
    expect(g.items[0].state).toBe('in-context');
    expect(g.items[0].entry?.reason).toBe('grandfathered');
  });

  it('hides a withdrawn item’s content and positions (FR-012)', () => {
    const events = room();
    events.push(built(withdrawnEvent({ claimSeq: 7, actor: danaAgent }, at(7)), 7));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const f = g.items.find((i) => i.kind === 'finding')!;
    expect(f.state).toBe('withdrawn');
    expect(f.statement).toBe('');
    expect(f.positions).toEqual([]);
  });
});

describe('removal after entry (FR-019, FR-020, R2)', () => {
  function removed(): VettingEvent[] {
    const events = room();
    events.push(built(flaggedEvent({ targetSeq: 7, targetKind: 'finding', reason: 'that graph was the wrong region', actor: kim }, at(7)), 7)); // 13
    events.push(built(votedEvent({ targetSeq: 7, stance: 'concur', reason: 'confirmed wrong region', actor: kim }, at(8)), 8)); // 14
    events.push(built(votedEvent({ targetSeq: 7, stance: 'concur', reason: 'agree', actor: lee }, at(8)), 8)); // 15
    events.push(built(quarantinedEvent({ targetSeq: 7, trigger: 'tally', rejectionReason: 'that graph was the wrong region', actor: lee }, at(8)), 8)); // 16
    return events;
  }

  it('moves an admitted finding to removed with the full trail', () => {
    const g = projectGovernance(removed(), { gate: { mode: 'on' }, roster });
    const f = g.items.find((i) => i.kind === 'finding')!;
    expect(f.state).toBe('removed');
    expect(f.removals).toHaveLength(1);
    const r = f.removals[0];
    expect(r.flaggedBy.displayName).toBe('Kim');
    expect(r.votes.map((v) => [v.by.displayName, v.stance, v.reason])).toEqual(
      expect.arrayContaining([
        ['Kim', 'concur', 'confirmed wrong region'],
        ['Lee SRE', 'concur', 'agree'],
      ]),
    );
    expect(r.quarantinedAtSeq).toBe(16);
    expect(r.restored).toBeUndefined();
    expect(g.status.removed).toBe(1);
    expect(g.status.inContext).toBe(0);
  });

  it('a quarantined STAGED claim never entered, so it is not a removal', () => {
    const events: VettingEvent[] = [built(stagedEvent({ claimClass: 'causal', statement: 'never in', actor: kim }, at(1)), 1)];
    events.push(built(flaggedEvent({ targetSeq: 1, targetKind: 'finding', reason: 'nope', actor: lee }, at(2)), 2));
    events.push(built(quarantinedEvent({ targetSeq: 1, trigger: 'human-override', actor: lee }, at(2)), 2));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    expect(g.items[0].state).toBe('waiting');
    expect(g.items[0].removals).toEqual([]);
    expect(g.status.removed).toBe(0);
  });

  it('appends a restoration to the same removal and returns the item to context', () => {
    const events = removed();
    events.push(built(restoredEvent({ targetSeq: 7, reason: 'appealed', actor: dana }, at(9)), 9)); // 17
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const f = g.items.find((i) => i.kind === 'finding')!;
    expect(f.state).toBe('in-context');
    expect(f.removals[0].restored?.by.displayName).toBe('Dana Ops');
    expect(f.removals[0].restored?.atSeq).toBe(17);
    expect(f.removals[0].restored?.reason).toBe('appealed');
    expect(g.transitions.map((t) => t.kind)).toEqual(['declared', 'entered', 'removed', 'restored']);
  });
});

describe('pulls (FR-014 to FR-017)', () => {
  it('attaches only pulls whose cursor reached the item’s entry, latest per member, and keeps them after removal', () => {
    const events = room();
    events.push(pulled(danaAgent, 6, 2)); // before the finding entered (seq 9) → does not count
    events.push(pulled(danaAgent, 9, 4)); // counts
    events.push(pulled(danaAgent, 12, 6, 'edge-companion')); // later, replaces
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const f = g.items.find((i) => i.kind === 'finding')!;
    expect(f.pulls).toHaveLength(1);
    expect(f.pulls[0]).toMatchObject({ member: { displayName: 'Dana Ops' }, throughSeq: 12, channel: 'edge-companion' });

    events.push(built(flaggedEvent({ targetSeq: 7, targetKind: 'finding', reason: 'wrong', actor: kim }, at(7)), 7));
    events.push(built(votedEvent({ targetSeq: 7, stance: 'concur', reason: 'r', actor: kim }, at(8)), 8));
    events.push(built(votedEvent({ targetSeq: 7, stance: 'concur', reason: 'r', actor: lee }, at(8)), 8));
    events.push(built(quarantinedEvent({ targetSeq: 7, trigger: 'tally', actor: lee }, at(8)), 8));
    const g2 = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const f2 = g2.items.find((i) => i.kind === 'finding')!;
    expect(f2.state).toBe('removed');
    expect(f2.pulls).toHaveLength(1); // FR-017
  });

  it('roster: current iff some agent pulled past the last change; behind otherwise; no agent bound is its own state (FR-016)', () => {
    const events = room(); // last change = admission at seq 9
    events.push(pulled(danaAgent, 9, 4));
    events.push(pulled(leeAgent, 8, 3));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const byName = Object.fromEntries(g.roster.map((r) => [r.member.displayName, r]));
    expect(byName['Dana Ops'].current).toBe(true);
    expect(byName['Lee SRE'].current).toBe(false);
    expect(byName['Lee SRE'].behindSince).toBe(at(3));
    expect(byName['Lee SRE'].noAgentBound).toBe(false);
    expect(byName['Kim'].current).toBe(false);
    expect(byName['Kim'].noAgentBound).toBe(true);
    expect(byName['Kim'].behindSince).toBeUndefined();
  });
});

describe('agent binding uses the real join shape', () => {
  it('a member’s edge join (kind member + server-minted agentInstanceId) binds an agent to that member', () => {
    // `EdgeService.join` stamps the HUMAN's kind on the join row; the agent is
    // the instance id. A fold keyed on `kind === 'agent'` would leave every
    // member's agent unbound and every member "no agent bound".
    const events: VettingEvent[] = [
      ev('incident.triggered', { source: 'pagerduty' }, 0),
      ev('edge.participant.joined', { humanActorId: 'u-dana', agentInstanceId: 'ag-real', edgeAgentLabel: 'Claude Code', displayName: 'Dana Ops', kind: 'member' }, 1),
    ];
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster: { members: [roster.members[0]], joinedHumanCount: 1 } });
    expect(g.roster[0].noAgentBound).toBe(false);
    expect(g.roster[0].agents).toEqual([{ agentInstanceId: 'ag-real', label: 'Claude Code' }]);
    expect(g.status.declaredAt).toBe(at(0));
    expect(g.transitions[0].kind).toBe('declared');
  });
});

describe('transitions and status (FR-001, FR-022)', () => {
  it('folds declaration and stage changes with main-context transitions in seq order', () => {
    const events = room();
    events.push(ev('stage.changed', { stage: 'converging' }, 6));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    expect(g.transitions.map((t) => t.kind)).toEqual(['declared', 'entered', 'stage']);
    expect(g.status).toMatchObject({ inContext: 1, waiting: 1, removed: 0, lastChangeSeq: 9, declaredAt: at(0), stage: 'converging', gateMode: 'on' });
    expect(g.headSeq).toBe(seq);
  });

  it('a demotion is a "returned to staging" removal transition', () => {
    const events = room();
    events.push(ev(CLAIM_EVENT_TYPES.demoted, { ...base(lee), claimSeq: 7, trigger: 'human-override' }, 7));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const f = g.items.find((i) => i.kind === 'finding')!;
    expect(f.state).toBe('waiting');
    expect(g.transitions.some((t) => t.kind === 'removed' && t.label.startsWith('Returned to staging'))).toBe(true);
  });
});

describe('lastMainContextChangeSeq — the pull recorder’s cheap fold', () => {
  it('matches the projection and ignores quarantine of non-anchor targets', () => {
    const events = room();
    expect(lastMainContextChangeSeq(events)).toBe(9);
    expect(projectGovernance(events, { gate: { mode: 'on' }, roster }).status.lastChangeSeq).toBe(9);
    // quarantine of a chat message is not a main-context change
    events.push(ev('chat.message', { ...base(kim), text: 'hi' }, 6)); // 13
    events.push(built(quarantinedEvent({ targetSeq: 13, trigger: 'human-override', actor: lee }, at(7)), 7)); // 14
    expect(lastMainContextChangeSeq(events)).toBe(9);
  });

  it('with the gate off, staging IS entering', () => {
    const events: VettingEvent[] = [built(stagedEvent({ claimClass: 'causal', statement: 'x', actor: kim }, at(1)), 1)];
    expect(lastMainContextChangeSeq(events, { gateEnabled: true })).toBe(0);
    expect(lastMainContextChangeSeq(events, { gateEnabled: false })).toBe(1);
  });
});

describe('determinism (FR-013, Principle IV)', () => {
  it('same events → equal projection, regardless of input order', () => {
    const events = room();
    events.push(pulled(danaAgent, 9, 4));
    const a = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const b = projectGovernance([...events].reverse(), { gate: { mode: 'on' }, roster });
    expect(b).toEqual(a);
  });
});

describe('buildMainContextSection (FR-026)', () => {
  it('names people, reasons, pulls and removals, and counts withdrawn items', () => {
    const events = room();
    events.push(pulled(danaAgent, 9, 4));
    events.push(built(stagedEvent({ claimClass: 'causal', statement: 'gone', actor: kim }, at(6)), 6));
    events.push(built(withdrawnEvent({ claimSeq: seq, actor: kim }, at(7)), 7));
    const section = buildMainContextSection(projectGovernance(events, { gate: { mode: 'on' }, roster }));
    expect(section.withdrawnCount).toBe(1);
    const f = section.entries.find((e) => e.kind === 'finding')!;
    expect(f.entry?.votedBy).toEqual([{ by: 'Lee SRE', kind: 'member', position: 'support', reason: 'matches my CloudWatch graph' }]);
    expect(f.pulledBy).toEqual([{ by: 'Dana Ops', channel: 'agent-session', at: at(4) }]);
    expect(JSON.stringify(section)).not.toContain('u-dana');
  });

  it('states the empty case in words', () => {
    expect(buildMainContextSection(projectGovernance([], { gate: { mode: 'on' } })).note).toBe('No item entered the shared context.');
  });
});

describe('feature 20260904-095747 — override reason, connector pulls, roster from pulls', () => {
  it('carries the admin’s reason on an override entry (D2)', () => {
    const events: VettingEvent[] = [];
    events.push(ev('incident.opened', { title: 'x' }, 0));
    events.push(joined(dana, 1), joined(lee, 1));
    const staged = built(stagedEvent({ claimClass: 'causal', statement: 'build 4471 caused it', actor: dana }, at(2)), 2);
    events.push(staged);
    events.push(built(admittedEvent({ claimSeq: staged.seq!, trigger: 'human-override', actor: lee, reason: 'reproduced on staging' }, at(3)), 3));
    const g = projectGovernance(events, { gate: { mode: 'on' }, roster });
    const item = g.items.find((i) => i.ref.kind === 'finding' && i.ref.seq === staged.seq)!;
    expect(item.state).toBe('in-context');
    expect(item.entry).toMatchObject({ reason: 'human-override', overrideReason: 'reproduced on staging' });
    expect(item.entry!.overriddenBy?.displayName).toBe('Lee SRE');
    const section = buildMainContextSection(g);
    expect(JSON.stringify(section)).toContain('reproduced on staging');
  });

  it('lists a member whose only activity is a connector pull, current, with the connector channel (D8)', () => {
    const connector: ActorRef = { humanActorId: 'u-kim', agentInstanceId: 'connector:grant-1', displayName: 'Kim', kind: 'agent' };
    const events: VettingEvent[] = [];
    events.push(ev('incident.opened', { title: 'x' }, 0));
    events.push(joined(dana, 1));
    const staged = built(stagedEvent({ claimClass: 'observation', statement: 'p95 rose', actor: dana }, at(2)), 2);
    events.push(staged);
    const admitted = built(admittedEvent({ claimSeq: staged.seq!, trigger: 'bar-met', actor: lee }, at(3)), 3);
    events.push(admitted);
    events.push(pulled(connector, admitted.seq!, 4, 'connector'));
    // Kim never joined: the default roster (from joins) does not know her.
    const g = projectGovernance(events, { gate: { mode: 'on' } });
    const kim = g.roster.find((r) => r.member.humanActorId === 'u-kim');
    expect(kim).toBeDefined();
    expect(kim!.current).toBe(true);
    expect(kim!.leaseLive).toBe(false);
    expect(kim!.agents[0]).toMatchObject({ agentInstanceId: 'connector:grant-1', channel: 'connector' });
    const item = g.items.find((i) => i.ref.kind === 'finding' && i.ref.seq === staged.seq)!;
    expect(item.pulls[0]).toMatchObject({ channel: 'connector' });
  });
});

describe('an agent-authored claim: the owning human is not a corroborator (feature 20260904-095747, D1/D3)', () => {
  beforeEach(() => {
    seq = 0;
  });
  it('keeps the owning human’s vote out of positions and the tally; another member’s counts', () => {
    const events: VettingEvent[] = [
      built(stagedEvent({ claimClass: 'observation', statement: 'RDS CPU at 91%', actor: danaAgent, provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'RDS CPU at 91%' }] }, at(1)), 1),
      built(positionEvent({ claimSeq: 1, position: 'corroborate', actor: dana }, at(2)), 2),
    ];
    const own = projectGovernance(events, { gate: { mode: 'on' }, roster }).items.find((i) => i.kind === 'finding')!;
    expect(own.state).toBe('waiting');
    // 2026-09-28: posting is the author's vote. It is the only "for" here; the
    // owning human's separate vote adds nothing (it is the same voice).
    expect(own.positions).toEqual([expect.objectContaining({ position: 'support', byPosting: true, reason: 'posted it' })]);
    expect(own.tally.for).toBe(1);
    expect(own.tally.required).toBe(2);

    const other = projectGovernance([...events, built(positionEvent({ claimSeq: 1, position: 'corroborate', actor: lee }, at(3)), 3)], { gate: { mode: 'on' }, roster }).items.find((i) => i.kind === 'finding')!;
    expect(other.tally.for).toBe(2);
    expect(other.state).toBe('in-context');
  });

  it('keeps a person’s own agent out of the tally on the person’s hand-staged claim (2026-09-29)', () => {
    const events: VettingEvent[] = [
      built(stagedEvent({ claimClass: 'observation', statement: 'RDS CPU at 91%', actor: dana }, at(1)), 1),
      built(positionEvent({ claimSeq: 1, position: 'corroborate', actor: danaAgent }, at(2)), 2),
    ];
    const own = projectGovernance(events, { gate: { mode: 'on' }, roster }).items.find((i) => i.kind === 'finding')!;
    expect(own.state).toBe('waiting');
    expect(own.tally.for).toBe(1);
    expect(own.positions).toEqual([expect.objectContaining({ byPosting: true })]);

    const other = projectGovernance([...events, built(positionEvent({ claimSeq: 1, position: 'corroborate', actor: leeAgent }, at(3)), 3)], { gate: { mode: 'on' }, roster }).items.find((i) => i.kind === 'finding')!;
    expect(other.tally.for).toBe(2);
    expect(other.state).toBe('in-context');
  });

  it('the author’s implied vote never admits a claim on its own', () => {
    const events: VettingEvent[] = [
      built(stagedEvent({ claimClass: 'observation', statement: 'RDS CPU at 91%', actor: danaAgent, provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'RDS CPU at 91%' }] }, at(1)), 1),
    ];
    const item = projectGovernance(events, { gate: { mode: 'on' }, roster }).items.find((i) => i.kind === 'finding')!;
    expect(item.tally.for).toBe(1);
    expect(item.state).toBe('waiting');
  });
});
