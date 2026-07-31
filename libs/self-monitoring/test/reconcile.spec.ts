// reconcile.spec.ts (T041) — the gap diff that makes silence distinguishable
// from health (US3 / FR-011).
import { diffAlarmHistory, type DiffOptions } from '../src/reconcile';

const KEY = 'arn:aws:cloudwatch:us-east-1:1:alarm:landfall-dev-log-ingest-daily';
const NAME = 'landfall-dev-log-ingest-daily';

const window: DiffOptions = {
  windowStart: new Date('2026-07-30T00:00:00.000Z'),
  windowEnd: new Date('2026-07-31T00:00:00.000Z'),
};

const transitionAt = (at: string) => ({ alarmName: NAME, alarmKey: KEY, transitionedAt: at });

describe('diffAlarmHistory', () => {
  it('reports a transition AWS knows about that Landfall never recorded', () => {
    expect(diffAlarmHistory([transitionAt('2026-07-30T22:41:00.000Z')], [], window)).toEqual([
      {
        alarmKey: KEY,
        alarmName: NAME,
        missedTransitionAt: '2026-07-30T22:41:00.000Z',
      },
    ]);
  });

  it('reports NO gap when Landfall recorded a matching raise', () => {
    expect(
      diffAlarmHistory(
        [transitionAt('2026-07-30T22:41:00.000Z')],
        [{ alarmKey: KEY, firedAt: '2026-07-30T22:41:00.000Z' }],
        window,
      ),
    ).toEqual([]);
  });

  it('tolerates small clock/formatting slop when matching', () => {
    expect(
      diffAlarmHistory(
        [transitionAt('2026-07-30T22:41:00.000Z')],
        [{ alarmKey: KEY, firedAt: '2026-07-30T22:41:30.000Z' }],
        window,
      ),
    ).toEqual([]);
  });

  it('does NOT match a raise far outside the tolerance', () => {
    expect(
      diffAlarmHistory(
        [transitionAt('2026-07-30T22:41:00.000Z')],
        [{ alarmKey: KEY, firedAt: '2026-07-30T20:00:00.000Z' }],
        window,
      ),
    ).toHaveLength(1);
  });

  it('does not match a raise recorded under a DIFFERENT alarm key', () => {
    expect(
      diffAlarmHistory(
        [transitionAt('2026-07-30T22:41:00.000Z')],
        [{ alarmKey: 'some:other:key', firedAt: '2026-07-30T22:41:00.000Z' }],
        window,
      ),
    ).toHaveLength(1);
  });

  it('ignores transitions before the window', () => {
    expect(diffAlarmHistory([transitionAt('2026-07-01T00:00:00.000Z')], [], window)).toEqual([]);
  });

  it('ignores transitions after the window', () => {
    expect(diffAlarmHistory([transitionAt('2026-08-05T00:00:00.000Z')], [], window)).toEqual([]);
  });

  it('is idempotent: the same transition reported twice yields ONE gap', () => {
    const at = '2026-07-30T22:41:00.000Z';
    expect(diffAlarmHistory([transitionAt(at), transitionAt(at)], [], window)).toHaveLength(1);
  });

  it('re-running the sweep over the same inputs yields the identical result', () => {
    const transitions = [transitionAt('2026-07-30T22:41:00.000Z')];
    const first = diffAlarmHistory(transitions, [], window);
    const second = diffAlarmHistory(transitions, [], window);
    expect(second).toEqual(first);
  });

  it('reports each distinct missed transition separately', () => {
    const gaps = diffAlarmHistory(
      [transitionAt('2026-07-30T10:00:00.000Z'), transitionAt('2026-07-30T22:41:00.000Z')],
      [{ alarmKey: KEY, firedAt: '2026-07-30T10:00:00.000Z' }],
      window,
    );
    expect(gaps).toHaveLength(1);
    expect(gaps[0].missedTransitionAt).toBe('2026-07-30T22:41:00.000Z');
  });

  it('skips unparseable timestamps on both sides rather than throwing', () => {
    expect(() =>
      diffAlarmHistory(
        [transitionAt('not-a-date')],
        [{ alarmKey: KEY, firedAt: 'also-not-a-date' }],
        window,
      ),
    ).not.toThrow();
    expect(diffAlarmHistory([transitionAt('not-a-date')], [], window)).toEqual([]);
  });

  it('finds nothing when AWS reports nothing — silence here is genuine', () => {
    expect(diffAlarmHistory([], [{ alarmKey: KEY, firedAt: '2026-07-30T10:00:00.000Z' }], window)).toEqual([]);
  });
});
