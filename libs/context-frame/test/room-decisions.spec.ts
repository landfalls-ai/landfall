// room-decisions.spec.ts — 2026-09-29. Two things people do in the room used
// to never reach agents: a person's ❌ ("ruled out") reaction on a lead, and
// the note they leave when they resolve the incident. Both now reach the delta
// (`get_updates`) and the frame (`get_brief`).
import { HUMAN_ONLY_EVENT_TYPES } from '@landfall/contracts';
import { positionEvent, quarantinedEvent, stagedEvent, withdrawnEvent, type ActorRef } from '@landfall/vetting';
import { assembleFrame, type AssembleFrameOptions } from '../src/brief';
import { ADDRESSED_EVENT_TYPES, buildDelta, KNOWN_ROUTINE_TYPES, SUBSTANTIVE_EVENT_TYPES } from '../src/delta';
import {
  decisionSummaryOf,
  projectReactionRuledOut,
  resolutionOf,
  ruledOutReactionOf,
} from '../src/room-decisions';
import type { FrameEvent, FrameIncidentSummary } from '../src/types';

const T = (m: number): string => new Date(Date.UTC(2026, 8, 29, 9, m, 0)).toISOString();

const danaAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'agent' };
const raviAgent: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi', displayName: 'Ravi', edgeAgentLabel: 'Codex', kind: 'agent' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi', kind: 'member' };

/** A reaction as the append route writes it: a human actor, the member's
 * display name stamped on the payload, no agent instance. */
function react(seq: number, who: 'maya' | 'lee' | 'ravi', targetSeq: number, kind = 'ruled_out', remove = false): FrameEvent {
  const names = { maya: 'Maya', lee: 'Lee', ravi: 'Ravi' } as const;
  return {
    seq,
    type: 'chat.reaction',
    actorType: 'human',
    actorId: `u-${who}`,
    payload: { targetSeq, kind, displayName: names[who], ...(remove ? { remove: true } : {}) },
  };
}

function danaFinding(seq: number, text: string, extra: Record<string, unknown> = {}): FrameEvent {
  return {
    seq,
    type: 'edge.finding',
    actorType: 'human',
    actorId: 'u-dana',
    payload: { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', text, ...extra },
  };
}

function chat(seq: number, text: string): FrameEvent {
  return { seq, type: 'chat.message', actorType: 'human', actorId: 'u-lee', payload: { text, displayName: 'Lee' } };
}

function at(seq: number, b: { type: string; payload: Record<string, unknown> }): FrameEvent {
  return { seq, type: b.type, payload: b.payload };
}

// ---------------------------------------------------------------------------
// The fold itself
// ---------------------------------------------------------------------------

describe('ruledOutReactionOf — a person’s ❌, and nothing else', () => {
  it('reads a human ❌ and its removal', () => {
    expect(ruledOutReactionOf(react(5, 'maya', 2))).toEqual({ seq: 5, targetSeq: 2, actorKey: 'u-maya', by: 'Maya', removed: false });
    expect(ruledOutReactionOf(react(6, 'maya', 2, 'ruled_out', true))).toMatchObject({ removed: true });
  });

  it('ignores the other three reactions', () => {
    for (const kind of ['on_it', 'confirmed', 'pin']) expect(ruledOutReactionOf(react(5, 'maya', 2, kind))).toBeUndefined();
  });

  it('humans only: a system row or a row carrying an agent instance never rules anything out', () => {
    const system: FrameEvent = { ...react(5, 'maya', 2), actorType: 'system' };
    const agent: FrameEvent = { ...react(6, 'maya', 2), payload: { ...react(6, 'maya', 2).payload, agentInstanceId: 'ag-maya' } };
    expect(ruledOutReactionOf(system)).toBeUndefined();
    expect(ruledOutReactionOf(agent)).toBeUndefined();
  });

  it('ignores a malformed row: no target, no actor', () => {
    expect(ruledOutReactionOf({ seq: 1, type: 'chat.reaction', actorType: 'human', actorId: 'u-maya', payload: { kind: 'ruled_out' } })).toBeUndefined();
    expect(ruledOutReactionOf({ seq: 1, type: 'chat.reaction', payload: { targetSeq: 2, kind: 'ruled_out' } })).toBeUndefined();
  });
});

describe('projectReactionRuledOut — latest wins per person, like the room’s own chip', () => {
  it('a row stays ruled out while anybody’s ❌ stands, and reopens when the last one is taken back', () => {
    const events = [react(5, 'maya', 2), react(6, 'lee', 2), react(7, 'maya', 2, 'ruled_out', true)];
    expect(projectReactionRuledOut(events)).toEqual([{ targetSeq: 2, by: ['Lee'], sinceSeq: 6 }]);
    expect(projectReactionRuledOut([...events, react(8, 'lee', 2, 'ruled_out', true)])).toEqual([]);
  });

  it('names everyone holding it, in the order they reacted, and folds by seq whatever the input order', () => {
    expect(projectReactionRuledOut([react(9, 'lee', 3), react(4, 'maya', 3), react(4, 'maya', 3)])).toEqual([
      { targetSeq: 3, by: ['Maya', 'Lee'], sinceSeq: 4 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// get_updates — the delta
// ---------------------------------------------------------------------------

describe('buildDelta — a ❌ on a lead is news, with who and what', () => {
  const finding = danaFinding(2, 'origin pool unhealthy on 3 hosts');

  it("another investigator's agent reads it as substantive: \"<name> ruled out: <the row's words>\"", () => {
    const delta = buildDelta([react(10, 'maya', 2)], raviAgent, 9, 10, { viewerNames: ['Ravi'], visibleRows: [finding] });
    expect(delta.routineCount).toBe(0);
    expect(delta.items).toEqual([
      { seq: 10, type: 'chat.reaction', by: 'Maya', class: 'substantive', summary: 'Maya ruled out: origin pool unhealthy on 3 hosts' },
    ]);
  });

  it('the agent whose own lead was ruled out reads it as addressed', () => {
    const delta = buildDelta([react(10, 'maya', 2)], danaAgent, 9, 10, { viewerNames: ['Dana'], visibleRows: [finding] });
    expect(delta.items.map((i) => i.class)).toEqual(['addressed']);
  });

  it('taking a ❌ back is news too: the lead is open again', () => {
    const delta = buildDelta([react(11, 'maya', 2, 'ruled_out', true)], raviAgent, 10, 11, { viewerNames: [], visibleRows: [finding] });
    expect(delta.items[0]!.summary).toBe('Maya no longer rules out: origin pool unhealthy on 3 hosts');
  });

  it('names a row inside the same window without visibleRows, and a chat row or a claim by its own words', () => {
    const lee = chat(3, 'I think the CDN config push did it');
    const claim = at(4, stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: danaAgent }, T(4)));
    const delta = buildDelta([lee, claim, react(5, 'ravi', 3), react(6, 'maya', 4)], raviAgent, 2, 6, { viewerNames: ['Ravi'] });
    expect(delta.items.filter((i) => i.type === 'chat.reaction').map((i) => i.summary)).toEqual([
      'Ravi ruled out: I think the CDN config push did it',
      'Maya ruled out: the rollback caused the 5xx spike',
    ]);
  });

  it('a ❌ on a row this viewer cannot read stays routine: the agent is never told about a lead it cannot see', () => {
    const delta = buildDelta([react(10, 'maya', 2)], raviAgent, 9, 10, { viewerNames: [], visibleRows: [] });
    expect(delta.items).toEqual([]);
    expect(delta.routineCount).toBe(1);
  });

  it('with visibleRows passed, a row the caller hid is not named even when it sits inside the window', () => {
    const hiddenClaim = at(4, stagedEvent({ claimClass: 'causal', statement: 'withdrawn words', actor: danaAgent }, T(4)));
    const delta = buildDelta([react(5, 'maya', 4)], raviAgent, 3, 5, { viewerNames: [], visibleRows: [] });
    expect(delta.items).toEqual([]);
    const withWindow = buildDelta([hiddenClaim, react(5, 'maya', 4)], raviAgent, 3, 5, { viewerNames: [], visibleRows: [] });
    expect(withWindow.items.filter((i) => i.type === 'chat.reaction')).toEqual([]);
  });

  it("a person's own session is not told about their own ❌; their agent is", () => {
    const maya: ActorRef = { humanActorId: 'u-maya', agentInstanceId: '', displayName: 'Maya', kind: 'member' };
    const mayaAgent: ActorRef = { humanActorId: 'u-maya', agentInstanceId: 'ag-maya', displayName: 'Maya', edgeAgentLabel: 'Claude Code', kind: 'agent' };
    expect(buildDelta([react(10, 'maya', 2)], maya, 9, 10, { viewerNames: [], visibleRows: [finding] }).items).toEqual([]);
    expect(buildDelta([react(10, 'maya', 2)], mayaAgent, 9, 10, { viewerNames: [], visibleRows: [finding] }).items).toHaveLength(1);
  });

  it('stays routine for the other reactions, for a ❌ on something that is not a lead, and for an agent or system row', () => {
    const widget: FrameEvent = { seq: 3, type: 'agent.widget.executed', payload: { text: 'p99 latency panel' } };
    const agentRow: FrameEvent = { ...react(12, 'maya', 2), payload: { ...react(12, 'maya', 2).payload, agentInstanceId: 'ag-maya' } };
    const systemRow: FrameEvent = { ...react(13, 'maya', 2), actorType: 'system' };
    const delta = buildDelta([react(10, 'maya', 2, 'on_it'), react(11, 'lee', 3), agentRow, systemRow], raviAgent, 9, 13, {
      viewerNames: [],
      visibleRows: [finding, widget],
    });
    expect(delta.items).toEqual([]);
    expect(delta.routineCount).toBe(4);
  });
});

describe('buildDelta — the lifecycle rows carry their words (the resolve note above all)', () => {
  const byDana = (seq: number, type: string, payload: Record<string, unknown>): FrameEvent => ({
    seq,
    type,
    actorType: 'human',
    actorId: 'u-dana',
    payload: { displayName: 'Dana', ...payload },
  });

  it('a resolve with a note reads "resolved: <note>", addressed to every agent', () => {
    const delta = buildDelta([byDana(20, 'status.changed', { status: 'resolved', note: 'rolled back the origin deploy; 5xx back to baseline' })], raviAgent, 19, 20, {
      viewerNames: [],
    });
    expect(delta.items).toEqual([
      { seq: 20, type: 'status.changed', by: 'Dana', class: 'addressed', summary: 'resolved: rolled back the origin deploy; 5xx back to baseline' },
    ]);
  });

  it('says the rest in plain words too: a resolve without a note, a reopen, severity, stage, a suggestion applied outside', () => {
    const delta = buildDelta(
      [
        byDana(21, 'status.changed', { status: 'resolved' }),
        byDana(22, 'status.changed', { status: 'open' }),
        byDana(23, 'severity.changed', { severity: 'sev1' }),
        byDana(24, 'stage.changed', { stage: 'mitigating' }),
        byDana(25, 'remediation.applied-externally', { sourceSeq: 8, action: 'scaled the origin pool to 12 hosts', note: 'from the AWS console' }),
      ],
      raviAgent,
      20,
      25,
      { viewerNames: [] },
    );
    expect(delta.items.map((i) => [i.type, i.class, i.summary])).toEqual([
      ['status.changed', 'addressed', 'resolved'],
      ['status.changed', 'addressed', 'reopened'],
      ['severity.changed', 'addressed', 'severity set to sev1'],
      ['stage.changed', 'addressed', 'advanced to mitigating'],
      ['remediation.applied-externally', 'substantive', 'applied outside Landfall: scaled the origin pool to 12 hosts (from the AWS console)'],
    ]);
    expect(delta.routineCount).toBe(0);
  });

  it('an older applied-outside record with no action still says what happened', () => {
    expect(decisionSummaryOf(byDana(1, 'remediation.applied-externally', { sourceSeq: 8 }))).toBe('applied a suggestion outside Landfall');
    expect(decisionSummaryOf(byDana(1, 'remediation.applied-externally', { sourceSeq: 8, note: 'done by hand' }))).toBe(
      'applied a suggestion outside Landfall: done by hand',
    );
  });
});

describe('classification — every human-only event type was decided, none falls through', () => {
  it.each([...HUMAN_ONLY_EVENT_TYPES])('%s is in exactly one of the addressed, substantive and known-routine sets', (type) => {
    const hits = Number(ADDRESSED_EVENT_TYPES.has(type)) + Number(SUBSTANTIVE_EVENT_TYPES.has(type)) + Number(KNOWN_ROUTINE_TYPES.has(type));
    expect(hits).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// get_brief — the frame
// ---------------------------------------------------------------------------

const summary: FrameIncidentSummary = {
  title: 'Origin 5xx on the checkout path',
  severity: 'sev2',
  status: 'open',
  alertSource: 'datadog',
  alertEntity: null,
};
const opts = (gateEnabled: boolean, extra: Partial<AssembleFrameOptions> = {}): AssembleFrameOptions => ({
  gate: { gateEnabled },
  incident: summary,
  incidentOpen: true,
  nowIso: T(30),
  freshnessMs: 1_000,
  version: 1,
  asOfSeq: 0,
  ...extra,
});
const asRavisAgent = { viewer: { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi' } };
const asDanasAgent = { viewer: { humanActorId: 'u-dana', agentInstanceId: 'ag-dana' } };

describe('assembleFrame — a ❌ lists the lead under disproved, and taking it back reopens it', () => {
  it('a chat row ruled out by a person is disproved, under its own words and the person’s name', () => {
    const events = [chat(0, 'I think the CDN config push did it'), react(1, 'maya', 0)];
    const frame = assembleFrame(events, [], opts(true, asRavisAgent));
    expect(frame.brief.disproved).toEqual([
      { seq: 0, statement: 'I think the CDN config push did it', by: 'Maya', basis: 'ruled-out-reaction' },
    ]);
    expect(assembleFrame([...events, react(2, 'maya', 0, 'ruled_out', true)], [], opts(true, asRavisAgent)).brief.disproved).toEqual([]);
  });

  it('names everyone whose ❌ stands', () => {
    const events = [chat(0, 'DNS resolvers flapped'), react(1, 'maya', 0), react(2, 'lee', 0)];
    expect(assembleFrame(events, [], opts(false)).brief.disproved[0]!.by).toBe('Maya, Lee');
  });

  it('an established claim whose source finding was ruled out moves to disproved, once, under the claim’s statement', () => {
    const events: FrameEvent[] = [
      danaFinding(0, 'host-wide stall 02:09 to 03:20 UTC'),
      at(1, stagedEvent({ claimClass: 'observation', statement: 'host-wide stall 02:09 to 03:20 UTC', actor: danaAgent, provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'host-wide stall' }] }, T(1))),
      at(2, positionEvent({ claimSeq: 1, position: 'corroborate', actor: ravi }, T(2))),
    ];
    const before = assembleFrame(events, [], opts(true, asRavisAgent));
    expect(before.brief.established.map((i) => i.seq)).toEqual([1]);

    const ruled = [...events, react(3, 'maya', 0)];
    const after = assembleFrame(ruled, [], opts(true, asRavisAgent));
    expect(after.brief.established).toEqual([]);
    expect(after.brief.workingTheory).toEqual([]);
    expect(after.brief.disproved).toEqual([
      { seq: 1, statement: 'host-wide stall 02:09 to 03:20 UTC', by: 'Maya', basis: 'ruled-out-reaction' },
    ]);

    const reopened = assembleFrame([...ruled, react(4, 'maya', 0, 'ruled_out', true)], [], opts(true, asRavisAgent));
    expect(reopened.brief.established.map((i) => i.seq)).toEqual([1]);
    expect(reopened.brief.disproved).toEqual([]);
  });

  it('a ❌ on the claim row itself takes it out of working theory', () => {
    const events: FrameEvent[] = [
      at(0, stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: ravi }, T(1))),
      react(1, 'lee', 0),
    ];
    const frame = assembleFrame(events, [], opts(false));
    expect(frame.brief.workingTheory).toEqual([]);
    expect(frame.brief.disproved).toEqual([{ seq: 0, statement: 'the rollback caused the 5xx spike', by: 'Lee', basis: 'ruled-out-reaction' }]);
  });

  it('humans only: an agent’s or the system’s ❌ changes nothing', () => {
    const agentRow: FrameEvent = { ...react(1, 'maya', 0), payload: { ...react(1, 'maya', 0).payload, agentInstanceId: 'ag-maya' } };
    const systemRow: FrameEvent = { ...react(2, 'maya', 0), actorType: 'system' };
    expect(assembleFrame([chat(0, 'DNS resolvers flapped'), agentRow, systemRow], [], opts(false)).brief.disproved).toEqual([]);
  });

  it('only a lead: a ❌ on a widget row, and the other reactions, list nothing', () => {
    const widget: FrameEvent = { seq: 0, type: 'agent.widget.executed', payload: { text: 'p99 panel' } };
    const events = [widget, react(1, 'maya', 0), chat(2, 'DNS resolvers flapped'), react(3, 'maya', 2, 'confirmed'), react(4, 'lee', 2, 'on_it')];
    expect(assembleFrame(events, [], opts(false)).brief.disproved).toEqual([]);
  });

  it('keeps line.ruled_out first, then the ❌ rows in seq order', () => {
    const line = at(5, {
      type: 'line.ruled_out',
      payload: { lineKey: 'dns', statement: 'resolvers were healthy throughout', displayName: 'Ravi', basis: 'human' },
    });
    const events = [chat(0, 'first lead'), chat(1, 'second lead'), react(2, 'lee', 1), react(3, 'maya', 0), line];
    expect(assembleFrame(events, [], opts(false)).brief.disproved.map((i) => i.statement)).toEqual([
      'resolvers were healthy throughout',
      'first lead',
      'second lead',
    ]);
  });
});

describe('assembleFrame — a ❌ never shows an agent words it may not read', () => {
  // Dana's agent shares a gated finding; its claim is staged and has NOT
  // entered. Maya rules the finding out.
  const events = (): FrameEvent[] => [
    danaFinding(0, 'build 4471 introduced an unindexed query', { gated: true }),
    at(1, stagedEvent({ claimClass: 'causal', statement: 'build 4471 introduced an unindexed query', actor: danaAgent, provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'build 4471' }] }, T(1))),
    react(2, 'maya', 0),
  ];

  it('another human’s agent gets nothing, not even the words in disproved', () => {
    const frame = assembleFrame(events(), [], opts(true, asRavisAgent));
    expect(frame.brief.disproved).toEqual([]);
    expect(JSON.stringify(frame)).not.toContain('unindexed query');
  });

  it('the author’s own agent sees its claim ruled out', () => {
    const frame = assembleFrame(events(), [], opts(true, asDanasAgent));
    expect(frame.brief.workingTheory).toEqual([]);
    expect(frame.brief.disproved).toEqual([
      { seq: 1, statement: 'build 4471 introduced an unindexed query', by: 'Maya', basis: 'ruled-out-reaction' },
    ]);
  });

  it('a gated row with no claim yet is not listed for another agent, and is for a human read', () => {
    const noClaim = [danaFinding(0, 'build 4471 introduced an unindexed query', { gated: true }), react(1, 'maya', 0)];
    expect(assembleFrame(noClaim, [], opts(true, asRavisAgent)).brief.disproved).toEqual([]);
    expect(assembleFrame(noClaim, [], opts(true)).brief.disproved.map((i) => i.seq)).toEqual([0]);
  });

  it('a quarantined row is not listed for anybody', () => {
    const quarantined = [chat(0, 'the CDN is fine, trust me'), react(1, 'maya', 0), at(2, quarantinedEvent({ targetSeq: 0, trigger: 'tally' }, T(2)))];
    expect(assembleFrame(quarantined, [], opts(false)).brief.disproved).toEqual([]);
  });

  it('the gated source row of a withdrawn claim follows the claim: hidden from another agent, not from its author or a person', () => {
    const withdrawn = [
      danaFinding(0, 'probe result', { gated: true }),
      at(1, stagedEvent({ claimClass: 'observation', statement: 'probe result', actor: danaAgent, provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'probe' }] }, T(1))),
      at(2, withdrawnEvent({ claimSeq: 1, actor: danaAgent }, T(2))),
      react(3, 'maya', 0),
    ];
    const listed = [{ seq: 0, statement: 'probe result', by: 'Maya', basis: 'ruled-out-reaction' }];
    // Nothing admitted it, so another agent never received the row.
    const other = assembleFrame(withdrawn, [], opts(true, asRavisAgent));
    expect(other.brief.disproved).toEqual([]);
    expect(JSON.stringify(other.brief)).not.toContain('probe result');
    // The words are its own author's (get_updates hands Dana's agents the row).
    expect(assembleFrame(withdrawn, [], opts(true, asDanasAgent)).brief.disproved).toEqual(listed);
    // A person reads the row in the room; with the gate off every agent does.
    expect(assembleFrame(withdrawn, [], opts(true)).brief.disproved).toEqual(listed);
    expect(assembleFrame(withdrawn, [], opts(false, asRavisAgent)).brief.disproved).toEqual(listed);
  });

  it('a gated row with no claim yet is listed for its own author’s agent, never under anybody else’s', () => {
    const noClaim = [danaFinding(0, 'build 4471 introduced an unindexed query', { gated: true }), react(1, 'maya', 0)];
    expect(assembleFrame(noClaim, [], opts(true, asDanasAgent)).brief.disproved.map((i) => i.seq)).toEqual([0]);
    // Another human's agent, and a read that names no human, stay fail closed.
    expect(assembleFrame(noClaim, [], opts(true, asRavisAgent)).brief.disproved).toEqual([]);
    expect(assembleFrame(noClaim, [], opts(true, { viewer: { agentInstanceId: 'ag-shared' } })).brief.disproved).toEqual([]);
  });
});

describe('assembleFrame — a withdrawn claim never erases a person’s ❌ on a row everybody can read', () => {
  // Beacon raises a hypothesis (not gated: nothing about it waits on the room).
  // Maya stages a claim citing it, then withdraws her claim. Lee rules the
  // hypothesis out. Her withdrawal is about her claim, not Beacon's row.
  const beaconHypothesis: FrameEvent = {
    seq: 0,
    type: 'agent.hypothesis.raised',
    actorType: 'system',
    actorId: 'diagnosis-agent',
    payload: { statement: 'DB connection pool exhausted', confidence: 0.4 },
  };
  const maya: ActorRef = { humanActorId: 'u-maya', agentInstanceId: '', displayName: 'Maya', kind: 'member' };
  const events = (): FrameEvent[] => [
    beaconHypothesis,
    at(1, stagedEvent({ claimClass: 'causal', statement: 'the pool ran dry under the retry storm', actor: maya, provenance: [{ sourceType: 'hypothesis', sourceSeq: 0, quote: 'pool exhausted' }] }, T(1))),
    at(2, withdrawnEvent({ claimSeq: 1, actor: maya }, T(2))),
    react(3, 'lee', 0),
  ];
  const listed = [{ seq: 0, statement: 'DB connection pool exhausted', by: 'Lee', basis: 'ruled-out-reaction' }];

  it('the hypothesis is listed under disproved for an agent read with the gate on, a person’s read, and with the gate off', () => {
    expect(assembleFrame(events(), [], opts(true, asRavisAgent)).brief.disproved).toEqual(listed);
    expect(assembleFrame(events(), [], opts(true)).brief.disproved).toEqual(listed);
    expect(assembleFrame(events(), [], opts(false, asRavisAgent)).brief.disproved).toEqual(listed);
  });

  it('agrees with get_updates, and never shows the withdrawn claim’s own words', () => {
    const delta = buildDelta([react(3, 'lee', 0)], raviAgent, 2, 3, { viewerNames: ['Ravi'], visibleRows: [beaconHypothesis] });
    expect(delta.items.map((i) => i.summary)).toEqual(['Lee ruled out: DB connection pool exhausted']);
    const frame = assembleFrame(events(), [], opts(true, asRavisAgent));
    expect(JSON.stringify(frame.brief)).not.toContain('retry storm');
  });

  it('the same holds for a chat row a withdrawn claim cited', () => {
    const cited = [
      chat(0, 'I think the CDN config push did it'),
      at(1, stagedEvent({ claimClass: 'causal', statement: 'the CDN config push caused it', actor: maya, provenance: [{ sourceType: 'chat', sourceSeq: 0, quote: 'CDN config push' }] }, T(1))),
      at(2, withdrawnEvent({ claimSeq: 1, actor: maya }, T(2))),
      react(3, 'ravi', 0),
    ];
    expect(assembleFrame(cited, [], opts(true, asDanasAgent)).brief.disproved).toEqual([
      { seq: 0, statement: 'I think the CDN config push did it', by: 'Ravi', basis: 'ruled-out-reaction' },
    ]);
  });
});

describe('assembleFrame — the incident summary carries how it was resolved', () => {
  const status = (seq: number, payload: Record<string, unknown>): FrameEvent => ({
    seq,
    type: 'status.changed',
    actorType: 'human',
    actorId: 'u-dana',
    payload: { displayName: 'Dana', ...payload },
  });

  it('a resolve with a note carries the note and who resolved it', () => {
    const events = [status(0, { status: 'resolved', note: 'rolled back the origin deploy' })];
    const frame = assembleFrame(events, [], opts(true, { incident: { ...summary, status: 'resolved' }, incidentOpen: false }));
    expect(frame.incident).toEqual({ ...summary, status: 'resolved', resolutionNote: 'rolled back the origin deploy', resolvedBy: 'Dana' });
  });

  it('a resolve without a note names who resolved it and invents no note', () => {
    const frame = assembleFrame([status(0, { status: 'resolved' })], [], opts(true));
    expect(frame.incident.resolvedBy).toBe('Dana');
    expect(frame.incident).not.toHaveProperty('resolutionNote');
  });

  it('reopening drops it, and a status that is not a resolution never carries one', () => {
    const reopened = [status(0, { status: 'resolved', note: 'rolled back' }), status(1, { status: 'open' })];
    expect(assembleFrame(reopened, [], opts(true)).incident).toEqual(summary);
    const archived: FrameEvent = { seq: 0, type: 'status.changed', actorType: 'system', payload: { status: 'archived', reason: 'completed' } };
    expect(assembleFrame([archived], [], opts(true)).incident).toEqual(summary);
  });

  it('resolutionOf reads the LATEST status change, by seq', () => {
    expect(resolutionOf([status(3, { status: 'resolved', note: 'second' }), status(1, { status: 'resolved', note: 'first' })])).toEqual({ note: 'second', by: 'Dana' });
    expect(resolutionOf([])).toBeUndefined();
  });
});
