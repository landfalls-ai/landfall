// human-only-events.spec.ts — feature 20260817-095429: the ONE list of timeline
// event types that only a human member session may append. Both consumers
// (the controller's 403 and the service's displayName stamping) read this
// helper, so the list cannot drift between them.
import { HUMAN_ONLY_EVENT_TYPES, isHumanOnlyEventType } from '../src';

describe('HUMAN_ONLY_EVENT_TYPES', () => {
  it('names resolution, pin/unpin, applied-externally, stage advance, and the room-context decisions', () => {
    expect([...HUMAN_ONLY_EVENT_TYPES].sort()).toEqual(
      [
        'category.changed',
        'remediation.applied-externally',
        'stage.changed',
        'status.changed',
        'widget.pinned',
        'widget.unpinned',
        // specs/20260921-101054-war-room-chat-context (T002)
        'context.attached',
        'context.detached',
        'steer.recorded',
        'beacon.listening.changed',
        'chat.reaction',
        'memory.proposal.decided',
        'related.judged',
        'repo.mapping.confirmed',
        // specs/20260921-190000-shared-canvas-wall
        'canvas.layout.saved',
        // 2026-09-28 (room copy and declare): the severity of record
        'severity.changed',
      ].sort(),
    );
  });
  it('leaves the agent-authored room-context types (step, proposal, suggestion, card) open to any principal', () => {
    for (const t of ['agent.step', 'memory.proposed', 'related.suggested', 'changes.observed']) {
      expect(isHumanOnlyEventType(t)).toBe(false);
    }
  });
  it("keeps a trigger's severity PROPOSAL open to the system while the decision is human-only", () => {
    expect(isHumanOnlyEventType('severity.changed')).toBe(true);
    expect(isHumanOnlyEventType('severity.proposed')).toBe(false);
  });
  it('classifies types', () => {
    for (const t of HUMAN_ONLY_EVENT_TYPES) expect(isHumanOnlyEventType(t)).toBe(true);
    for (const t of ['chat.message', 'edge.finding', 'agent.query', 'status', '']) expect(isHumanOnlyEventType(t)).toBe(false);
  });
});
