import { joinDisplay } from './onCallJoinDisplay';
import type { JoinStatus } from '../api';

describe('joinDisplay (#453 — every JoinStatus value is painted explicitly)', () => {
  it('paints a present responder as joined', () => {
    expect(joinDisplay('joined-present')).toEqual({ tone: 'success', label: 'joined' });
  });

  it('paints a responder who came and went as left, not as absent', () => {
    expect(joinDisplay('joined-left')).toEqual({ tone: 'warning', label: 'left' });
  });

  // The regression this ticket exists for: before #453 the ternary chain had no
  // `acknowledged` branch, so a responder who answered the page fell through to
  // the not-joined default and the page reported them as silent.
  it('paints an acknowledged responder as acknowledged, NEVER as "not joined"', () => {
    const d = joinDisplay('acknowledged');
    expect(d.label).toBe('acknowledged');
    expect(d.label).not.toBe('not joined');
    expect(d.tone).toBe('accent');
  });

  it('paints a responder with no presence and no ack as not joined', () => {
    expect(joinDisplay('not-joined')).toEqual({ tone: 'neutral', label: 'not joined' });
  });

  it('gives every JoinStatus value a distinct, non-empty label', () => {
    const all: JoinStatus[] = ['not-joined', 'acknowledged', 'joined-present', 'joined-left'];
    const labels = all.map((j) => joinDisplay(j).label);
    expect(labels.every((l) => l.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(all.length);
  });
});
