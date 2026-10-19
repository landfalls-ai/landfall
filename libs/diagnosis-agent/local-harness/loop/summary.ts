// loop/summary.ts — what the incident loop concludes from its rows.
//
// Everything here is a pure function over `IterationRow`s (one per iteration per
// tier per scenario, as `iterations.jsonl` stores them), so it is unit-tested
// without a stack: pass rate per check, median and p95 of every timing, which
// checks are flaky and which are failing, and what moved against a baseline.
//
// The rule that matters, from REPEAT-INCIDENTS-PLAN.md section 7: a check that
// fails in one iteration and not in the next is a FLAKE (a row to triage, not a
// verdict). It becomes a FAILURE only when it fails in two consecutive
// iterations. "Consecutive" is counted over the iterations in which the check
// was observed at all: a check that did not run in an iteration (the harness
// crashed before its play) neither extends nor resets a streak.

export type Tier = 't0' | 't1' | 't2' | 't4';

/** One check as the loop stores it; `Check` from report.ts without its evidence
 * pointer, which only means something next to the harness's own report. */
export interface CheckRow {
  id: string;
  verdict: 'pass' | 'fail';
  shortfall: string | null;
  durationMs: number;
  genuineEvidence: boolean;
}

/** Publish-to-first-sighting for one shared item: every observer's latency, so
 * the summary can pool them across iterations instead of averaging averages. */
export interface DeliveryDigest {
  play: string;
  publisher: string;
  observers: number;
  delivered: number;
  latenciesMs: number[];
}

export interface IterationRow {
  loopId: string;
  /** 1-based. */
  iteration: number;
  tier: Tier;
  /** Registry or practice key; null for t0, which makes its own room. */
  scenario: string | null;
  incidentId: string | null;
  /** The room's status after the iteration: resolved, archived, practice-ended, keep or unknown. */
  endedWith: string;
  /** Who ended the room: the harness itself, the runner's fallback, the practice end route, or nobody. */
  endedBy: 'harness' | 'runner' | 'practice' | 'none';
  startedAt: string;
  wallMs: number;
  exitCode: number | null;
  checks: CheckRow[];
  /** Milliseconds; null when the thing never happened in this room. */
  timings: Record<string, number | null>;
  /** Unitless numbers (interruptions, prompts). */
  counts: Record<string, number>;
  deliveries: DeliveryDigest[];
  childRunDir: string | null;
  logPath: string;
  /** A runner-level failure (child crash, timeout, no report); null otherwise. */
  error: string | null;
}

export interface Stats {
  n: number;
  min: number;
  median: number;
  p95: number;
  max: number;
}

export function groupOf(row: Pick<IterationRow, 'tier' | 'scenario'>): string {
  return row.scenario ? `${row.tier}:${row.scenario}` : row.tier;
}

export function checkKey(row: Pick<IterationRow, 'tier' | 'scenario'>, checkId: string): string {
  return `${groupOf(row)}/${checkId}`;
}

/** Nearest-rank percentile over an ascending list: the smallest value that at
 * least p percent of the samples are at or below. For three samples p95 is the
 * largest, which is the honest answer for so few runs. */
export function percentile(sortedAscending: number[], p: number): number {
  if (sortedAscending.length === 0) throw new Error('percentile of an empty list');
  const rank = Math.max(1, Math.ceil((p / 100) * sortedAscending.length));
  return sortedAscending[Math.min(rank, sortedAscending.length) - 1];
}

export function stats(values: number[]): Stats | null {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  const sorted = [...finite].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return { n: sorted.length, min: sorted[0], median, p95: percentile(sorted, 95), max: sorted[sorted.length - 1] };
}

// ── checks: pass rate, flakes, failures ─────────────────────────────────────

export interface CheckStat {
  key: string;
  group: string;
  id: string;
  runs: number;
  passes: number;
  fails: number;
  passRate: number;
  /** One letter per observed iteration, in order: P or F. */
  history: string;
  failedIterations: number[];
  lastShortfall: string | null;
}

export interface CheckProblem {
  key: string;
  history: string;
  failedIterations: number[];
  /** Longest run of consecutive failures. */
  streak: number;
  shortfall: string | null;
  /** Where to look: the child harness's run directory for each failing iteration. */
  childRunDirs: string[];
}

export function longestFailStreak(history: string): number {
  let best = 0;
  let run = 0;
  for (const ch of history) {
    run = ch === 'F' ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

interface CheckAccumulator {
  stat: CheckStat;
  dirs: string[];
}

export function checkStats(rows: IterationRow[]): { stats: CheckStat[]; problems: Map<string, CheckProblem> } {
  const acc = new Map<string, CheckAccumulator>();
  for (const row of rows) {
    const seenInRow = new Set<string>();
    for (const c of row.checks) {
      const key = checkKey(row, c.id);
      // The same check twice in one row would double-count the iteration.
      if (seenInRow.has(key)) continue;
      seenInRow.add(key);
      let a = acc.get(key);
      if (!a) {
        a = {
          stat: { key, group: groupOf(row), id: c.id, runs: 0, passes: 0, fails: 0, passRate: 0, history: '', failedIterations: [], lastShortfall: null },
          dirs: [],
        };
        acc.set(key, a);
      }
      a.stat.runs += 1;
      a.stat.history += c.verdict === 'pass' ? 'P' : 'F';
      if (c.verdict === 'pass') {
        a.stat.passes += 1;
      } else {
        a.stat.fails += 1;
        a.stat.failedIterations.push(row.iteration);
        a.stat.lastShortfall = c.shortfall;
        if (row.childRunDir) a.dirs.push(row.childRunDir);
      }
    }
  }
  const out: CheckStat[] = [];
  const problems = new Map<string, CheckProblem>();
  for (const [key, a] of acc) {
    a.stat.passRate = a.stat.runs === 0 ? 0 : a.stat.passes / a.stat.runs;
    out.push(a.stat);
    if (a.stat.fails > 0) {
      problems.set(key, {
        key,
        history: a.stat.history,
        failedIterations: a.stat.failedIterations,
        streak: longestFailStreak(a.stat.history),
        shortfall: a.stat.lastShortfall,
        childRunDirs: a.dirs,
      });
    }
  }
  out.sort((x, y) => x.key.localeCompare(y.key));
  return { stats: out, problems };
}

/** A check that failed twice in a row is a failure; one that failed but never
 * twice in a row is a flake. Both lists are sorted by key. */
export function classifyChecks(rows: IterationRow[]): { flakes: CheckProblem[]; failures: CheckProblem[] } {
  const { problems } = checkStats(rows);
  const flakes: CheckProblem[] = [];
  const failures: CheckProblem[] = [];
  for (const p of [...problems.values()].sort((a, b) => a.key.localeCompare(b.key))) {
    (p.streak >= 2 ? failures : flakes).push(p);
  }
  return { flakes, failures };
}

// ── aggregation ─────────────────────────────────────────────────────────────

export interface Aggregate {
  iterations: number;
  rows: number;
  checks: CheckStat[];
  /** Keyed `<group>/<timing>`: median and p95 across iterations. */
  timings: Record<string, Stats>;
  counts: Record<string, Stats>;
  /** Keyed `<group>/<play>`: every observer's latency across every iteration, pooled. */
  deliveries: Record<string, Stats>;
  flakes: CheckProblem[];
  failures: CheckProblem[];
}

export function aggregate(rows: IterationRow[]): Aggregate {
  const timingSamples = new Map<string, number[]>();
  const countSamples = new Map<string, number[]>();
  const deliverySamples = new Map<string, number[]>();
  const push = (m: Map<string, number[]>, key: string, v: number): void => {
    (m.get(key) ?? m.set(key, []).get(key)!).push(v);
  };
  for (const row of rows) {
    const g = groupOf(row);
    push(timingSamples, `${g}/wallMs`, row.wallMs);
    for (const [name, v] of Object.entries(row.timings)) if (v !== null && Number.isFinite(v)) push(timingSamples, `${g}/${name}`, v);
    for (const [name, v] of Object.entries(row.counts)) if (Number.isFinite(v)) push(countSamples, `${g}/${name}`, v);
    for (const d of row.deliveries) for (const v of d.latenciesMs) push(deliverySamples, `${g}/${d.play}`, v);
  }
  const toStats = (m: Map<string, number[]>): Record<string, Stats> => {
    const out: Record<string, Stats> = {};
    for (const key of [...m.keys()].sort()) {
      const s = stats(m.get(key)!);
      if (s) out[key] = s;
    }
    return out;
  };
  const { stats: checks } = checkStats(rows);
  const { flakes, failures } = classifyChecks(rows);
  return {
    iterations: new Set(rows.map((r) => r.iteration)).size,
    rows: rows.length,
    checks,
    timings: toStats(timingSamples),
    counts: toStats(countSamples),
    deliveries: toStats(deliverySamples),
    flakes,
    failures,
  };
}

export type Verdict = 'clean' | 'flaky' | 'failing';

/** `failing` when a check failed twice in a row, or when the whole loop was one
 * iteration and anything failed (a single run cannot show a repeat, and a red
 * check there is not "intermittent"). */
export function verdictOf(agg: Pick<Aggregate, 'iterations' | 'flakes' | 'failures'>): Verdict {
  if (agg.failures.length > 0) return 'failing';
  if (agg.flakes.length > 0) return agg.iterations <= 1 ? 'failing' : 'flaky';
  return 'clean';
}

export function exitCodeFor(agg: Pick<Aggregate, 'iterations' | 'flakes' | 'failures'>): number {
  return verdictOf(agg) === 'failing' ? 1 : 0;
}

// ── diff against a baseline ─────────────────────────────────────────────────

export interface DiffThresholds {
  /** A median that moved by more than this fraction of the baseline's. */
  relative: number;
  /** A median that moved by more than this many milliseconds. */
  absoluteMs: number;
  /** The relative rule needs at least this many milliseconds of movement:
   * a 60 percent move of a 100 ms delivery is noise, not drift. 0 turns the floor off. */
  floorMs: number;
}

export const DEFAULT_THRESHOLDS: DiffThresholds = { relative: 0.5, absoluteMs: 5000, floorMs: 200 };

export interface CheckMove {
  key: string;
  baseline: string;
  current: string;
}

export interface StatMove {
  key: string;
  baselineMedian: number;
  currentMedian: number;
  delta: number;
  change: number;
}

export interface Diff {
  baselineLoopId: string | null;
  /** Checks that passed in every baseline iteration and failed in at least one now. */
  regressed: CheckMove[];
  /** The reverse: failed at least once in the baseline, passed every time now. */
  recovered: CheckMove[];
  timings: StatMove[];
  counts: StatMove[];
  deliveries: StatMove[];
  onlyInCurrent: string[];
  onlyInBaseline: string[];
  /** Timings, deliveries and counts with samples in the baseline and none now (the thing stopped happening). */
  vanished: string[];
  /** The reverse: samples now, none in the baseline. */
  appeared: string[];
  empty: boolean;
}

function fraction(c: CheckStat): string {
  return `${c.passes}/${c.runs}`;
}

function statMoves(current: Record<string, Stats>, baseline: Record<string, Stats>, t: DiffThresholds, unit: 'ms' | 'count'): StatMove[] {
  const out: StatMove[] = [];
  for (const key of Object.keys(current).sort()) {
    const b = baseline[key];
    if (!b) continue;
    const c = current[key];
    const delta = c.median - b.median;
    const abs = Math.abs(delta);
    const change = b.median === 0 ? (c.median === 0 ? 0 : Number.POSITIVE_INFINITY) : delta / b.median;
    let moved: boolean;
    if (unit === 'ms') {
      moved = abs > t.absoluteMs || (Math.abs(change) > t.relative && abs >= t.floorMs);
    } else {
      // A count has no time scale: one more or fewer is only news if it is also a big share.
      moved = abs >= 1 && Math.abs(change) > t.relative;
    }
    if (moved) out.push({ key, baselineMedian: b.median, currentMedian: c.median, delta, change });
  }
  return out;
}

export function diffAggregates(
  current: Pick<Aggregate, 'checks' | 'timings' | 'counts' | 'deliveries'>,
  baseline: Pick<Aggregate, 'checks' | 'timings' | 'counts' | 'deliveries'>,
  baselineLoopId: string | null = null,
  thresholds: DiffThresholds = DEFAULT_THRESHOLDS,
): Diff {
  const base = new Map(baseline.checks.map((c) => [c.key, c]));
  const cur = new Map(current.checks.map((c) => [c.key, c]));
  const regressed: CheckMove[] = [];
  const recovered: CheckMove[] = [];
  for (const [key, c] of cur) {
    const b = base.get(key);
    if (!b) continue;
    if (b.fails === 0 && c.fails > 0) regressed.push({ key, baseline: fraction(b), current: fraction(c) });
    if (b.fails > 0 && c.fails === 0) recovered.push({ key, baseline: fraction(b), current: fraction(c) });
  }
  const onlyInCurrent = [...cur.keys()].filter((k) => !base.has(k)).sort();
  const onlyInBaseline = [...base.keys()].filter((k) => !cur.has(k)).sort();
  const timings = statMoves(current.timings, baseline.timings, thresholds, 'ms');
  const counts = statMoves(current.counts, baseline.counts, thresholds, 'count');
  const deliveries = statMoves(current.deliveries, baseline.deliveries, thresholds, 'ms');
  const keysOf = (x: Pick<Aggregate, 'timings' | 'counts' | 'deliveries'>): Set<string> =>
    new Set([...Object.keys(x.timings), ...Object.keys(x.counts), ...Object.keys(x.deliveries)]);
  const curKeys = keysOf(current);
  const baseKeys = keysOf(baseline);
  const vanished = [...baseKeys].filter((k) => !curKeys.has(k)).sort();
  const appeared = [...curKeys].filter((k) => !baseKeys.has(k)).sort();
  const sortMoves = (xs: CheckMove[]): CheckMove[] => xs.sort((a, b) => a.key.localeCompare(b.key));
  sortMoves(regressed);
  sortMoves(recovered);
  const empty = [regressed, recovered, timings, counts, deliveries, onlyInCurrent, onlyInBaseline, vanished, appeared].every((x) => x.length === 0);
  return { baselineLoopId, regressed, recovered, timings, counts, deliveries, onlyInCurrent, onlyInBaseline, vanished, appeared, empty };
}

/** A `summary.json` read back as a baseline. It must carry the aggregate; a file
 * from some other tool fails here with the field named instead of diffing nothing. */
export function parseBaseline(json: unknown): { loopId: string | null; aggregate: Pick<Aggregate, 'checks' | 'timings' | 'counts' | 'deliveries'> } {
  const o = json as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') throw new Error('baseline is not a JSON object');
  if (!Array.isArray(o['checks'])) throw new Error('baseline has no "checks" array: is it a summary.json written by incident-loop?');
  for (const field of ['timings', 'counts', 'deliveries'] as const) {
    if (o[field] !== undefined && (typeof o[field] !== 'object' || o[field] === null)) throw new Error(`baseline "${field}" is not an object`);
  }
  return {
    loopId: typeof o['loopId'] === 'string' ? o['loopId'] : null,
    aggregate: {
      checks: o['checks'] as CheckStat[],
      timings: (o['timings'] as Record<string, Stats>) ?? {},
      counts: (o['counts'] as Record<string, Stats>) ?? {},
      deliveries: (o['deliveries'] as Record<string, Stats>) ?? {},
    },
  };
}

// ── summary.md ──────────────────────────────────────────────────────────────

export interface SummaryDoc extends Aggregate {
  loopId: string;
  startedAt: string;
  endedAt: string;
  wallMs: number;
  options: Record<string, unknown>;
  /** Why the loop stopped before its last iteration; `limit` and `interrupted` also make the exit code 1. */
  stoppedEarly: { afterIteration: number; reason: string; kind: 'stop-on' | 'limit' | 'interrupted' } | null;
  verdict: Verdict;
  diff: Diff | null;
}

export function fmtMs(ms: number): string {
  if (!Number.isFinite(ms)) return 'n/a';
  const sign = ms < 0 ? '-' : '';
  const v = Math.abs(ms);
  if (v < 1000) return `${sign}${Math.round(v)} ms`;
  if (v < 60_000) return `${sign}${(v / 1000).toFixed(v < 10_000 ? 1 : 0)} s`;
  const m = Math.floor(v / 60_000);
  const s = Math.round((v % 60_000) / 1000);
  return `${sign}${m}m${String(s).padStart(2, '0')}s`;
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

function cell(text: string | null | undefined, max = 140): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}...` : flat;
}

function table(header: string[], body: string[][]): string[] {
  if (body.length === 0) return [];
  return [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`), ''];
}

function problemTable(problems: CheckProblem[]): string[] {
  return table(
    ['check', 'history', 'failed in', 'why', 'look at'],
    problems.map((p) => [`\`${p.key}\``, p.history, p.failedIterations.join(', '), cell(p.shortfall), p.childRunDirs.length ? `\`${p.childRunDirs[p.childRunDirs.length - 1]}\`` : '']),
  );
}

function statRows(s: Record<string, Stats>, fmt: (n: number) => string): string[][] {
  return Object.entries(s).map(([key, v]) => [`\`${key}\``, String(v.n), fmt(v.median), fmt(v.p95), fmt(v.max)]);
}

function moveRows(moves: StatMove[], fmt: (n: number) => string): string[][] {
  return moves.map((m) => [
    `\`${m.key}\``,
    fmt(m.baselineMedian),
    fmt(m.currentMedian),
    Number.isFinite(m.change) ? `${m.change >= 0 ? '+' : ''}${Math.round(m.change * 100)}%` : 'new',
  ]);
}

const fmtCount = (n: number): string => String(n);

export function renderSummaryMarkdown(doc: SummaryDoc, rows: IterationRow[]): string {
  const L: string[] = [];
  L.push(`# Incident loop ${doc.loopId}`);
  L.push('');
  const blocked = doc.stoppedEarly?.kind === 'limit';
  const verdictText: Record<Verdict, string> = {
    clean: 'CLEAN: every check passed in every iteration',
    flaky: `FLAKY: ${doc.flakes.length} check(s) failed in some iterations but never twice in a row`,
    failing: doc.failures.length
      ? `FAILING: ${doc.failures.length} check(s) failed in two iterations in a row`
      : `FAILING: ${doc.flakes.length} check(s) failed and there was only one iteration, so nothing shows whether they repeat`,
  };
  L.push(`**${blocked ? 'BLOCKED BY A SERVER LIMIT: the product was not measured, the environment ran out of an allowance' : verdictText[doc.verdict]}**`);
  L.push('');
  L.push(`${doc.iterations} iteration(s), ${doc.rows} room(s), ${fmtMs(doc.wallMs)} wall, ${doc.startedAt} to ${doc.endedAt}.`);
  if (doc.stoppedEarly) L.push(`Stopped early after iteration ${doc.stoppedEarly.afterIteration}: ${doc.stoppedEarly.reason}.`);
  L.push('');
  L.push(`Options: \`${JSON.stringify(doc.options)}\``);
  L.push('');

  L.push('## Failures');
  L.push('');
  if (doc.failures.length === 0) L.push('None. A failure is a check that failed in two iterations in a row.', '');
  else L.push(...problemTable(doc.failures));

  L.push('## Flakes');
  L.push('');
  if (doc.flakes.length === 0) L.push('None. A flake is a check that failed in some iterations but never twice in a row.', '');
  else L.push(...problemTable(doc.flakes));

  L.push('## Checks');
  L.push('');
  L.push('History reads left to right, one letter per iteration the check ran in (P pass, F fail).', '');
  L.push(
    ...table(
      ['check', 'passed', 'rate', 'history'],
      doc.checks.map((c) => [`\`${c.key}\``, `${c.passes}/${c.runs}`, pct(c.passRate), c.history]),
    ),
  );

  L.push('## Timings');
  L.push('');
  L.push('Median and p95 (nearest rank) over the iterations in which the thing happened. A timing missing here never happened in any room.', '');
  L.push(...table(['timing', 'n', 'median', 'p95', 'max'], statRows(doc.timings, fmtMs)));

  if (Object.keys(doc.deliveries).length) {
    L.push('## Deliveries');
    L.push('');
    L.push('Publish to first sighting, every observer of every iteration pooled.', '');
    L.push(...table(['delivery', 'samples', 'median', 'p95', 'max'], statRows(doc.deliveries, fmtMs)));
  }

  if (Object.keys(doc.counts).length) {
    L.push('## Counts');
    L.push('');
    L.push(...table(['count', 'n', 'median', 'p95', 'max'], statRows(doc.counts, fmtCount)));
  }

  if (doc.diff) {
    const d = doc.diff;
    L.push(`## Against baseline ${d.baselineLoopId ?? '(unnamed)'}`);
    L.push('');
    if (d.empty) {
      L.push('No differences: no check changed state, no median moved past the thresholds, and both loops ran the same checks.', '');
    } else {
      if (d.regressed.length) L.push('Green in the baseline, red now:', '', ...table(['check', 'baseline', 'now'], d.regressed.map((m) => [`\`${m.key}\``, m.baseline, m.current])));
      if (d.recovered.length) L.push('Red in the baseline, green now:', '', ...table(['check', 'baseline', 'now'], d.recovered.map((m) => [`\`${m.key}\``, m.baseline, m.current])));
      if (d.timings.length) L.push('Timings that moved (more than 50 percent, or 5 s):', '', ...table(['timing', 'baseline', 'now', 'change'], moveRows(d.timings, fmtMs)));
      if (d.deliveries.length) L.push('Deliveries that moved:', '', ...table(['delivery', 'baseline', 'now', 'change'], moveRows(d.deliveries, fmtMs)));
      if (d.counts.length) L.push('Counts that moved:', '', ...table(['count', 'baseline', 'now', 'change'], moveRows(d.counts, fmtCount)));
      if (d.vanished.length) L.push(`Happened in the baseline and never now: ${d.vanished.map((k) => `\`${k}\``).join(', ')}`, '');
      if (d.appeared.length) L.push(`Happens now and never in the baseline: ${d.appeared.map((k) => `\`${k}\``).join(', ')}`, '');
      if (d.onlyInCurrent.length) L.push(`Only in this loop: ${d.onlyInCurrent.map((k) => `\`${k}\``).join(', ')}`, '');
      if (d.onlyInBaseline.length) L.push(`Only in the baseline: ${d.onlyInBaseline.map((k) => `\`${k}\``).join(', ')}`, '');
    }
  }

  L.push('## Iterations');
  L.push('');
  L.push(
    ...table(
      ['#', 'tier', 'scenario', 'incident', 'ended', 'wall', 'exit', 'failed checks'],
      rows.map((r) => [
        String(r.iteration),
        r.tier,
        r.scenario ?? '',
        r.incidentId ? `\`${r.incidentId}\`` : '',
        `${r.endedWith}${r.endedBy === 'runner' ? ' (runner)' : ''}`,
        fmtMs(r.wallMs),
        r.exitCode === null ? 'n/a' : String(r.exitCode),
        cell(r.checks.filter((c) => c.verdict === 'fail').map((c) => c.id).join(', ') || (r.error ? `error: ${r.error}` : ''), 90),
      ]),
    ),
  );
  return `${L.join('\n')}\n`;
}
