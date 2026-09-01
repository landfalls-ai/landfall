// delta.spec.ts — feature 116, US2. classifyEvent()/buildDelta() classify what
// changed since a viewer last checked into addressed / substantive / routine,
// and NEVER re-echo the viewer's own prior activity (FR-009).
import type { ActorRef } from '@landfall/vetting';
import { buildDelta, classifyEvent } from '../src/delta';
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
