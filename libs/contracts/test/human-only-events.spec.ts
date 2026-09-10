// human-only-events.spec.ts — feature 20260817-095429: the ONE list of timeline
// event types that only a human member session may append. Both consumers
// (the controller's 403 and the service's displayName stamping) read this
// helper, so the list cannot drift between them.
import { HUMAN_ONLY_EVENT_TYPES, isHumanOnlyEventType } from '../src';

describe('HUMAN_ONLY_EVENT_TYPES', () => {
  it('names resolution, pin/unpin, applied-externally, and stage advance', () => {
    expect([...HUMAN_ONLY_EVENT_TYPES].sort()).toEqual(
      [
        'category.changed',
        'remediation.applied-externally',
        'stage.changed',
        'status.changed',
        'widget.pinned',
        'widget.unpinned',
      ].sort(),
    );
  });
  it('classifies types', () => {
    for (const t of HUMAN_ONLY_EVENT_TYPES) expect(isHumanOnlyEventType(t)).toBe(true);
    for (const t of ['chat.message', 'edge.finding', 'agent.query', 'status', '']) expect(isHumanOnlyEventType(t)).toBe(false);
  });
});
