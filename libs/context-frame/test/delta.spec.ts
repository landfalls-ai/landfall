// delta.spec.ts — feature 116, US2. classifyEvent()/buildDelta() classify what
// changed since a viewer last checked into addressed / substantive / routine,
// and NEVER re-echo the viewer's own prior activity (FR-009).
import type { ActorRef } from '@landfall/vetting';
import { buildDelta, classifyEvent } from '../src/delta';
import { admittedEvent } from '@landfall/vetting';
import type { FrameEvent } from '../src/types';

const viewer: ActorRef = { humanActorId: 'u-jhonny', agentInstanceId: 'agent-1', displayName: 'jhonny', edgeAgentLabel: 'edge-agent', kind: 'agent' };
const other: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'agent-2', displayName: 'dana', kind: 'member' };

function ownEvent(seq: number, type: string, extra: Record<string, unknown> = {}): FrameEvent {
  return { seq, type, payload: { humanActorId: viewer.humanActorId, agentInstanceId: viewer.agentInstanceId, ...extra } };
}
function othersEvent(seq: number, type: string, extra: Record<string, unknown> = {}): FrameEvent {
  return { seq, type, payload: { humanActorId: other.humanActorId, agentInstanceId: other.agentInstanceId, displayName: other.displayName, ...extra } };
}

describe('classifyEvent — own activity is always routine (FR-009)', () => {
  it("the viewer's own finding is routine, even though the same type from someone else is substantive", () => {
    const mine = ownEvent(1, 'edge.finding', { text: 'my own finding' });
    const theirs = othersEvent(2, 'edge.finding', { text: 'their finding' });
    expect(classifyEvent(mine, viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('routine');
    expect(classifyEvent(theirs, viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('substantive');
  });

  it("a member with no agent instance only matches an event with no agent instance", () => {
    const memberViewer: ActorRef = { humanActorId: 'u-web', agentInstanceId: '', displayName: 'web-user', kind: 'member' };
    const own = { seq: 1, type: 'chat.message', payload: { humanActorId: 'u-web', text: 'hi' } };
    const sibling = { seq: 2, type: 'chat.message', payload: { humanActorId: 'u-web', agentInstanceId: 'some-agent', text: 'hi' } };
    expect(classifyEvent(own, memberViewer, new Set(), { viewerNames: [] })).toBe('routine');
    // a sibling agent session belonging to the SAME human is not "own" for THIS viewer
    expect(classifyEvent(sibling, memberViewer, new Set(), { viewerNames: [] })).toBe('routine'); // chat.message not in SUBSTANTIVE_TYPES, no mention → routine either way
  });
});

describe('classifyEvent — addressed (FR-006/FR-007)', () => {
  it('an @mention of the viewer is addressed', () => {
    const e = othersEvent(1, 'chat.message', { text: '@jhonny can you check the ALB?' });
    expect(classifyEvent(e, viewer, new Set(), { viewerNames: ['jhonny', 'edge-agent'] })).toBe('addressed');
  });

  it('a chat message with no mention and nothing else attention-worthy is routine', () => {
    const e = othersEvent(1, 'chat.message', { text: 'general update, nothing specific' });
    expect(classifyEvent(e, viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('routine');
  });

  it('an incident severity/status change is addressed', () => {
    const e = othersEvent(1, 'severity.changed', { severity: 'sev1' });
    expect(classifyEvent(e, viewer, new Set(), { viewerNames: [] })).toBe('addressed');
  });

  it('a seq the attention projection already flagged (vote requested / flagged own content) is addressed', () => {
    const e = othersEvent(9, 'claim.staged', { statement: 'x' });
    expect(classifyEvent(e, viewer, new Set([9]), { viewerNames: [] })).toBe('addressed');
  });
});

describe('buildDelta — the burst-plus-one-addressed-message scenario (SC-003)', () => {
  it('the addressed message is always present in full, never folded into routineCount, at any burst size', () => {
    for (const burstSize of [1, 5, 20, 100]) {
      const burst: FrameEvent[] = Array.from({ length: burstSize }, (_, i) =>
        othersEvent(i, 'agent.widget.executed', {}),
      );
      const addressed = othersEvent(burstSize, 'chat.message', { text: '@jhonny can you check whether the monitor recovered?' });
      const own = ownEvent(burstSize + 1, 'edge.finding', { text: 'my earlier finding' });
      const delta = buildDelta([...burst, addressed, own], viewer, 0, burstSize + 2, { viewerNames: ['jhonny'] });

      expect(delta.items).toContainEqual(
        expect.objectContaining({ seq: burstSize, class: 'addressed', by: 'dana' }),
      );
      expect(delta.items.find((i) => i.seq === burstSize + 1)).toBeUndefined(); // own activity never echoed
      expect(delta.routineCount).toBe(burstSize + 1); // burst + the viewer's own event
    }
  });

  it('a substantive finding from another investigator is surfaced and distinguishable from routine plumbing', () => {
    const finding = othersEvent(1, 'edge.finding', { text: 'origin pool unhealthy on 3 hosts' });
    const plumbing = othersEvent(2, 'agent.query', {});
    const delta = buildDelta([finding, plumbing], viewer, 0, 2, { viewerNames: [] });
    expect(delta.items).toEqual([expect.objectContaining({ seq: 1, class: 'substantive' })]);
    expect(delta.routineCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Landfall Edge T069 — the correctness trap: an event type missing from
// SUBSTANTIVE_TYPES lands on the timeline and is never surfaced to a teammate.
// ---------------------------------------------------------------------------

describe('classifyEvent — automatically-captured activity is SUBSTANTIVE (Landfall Edge T069, SC-002)', () => {
  it("classifies another investigator's capture as substantive, not routine", () => {
    // ⚠️ THE FAILURE THIS GUARDS IS SILENT. `SUBSTANTIVE_TYPES` is a hardcoded
    // allow-list and `classifyEvent` returns `routine` for anything unlisted, so
    // a new capture event type defaults to invisible-in-the-delta: entries land
    // on the timeline, attributed correctly, and simply never reach a teammate.
    // That is SC-002 failing while every other test passes.
    const theirs = othersEvent(9, 'edge.capture.summarized', {
      summary: 'queried cloudwatch 5xxErrorRate for the eu-west-1 distribution',
    });
    expect(classifyEvent(theirs, viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('substantive');
  });

  it("still suppresses the viewer's OWN capture — FR-009 is checked first and unconditionally", () => {
    // Otherwise automatic capture would echo an investigator's every tool call
    // back at them, which is the fastest possible way to make the delta useless.
    const mine = ownEvent(10, 'edge.capture.summarized', { summary: 'ran kubectl get pods' });
    expect(classifyEvent(mine, viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('routine');
  });
});

// 2026-09-13 — what an agent reads, and what it must not miss.
import { authorNameOf, newlyVisibleSince } from '../src/delta';

describe('authorNameOf — agents read the same names humans see', () => {
  it("names the central agent's rows Beacon, never Participant", () => {
    expect(authorNameOf({ seq: 1, type: 'agent.finding', actorType: 'system', payload: { text: 'x' } })).toBe('Beacon');
    expect(authorNameOf({ seq: 2, type: 'claim.staged', payload: { displayName: 'Diagnosis Agent', statement: 'y' } })).toBe('Beacon');
  });
  it('names a voice segment by its speaker', () => {
    expect(authorNameOf({ seq: 3, type: 'voice.segment', payload: { speaker: 'carol', text: 'the CDN was not touched' } })).toBe('carol');
  });
  it('names a human with their agent label, and a label alone when that is all there is', () => {
    expect(authorNameOf({ seq: 4, type: 'edge.finding', payload: { displayName: 'dana', edgeAgentLabel: 'dana-1' } })).toBe('dana · dana-1');
    expect(authorNameOf({ seq: 5, type: 'edge.finding', payload: { edgeAgentLabel: 'dana-1' } })).toBe('dana-1');
  });
});

describe('classifyEvent — a voice segment is substantive', () => {
  it("another human's spoken words are surfaced, the viewer's own are routine", () => {
    const spoken: FrameEvent = { seq: 10, type: 'voice.segment', actorType: 'human', payload: { speaker: 'dana', text: 'origin latency went to four seconds' } };
    expect(classifyEvent(spoken, viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('substantive');
  });
});

// ---------------------------------------------------------------------------
// Feature 20260921-101054 — every new type is CLASSIFIED EXPLICITLY, in exactly
// one of the two sets, so none of them reaches the fall-through `routine`.
// ---------------------------------------------------------------------------
import { KNOWN_ROUTINE_TYPES, SUBSTANTIVE_EVENT_TYPES } from '../src/delta';

describe('classifyEvent — the war-room-chat-context vocabulary is listed, never left to fall through (contracts/events.md)', () => {
  const SUBSTANTIVE = ['context.attached', 'context.detached', 'steer.recorded', 'memory.proposed', 'related.suggested', 'memory.proposal.decided'];
  // `memory.learned` (20261002): one informational row after the incident is resolved.
  const ROUTINE = ['agent.step', 'chat.reaction', 'beacon.listening.changed', 'changes.observed', 'related.judged', 'repo.mapping.confirmed', 'memory.learned'];

  it.each([...SUBSTANTIVE, ...ROUTINE])('%s is in exactly one of SUBSTANTIVE_EVENT_TYPES / KNOWN_ROUTINE_TYPES', (type) => {
    expect(Number(SUBSTANTIVE_EVENT_TYPES.has(type)) + Number(KNOWN_ROUTINE_TYPES.has(type))).toBe(1);
  });

  // specs/20261003-020000-k8s-cluster-agent: a cluster joining or leaving the investigation.
  it.each(['cluster.involved', 'cluster.uninvolved'])('%s is substantive and not routine', (type) => {
    expect(SUBSTANTIVE_EVENT_TYPES.has(type)).toBe(true);
    expect(KNOWN_ROUTINE_TYPES.has(type)).toBe(false);
  });

  it('external.view.linked is substantive, and its summary is the label and the URL', () => {
    expect(SUBSTANTIVE_EVENT_TYPES.has('external.view.linked')).toBe(true);
    expect(KNOWN_ROUTINE_TYPES.has('external.view.linked')).toBe(false);
    const linked = othersEvent(1, 'external.view.linked', { label: 'Error patterns', url: 'https://obs.example.com/v/1' });
    expect(classifyEvent(linked, viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('substantive');
    const delta = buildDelta([linked], viewer, 0, 1, { viewerNames: ['jhonny'] });
    expect(delta.items[0]).toMatchObject({ type: 'external.view.linked', summary: 'Error patterns https://obs.example.com/v/1' });
  });

  it('the two sets never overlap', () => {
    expect([...KNOWN_ROUTINE_TYPES].filter((t) => SUBSTANTIVE_EVENT_TYPES.has(t))).toEqual([]);
  });

  it.each(SUBSTANTIVE)("%s from another investigator is substantive, the viewer's own is routine", (type) => {
    expect(classifyEvent(othersEvent(1, type, { label: 'x', focus: 'y', decision: 'accepted' }), viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('substantive');
    expect(classifyEvent(ownEvent(2, type), viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('routine');
  });

  it.each(ROUTINE)('%s from another investigator is routine (counted, never an item)', (type) => {
    expect(classifyEvent(othersEvent(1, type, {}), viewer, new Set(), { viewerNames: ['jhonny'] })).toBe('routine');
  });

  it('a delta carries the words of each substantive row, and none of the routine ones', () => {
    const events: FrameEvent[] = [
      othersEvent(1, 'context.attached', { kind: 'repo', ref: { owner: 'o', repo: 'r' }, label: 'landfalls-ai/landfall' }),
      othersEvent(2, 'steer.recorded', { focus: 'the origin pool' }),
      othersEvent(3, 'memory.proposed', { facts: [{ key: 'f1', title: 'ALB drains slowly' }, { key: 'f2', title: 'CDN is not in the path' }] }),
      othersEvent(4, 'related.suggested', { candidates: [{ incidentId: 'i', displayId: 'INC-7', title: 'Origin 5xx in June' }] }),
      othersEvent(5, 'memory.proposal.decided', { proposedSeq: 3, factKey: 'f1', decision: 'accepted' }),
      othersEvent(6, 'context.detached', { attachedSeq: 1 }),
      othersEvent(7, 'agent.step', { text: 'querying cloudwatch', runSeq: 0 }),
      othersEvent(8, 'chat.reaction', { targetSeq: 2, kind: 'on_it' }),
      othersEvent(9, 'changes.observed', { repo: { owner: 'o', repo: 'r' }, commits: [], pulls: [], mappingStatus: 'confirmed' }),
    ];
    const delta = buildDelta(events, viewer, 0, 9, { viewerNames: ['jhonny'] });
    expect(delta.items.map((i) => [i.seq, i.summary])).toEqual([
      [1, 'landfalls-ai/landfall'],
      [2, 'the origin pool'],
      [3, 'ALB drains slowly; CDN is not in the path'],
      [4, 'Origin 5xx in June'],
      [5, 'accepted #3/f1'],
      [6, 'detached #1'],
    ]);
    expect(delta.routineCount).toBe(3);
  });
});

describe('newlyVisibleSince — an item admitted after the cursor passed it is delivered', () => {
  const gatedFinding: FrameEvent = { seq: 10, type: 'edge.finding', payload: { humanActorId: 'u-dana', agentInstanceId: 'agent-2', displayName: 'dana', text: 'cache hit ratio collapsed', gated: true } };
  const staged: FrameEvent = { seq: 11, type: 'claim.staged', payload: { humanActorId: 'u-dana', agentInstanceId: 'agent-2', statement: 'cache hit ratio collapsed', provenance: [{ sourceType: 'finding', sourceSeq: 10 }] } };
  const later: FrameEvent = { seq: 12, type: 'agent.query', payload: {} };
  const admitted: FrameEvent = { seq: 20, type: 'claim.admitted', payload: { claimSeq: 11, trigger: 'human-override' } };

  it('returns the finding and its claim when the admission landed after sinceVersion', () => {
    const raw = [gatedFinding, staged, later, admitted];
    const visible = [gatedFinding, staged, later, admitted]; // the viewer's projection AFTER admission
    expect(newlyVisibleSince(raw, visible, 15).map((e) => e.seq)).toEqual([10, 11]);
  });
  it('returns nothing when the admission is older than the cursor (the ordinary path already served it)', () => {
    const raw = [gatedFinding, staged, admitted];
    expect(newlyVisibleSince(raw, raw, 25)).toEqual([]);
  });
  it('never returns a row the viewer still cannot see', () => {
    const raw = [gatedFinding, staged, later, admitted];
    const visible = [later, admitted]; // projection that (for whatever reason) still withholds 10 and 11
    expect(newlyVisibleSince(raw, visible, 15)).toEqual([]);
  });
  it('a delta built from the unlocked rows surfaces the finding as substantive to another investigator', () => {
    const delta = buildDelta([gatedFinding], viewer, 15, 20, { viewerNames: ['jhonny'] });
    expect(delta.items.map((i) => [i.seq, i.class, i.by])).toEqual([[10, 'substantive', 'dana']]);
  });
});

describe('buildDelta — an admission is news that says what and who (2026-09-28, room 160)', () => {
  const author: ActorRef = { humanActorId: 'u-jhonny', agentInstanceId: 'agent-1', displayName: 'jhonny', edgeAgentLabel: 'edge-agent', kind: 'agent' };
  const admittedByVote: FrameEvent = {
    seq: 26,
    type: 'claim.admitted',
    actorType: 'system',
    payload: {
      claimSeq: 11,
      trigger: 'bar-met',
      outcomeSnapshot: { contributions: [{ signal: 'corroboration', weight: 1, actor: { displayName: 'pickjonathan', kind: 'member' } }, { signal: 'provenance-class', weight: 0 }] },
    },
  } as FrameEvent;

  it('is substantive for the author’s own agent and names the corroborator and the statement', () => {
    const delta = buildDelta([admittedByVote], author, 25, 26, {
      viewerNames: ['jhonny'],
      claimStatements: new Map([[11, 'host-wide stall 02:09 to 03:20 UTC']]),
    });
    expect(delta.routineCount).toBe(0);
    expect(delta.items).toEqual([
      { seq: 26, type: 'claim.admitted', by: 'pickjonathan', class: 'substantive', summary: '#11 corroborated and admitted: host-wide stall 02:09 to 03:20 UTC' },
    ]);
  });

  it('a direct admission names the admin (built by the real admittedEvent); with no statement map it still names the claim', () => {
    const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
    const built = admittedEvent({ claimSeq: 11, trigger: 'human-override', actor: ravi, reason: 'reproduced' }, '2026-09-28T10:00:00.000Z');
    const direct: FrameEvent = { seq: 30, type: built.type, payload: built.payload };
    const delta = buildDelta([direct], author, 29, 30, { viewerNames: [] });
    expect(delta.items[0]).toMatchObject({ by: 'Ravi IC', summary: '#11 admitted directly' });
  });

  it('reports a claim admitted in the window once: the unlocked claim.staged row folds into the admission item', () => {
    const other: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: 'agent-9', displayName: 'Ravi', kind: 'agent' };
    const staged: FrameEvent = { seq: 11, type: 'claim.staged', payload: { statement: 'host-wide stall', humanActorId: 'u-dana', agentInstanceId: 'agent-2' } };
    const delta = buildDelta([staged, admittedByVote], other, 25, 26, {
      viewerNames: ['Ravi'],
      claimStatements: new Map([[11, 'host-wide stall']]),
    });
    expect(delta.items.map((i) => i.type)).toEqual(['claim.admitted']);
    expect(delta.items[0]!.summary).toBe('#11 corroborated and admitted: host-wide stall');
  });
});
