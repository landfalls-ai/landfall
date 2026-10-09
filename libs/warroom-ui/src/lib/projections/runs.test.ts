import type { IncidentEvent } from '../../api/incidents';
import { activeRun, beaconState, projectRuns } from './runs';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): IncidentEvent => ({
  seq,
  type,
  payload,
});

describe('projectRuns', () => {
  it('returns no runs for an empty or run-less timeline', () => {
    expect(projectRuns([])).toEqual([]);
    expect(projectRuns([ev(1, 'chat.message', { text: 'hi' })])).toEqual([]);
  });

  it('folds start, steps, queries and the terminal event into one run', () => {
    const runs = projectRuns([
      ev(1, 'incident.opened'),
      ev(2, 'agent.run.started', { model: 'qwen (ollama)', focus: 'cache', focusedBy: { humanActorId: 'h-a', displayName: 'Alice' } }),
      ev(3, 'agent.step', { text: 'Querying core-api error rate', runSeq: 2 }),
      ev(4, 'agent.query', { resource: 'logs' }),
      ev(5, 'agent.step', { text: 'Reading recent deploys', runSeq: 2 }),
      ev(6, 'agent.run.concluded'),
      ev(7, 'chat.message', { text: 'ok' }),
    ]);
    expect(runs).toHaveLength(1);
    const [r] = runs;
    expect(r.startedSeq).toBe(2);
    expect(r.status).toBe('concluded');
    expect(r.endedSeq).toBe(6);
    expect(r.steps).toEqual([
      { seq: 3, text: 'Querying core-api error rate' },
      { seq: 5, text: 'Reading recent deploys' },
    ]);
    expect(r.querySeqs).toEqual([4]);
    expect(r.model).toBe('qwen (ollama)');
    expect(r.focus).toBe('cache');
    expect(r.focusedBy).toEqual({ humanActorId: 'h-a', displayName: 'Alice' });
  });

  it('keeps two runs apart and marks a gaveup', () => {
    const runs = projectRuns([
      ev(1, 'agent.run.started'),
      ev(2, 'agent.query', {}),
      ev(3, 'agent.run.gaveup', { error: 'timeout' }),
      ev(4, 'agent.run.started'),
      ev(5, 'agent.step', { text: 'again', runSeq: 4 }),
    ]);
    expect(runs.map((r) => [r.startedSeq, r.status, r.endedSeq])).toEqual([
      [1, 'gaveup', 3],
      [4, 'running', undefined],
    ]);
    expect(runs[0].querySeqs).toEqual([2]);
    expect(runs[0].steps).toEqual([]);
    expect(runs[1].steps).toEqual([{ seq: 5, text: 'again' }]);
  });

  it('attaches a step to the run its runSeq names, and a step without runSeq to the open run', () => {
    const runs = projectRuns([
      ev(1, 'agent.run.started'),
      ev(2, 'agent.run.concluded'),
      ev(3, 'agent.run.started'),
      ev(4, 'agent.step', { text: 'late step for run 1', runSeq: 1 }),
      ev(5, 'agent.step', { text: 'untagged' }),
    ]);
    expect(runs[0].steps).toEqual([{ seq: 4, text: 'late step for run 1' }]);
    expect(runs[1].steps).toEqual([{ seq: 5, text: 'untagged' }]);
  });

  it('ignores a step or query with no run open', () => {
    const runs = projectRuns([
      ev(1, 'agent.step', { text: 'orphan' }),
      ev(2, 'agent.query', {}),
      ev(3, 'agent.run.started'),
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0].steps).toEqual([]);
    expect(runs[0].querySeqs).toEqual([]);
  });

  it('sorts by seq so an out-of-order input folds the same way', () => {
    const inOrder = projectRuns([ev(1, 'agent.run.started'), ev(2, 'agent.step', { text: 'a' }), ev(3, 'agent.run.concluded')]);
    const shuffled = projectRuns([ev(3, 'agent.run.concluded'), ev(1, 'agent.run.started'), ev(2, 'agent.step', { text: 'a' })]);
    expect(shuffled).toEqual(inOrder);
  });
});

describe('activeRun', () => {
  it('is the last run only while it is running', () => {
    expect(activeRun([ev(1, 'agent.run.started')])?.startedSeq).toBe(1);
    expect(activeRun([ev(1, 'agent.run.started'), ev(2, 'agent.run.concluded')])).toBeUndefined();
    expect(activeRun([ev(1, 'agent.run.started'), ev(2, 'agent.run.gaveup'), ev(3, 'agent.run.started')])?.startedSeq).toBe(3);
    expect(activeRun([])).toBeUndefined();
  });
});

describe('beaconState', () => {
  it('is idle with nothing going on', () => {
    expect(beaconState([])).toBe('idle');
    expect(beaconState([ev(1, 'agent.run.started'), ev(2, 'agent.run.concluded')])).toBe('idle');
  });

  it('is investigating while a run is open, even if a reaction is pending', () => {
    expect(beaconState([ev(1, 'agent.run.started'), ev(2, 'agent.reaction', { sourceSeq: 1 })])).toBe('investigating');
  });

  it('is replying when a reaction marker is newer than the last agent message', () => {
    expect(beaconState([ev(1, 'chat.message', { text: '@Beacon?' }), ev(2, 'agent.reaction', { sourceSeq: 1 })])).toBe('replying');
    expect(
      beaconState([
        ev(1, 'chat.message', { text: '@Beacon?' }),
        ev(2, 'agent.reaction', { sourceSeq: 1 }),
        ev(3, 'agent.message', { text: 'answer' }),
      ]),
    ).toBe('idle');
  });
});
