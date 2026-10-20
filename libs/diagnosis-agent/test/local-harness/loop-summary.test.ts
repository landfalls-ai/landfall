// loop-summary.test.ts — node:test coverage for the incident loop's judgement:
// pass rate per check, median and p95, what is a flake and what is a failure,
// and what moved against a baseline. Pure functions, no stack needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregate,
  checkStats,
  classifyChecks,
  diffAggregates,
  exitCodeFor,
  fmtMs,
  longestFailStreak,
  parseBaseline,
  percentile,
  renderSummaryMarkdown,
  stats,
  verdictOf,
  type CheckRow,
  type IterationRow,
  type SummaryDoc,
} from '../../local-harness/loop/summary';

function check(id: string, verdict: 'pass' | 'fail', shortfall: string | null = null): CheckRow {
  return { id, verdict, shortfall: verdict === 'fail' ? shortfall ?? 'broken' : null, durationMs: 10, genuineEvidence: verdict === 'pass' };
}

function row(iteration: number, checks: CheckRow[], over: Partial<IterationRow> = {}): IterationRow {
  return {
    loopId: 'loop-test',
    iteration,
    tier: 't0',
    scenario: null,
    incidentId: `incident-${iteration}`,
    endedWith: 'archived',
    endedBy: 'harness',
    startedAt: '2026-10-19T10:00:00.000Z',
    wallMs: 60_000,
    exitCode: 0,
    checks,
    timings: {},
    counts: {},
    deliveries: [],
    childRunDir: `/runs/collab-${iteration}`,
    logPath: `/runs/loop/iter-${iteration}/run.log`,
    error: null,
    ...over,
  };
}

/** One row per letter: P = the check passed, F = it failed, - = it did not run. */
function history(id: string, letters: string): IterationRow[] {
  return [...letters].map((ch, i) => row(i + 1, ch === '-' ? [] : [check(id, ch === 'P' ? 'pass' : 'fail')]));
}

test('percentile: nearest rank, so three samples have the largest as their p95', () => {
  assert.equal(percentile([10, 20, 30], 95), 30);
  assert.equal(percentile([10, 20, 30], 50), 20);
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(percentile(twenty, 95), 19);
  assert.equal(percentile(twenty, 100), 20);
  assert.throws(() => percentile([], 95), /empty/);
});

test('stats: median of an even count is the rounded mean of the middle two; null for no samples', () => {
  assert.deepEqual(stats([4, 1, 3, 2]), { n: 4, min: 1, median: 3, p95: 4, max: 4 });
  assert.deepEqual(stats([5]), { n: 1, min: 5, median: 5, p95: 5, max: 5 });
  assert.equal(stats([]), null);
  assert.equal(stats([Number.NaN]), null);
});

test('longestFailStreak counts consecutive F only', () => {
  assert.equal(longestFailStreak('PPPP'), 0);
  assert.equal(longestFailStreak('FPFPF'), 1);
  assert.equal(longestFailStreak('PFFPFFF'), 3);
});

test('classifyChecks: one failure that passes the next time is a flake', () => {
  const { flakes, failures } = classifyChecks(history('note-broadcast', 'PPFPP'));
  assert.equal(failures.length, 0);
  assert.equal(flakes.length, 1);
  assert.equal(flakes[0].key, 't0/note-broadcast');
  assert.deepEqual(flakes[0].failedIterations, [3]);
  assert.equal(flakes[0].history, 'PPFPP');
});

test('classifyChecks: failing twice in a row is a failure, not a flake', () => {
  const { flakes, failures } = classifyChecks(history('note-broadcast', 'PFFP'));
  assert.equal(flakes.length, 0);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].streak, 2);
});

test('classifyChecks: alternating fail and pass never reaches two in a row', () => {
  const { flakes, failures } = classifyChecks(history('c', 'FPFPF'));
  assert.equal(failures.length, 0);
  assert.equal(flakes.length, 1);
});

test('classifyChecks: an iteration in which the check did not run neither extends nor resets a streak', () => {
  // Observed iterations 1 and 3 both failed, with the harness crashing before the play in 2.
  const { failures } = classifyChecks(history('c', 'F-F'));
  assert.equal(failures.length, 1);
  assert.deepEqual(failures[0].failedIterations, [1, 3]);
});

test('classifyChecks: all green is neither; checks of different scenarios are kept apart', () => {
  assert.deepEqual(classifyChecks(history('c', 'PPP')), { flakes: [], failures: [] });
  const rows = [
    row(1, [check('investigation-concluded', 'fail')], { tier: 't1', scenario: 'cache-stampede' }),
    row(1, [check('investigation-concluded', 'pass')], { tier: 't1', scenario: 'cloudfront-5xx' }),
    row(2, [check('investigation-concluded', 'pass')], { tier: 't1', scenario: 'cache-stampede' }),
    row(2, [check('investigation-concluded', 'fail')], { tier: 't1', scenario: 'cloudfront-5xx' }),
  ];
  const { flakes, failures } = classifyChecks(rows);
  assert.equal(failures.length, 0, 'one failure each in different scenarios is not two in a row');
  assert.deepEqual(flakes.map((f) => f.key), ['t1:cache-stampede/investigation-concluded', 't1:cloudfront-5xx/investigation-concluded']);
});

test('checkStats: pass rate and the last shortfall; a failing row names where to look', () => {
  const rows = [
    row(1, [check('a', 'pass'), check('b', 'fail', 'first reason')]),
    row(2, [check('a', 'pass'), check('b', 'fail', 'second reason')]),
    row(3, [check('a', 'fail', 'late'), check('b', 'pass')]),
  ];
  const { stats: s, problems } = checkStats(rows);
  const a = s.find((c) => c.id === 'a')!;
  assert.equal(a.passes, 2);
  assert.equal(a.runs, 3);
  assert.ok(Math.abs(a.passRate - 2 / 3) < 1e-9);
  const b = problems.get('t0/b')!;
  assert.equal(b.shortfall, 'second reason');
  assert.deepEqual(b.childRunDirs, ['/runs/collab-1', '/runs/collab-2']);
});

test('aggregate: medians ignore nulls, wallMs is a timing, deliveries pool every observer of every iteration', () => {
  const rows = [
    row(1, [check('a', 'pass')], {
      wallMs: 60_000,
      timings: { roomOpenToConcludedMs: 100_000, stagedToAdmittedMs: null },
      counts: { stopBlocks: 2 },
      deliveries: [{ play: 'note-broadcast', publisher: 'alice-1', observers: 2, delivered: 2, latenciesMs: [100, 300] }],
    }),
    row(2, [check('a', 'pass')], {
      wallMs: 62_000,
      timings: { roomOpenToConcludedMs: 140_000, stagedToAdmittedMs: null },
      counts: { stopBlocks: 4 },
      deliveries: [{ play: 'note-broadcast', publisher: 'alice-1', observers: 2, delivered: 2, latenciesMs: [200, 400] }],
    }),
    row(3, [check('a', 'pass')], { wallMs: 64_000, timings: { roomOpenToConcludedMs: 120_000 }, counts: { stopBlocks: 3 } }),
  ];
  const agg = aggregate(rows);
  assert.equal(agg.iterations, 3);
  assert.equal(agg.timings['t0/roomOpenToConcludedMs'].median, 120_000);
  assert.equal(agg.timings['t0/roomOpenToConcludedMs'].p95, 140_000);
  assert.equal(agg.timings['t0/wallMs'].median, 62_000);
  assert.equal('t0/stagedToAdmittedMs' in agg.timings, false, 'a timing that never happened is absent, not zero');
  assert.deepEqual(agg.deliveries['t0/note-broadcast'], { n: 4, min: 100, median: 250, p95: 400, max: 400 });
  assert.equal(agg.counts['t0/stopBlocks'].median, 3);
});

test('verdictOf and exitCodeFor: failures fail the loop, flakes do not, a single iteration cannot call a red check a flake', () => {
  const flaky = aggregate(history('c', 'PPFPP'));
  assert.equal(verdictOf(flaky), 'flaky');
  assert.equal(exitCodeFor(flaky), 0);
  const failing = aggregate(history('c', 'PFFP'));
  assert.equal(verdictOf(failing), 'failing');
  assert.equal(exitCodeFor(failing), 1);
  assert.equal(verdictOf(aggregate(history('c', 'PPP'))), 'clean');
  const single = aggregate(history('c', 'F'));
  assert.equal(verdictOf(single), 'failing', 'one iteration: a failed check cannot be shown to be intermittent');
  assert.equal(exitCodeFor(single), 1);
});

// ── diff ────────────────────────────────────────────────────────────────────

function loop(...specs: Array<{ letters: string; id?: string; timing?: number; count?: number; delivery?: number }>): IterationRow[] {
  const out: IterationRow[] = [];
  for (const spec of specs) {
    [...spec.letters].forEach((ch, i) =>
      out.push(
        row(i + 1, [check(spec.id ?? 'c', ch === 'P' ? 'pass' : 'fail')], {
          timings: spec.timing === undefined ? {} : { roomOpenToConcludedMs: spec.timing },
          counts: spec.count === undefined ? {} : { stopBlocks: spec.count },
          deliveries: spec.delivery === undefined ? [] : [{ play: 'note-broadcast', publisher: 'a', observers: 1, delivered: 1, latenciesMs: [spec.delivery] }],
          wallMs: 1000,
        }),
      ),
    );
  }
  return out;
}

test('diff: identical loops have an empty diff', () => {
  const a = aggregate(loop({ letters: 'PPP', timing: 100_000, delivery: 150, count: 2 }));
  const b = aggregate(loop({ letters: 'PPP', timing: 100_000, delivery: 150, count: 2 }));
  const d = diffAggregates(a, b, 'loop-base');
  assert.equal(d.empty, true);
  assert.equal(d.baselineLoopId, 'loop-base');
});

test('diff: green in the baseline and red now is a regression; the reverse is a recovery', () => {
  const now = aggregate([...history('broke', 'PFP'), ...history('fixed', 'PPP')].map((r, i) => ({ ...r, iteration: (i % 3) + 1 })));
  const base = aggregate([...history('broke', 'PPP'), ...history('fixed', 'PFP')].map((r, i) => ({ ...r, iteration: (i % 3) + 1 })));
  const d = diffAggregates(now, base);
  assert.deepEqual(d.regressed, [{ key: 't0/broke', baseline: '3/3', current: '2/3' }]);
  assert.deepEqual(d.recovered, [{ key: 't0/fixed', baseline: '2/3', current: '3/3' }]);
  assert.equal(d.empty, false);
});

test('diff: a median that moves more than 50 percent or more than 5 s is reported, a smaller move is not', () => {
  // Relative rule, on a short timing.
  const short = aggregate(loop({ letters: 'PPP', timing: 1000 }));
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', timing: 1400 })), short).timings.length, 0, '40 percent is under the line');
  const slower = diffAggregates(aggregate(loop({ letters: 'PPP', timing: 1600 })), short).timings;
  assert.equal(slower.length, 1);
  assert.equal(slower[0].key, 't0/roomOpenToConcludedMs');
  assert.equal(slower[0].delta, 600);
  // Absolute rule, on a long timing where 5 s is a few percent.
  const long = aggregate(loop({ letters: 'PPP', timing: 100_000 }));
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', timing: 105_100 })), long).timings.length, 1);
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', timing: 104_900 })), long).timings.length, 0);
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', timing: 94_900 })), long).timings.length, 1, 'faster counts as moved too');
});

test('diff: a 60 percent move of a 100 ms delivery is under the noise floor; the floor can be turned off', () => {
  const base = aggregate(loop({ letters: 'PPP', delivery: 100 }));
  const now = aggregate(loop({ letters: 'PPP', delivery: 160 }));
  assert.equal(diffAggregates(now, base).deliveries.length, 0);
  assert.equal(diffAggregates(now, base, null, { relative: 0.5, absoluteMs: 5000, floorMs: 0 }).deliveries.length, 1);
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', delivery: 400 })), base).deliveries.length, 1, 'a 300 ms move past the floor counts');
});

test('diff: counts need a share move AND at least one whole unit', () => {
  const base = aggregate(loop({ letters: 'PPP', count: 4 }));
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', count: 5 })), base).counts.length, 0);
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', count: 7 })), base).counts.length, 1);
  const zero = aggregate(loop({ letters: 'PPP', count: 0 }));
  assert.equal(diffAggregates(aggregate(loop({ letters: 'PPP', count: 0 })), zero).counts.length, 0);
});

test('diff: a timing or delivery that stopped happening is listed, and so is one that started', () => {
  const withDelivery = aggregate(loop({ letters: 'PPP', delivery: 100, timing: 1000 }));
  const without = aggregate(loop({ letters: 'PPP' }));
  const gone = diffAggregates(without, withDelivery);
  assert.deepEqual(gone.vanished, ['t0/note-broadcast', 't0/roomOpenToConcludedMs']);
  assert.equal(gone.empty, false);
  assert.deepEqual(diffAggregates(withDelivery, without).appeared, ['t0/note-broadcast', 't0/roomOpenToConcludedMs']);
});

test('diff: a check in only one of the loops is listed, not silently ignored', () => {
  const a = aggregate(history('only-now', 'PPP'));
  const b = aggregate(history('only-then', 'PPP'));
  const d = diffAggregates(a, b);
  assert.deepEqual(d.onlyInCurrent, ['t0/only-now']);
  assert.deepEqual(d.onlyInBaseline, ['t0/only-then']);
  assert.equal(d.empty, false);
});

test('parseBaseline: reads a summary.json, names the field when the file is something else', () => {
  const summary = JSON.parse(JSON.stringify({ loopId: 'loop-1', ...aggregate(history('c', 'PP')) }));
  const parsed = parseBaseline(summary);
  assert.equal(parsed.loopId, 'loop-1');
  assert.equal(parsed.aggregate.checks.length, 1);
  assert.throws(() => parseBaseline({ nothing: true }), /no "checks" array/);
  assert.throws(() => parseBaseline(null), /not a JSON object/);
});

// ── rendering ───────────────────────────────────────────────────────────────

function doc(rows: IterationRow[], over: Partial<SummaryDoc> = {}): SummaryDoc {
  const agg = aggregate(rows);
  return {
    loopId: 'loop-test',
    startedAt: '2026-10-19T10:00:00.000Z',
    endedAt: '2026-10-19T10:05:00.000Z',
    wallMs: 300_000,
    options: { tiers: ['t0'], iterations: rows.length },
    stoppedEarly: null,
    verdict: verdictOf(agg),
    diff: null,
    ...agg,
    ...over,
  };
}

test('renderSummaryMarkdown: names the flake and the failure with where to look, and never uses an em dash', () => {
  const rows = [
    row(1, [check('steady', 'pass'), check('flaky', 'fail', 'observer timed out'), check('broken', 'fail', 'never admitted')]),
    row(2, [check('steady', 'pass'), check('flaky', 'pass'), check('broken', 'fail', 'never admitted')]),
    row(3, [check('steady', 'pass'), check('flaky', 'pass'), check('broken', 'pass')]),
  ];
  const md = renderSummaryMarkdown(doc(rows), rows);
  assert.match(md, /^# Incident loop loop-test/);
  assert.match(md, /FAILING: 1 check\(s\) failed in two iterations in a row/);
  assert.match(md, /## Failures[\s\S]*`t0\/broken`[\s\S]*never admitted[\s\S]*\/runs\/collab-2/);
  assert.match(md, /## Flakes[\s\S]*`t0\/flaky`[\s\S]*observer timed out/);
  assert.match(md, /`t0\/steady` \| 3\/3 \| 100% \| PPP/);
  assert.equal(md.includes('—'), false, 'no em dash');
});

test('renderSummaryMarkdown: a diff block says so when nothing differs, and lists what moved when something did', () => {
  const rows = loop({ letters: 'PPP', timing: 160_000 });
  const base = aggregate(loop({ letters: 'PPP', timing: 100_000 }));
  const none = renderSummaryMarkdown(doc(rows, { diff: diffAggregates(aggregate(rows), aggregate(rows), 'loop-base') }), rows);
  assert.match(none, /## Against baseline loop-base\n\nNo differences/);
  const moved = renderSummaryMarkdown(doc(rows, { diff: diffAggregates(aggregate(rows), base, 'loop-base') }), rows);
  assert.match(moved, /Timings that moved[\s\S]*`t0\/roomOpenToConcludedMs` \| 1m40s \| 2m40s \| \+60%/);
});

test('fmtMs: milliseconds, seconds, minutes', () => {
  assert.equal(fmtMs(250), '250 ms');
  assert.equal(fmtMs(1500), '1.5 s');
  assert.equal(fmtMs(12_000), '12 s');
  assert.equal(fmtMs(125_000), '2m05s');
});
