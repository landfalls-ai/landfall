// agent-suggestion-counts.spec.ts — 2026-09-28: a responder's agent suggestion
// can be recorded as applied outside Landfall, so the manager brief's
// containment line counts it beside Beacon's lanes.
import type { TimelineEvent } from '@landfall/contracts';
import { agentSuggestionCounts } from './incident-reader';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): TimelineEvent => ({ seq, type, payload });

describe('agentSuggestionCounts', () => {
  it('counts open and applied agent suggestions, once each', () => {
    expect(
      agentSuggestionCounts([
        ev(1, 'edge.action.proposed', { description: 'drain the pool' }),
        ev(2, 'edge.action.proposed', { description: 'raise the threshold' }),
        ev(3, 'remediation.applied-externally', { sourceSeq: 1, action: 'drained it' }),
        ev(4, 'remediation.applied-externally', { sourceSeq: 1, action: 'again' }),
      ]),
    ).toEqual({ open: 1, applied: 1 });
  });

  it("ignores Beacon's suggestions (counted from the tracks) and records naming anything else", () => {
    expect(
      agentSuggestionCounts([
        ev(1, 'remediation.proposed', { remediationId: 'rem-1' }),
        ev(2, 'remediation.applied-externally', { sourceSeq: 1, remediationId: 'rem-1' }),
        ev(3, 'remediation.applied-externally', { sourceSeq: 99 }),
      ]),
    ).toEqual({ open: 0, applied: 0 });
  });
});
