#!/usr/bin/env node
// loop/index.ts — the incident loop: run an incident through Landfall again and
// again on this machine, close the room between runs, and say after each run
// whether the product still does what it did last time.
//
//   pnpm nx run diagnosis-agent:incident-loop -- --tiers=t0 --iterations=5 --org=loop-smoke
//
// A thin orchestrator. It calls the harnesses that exist (collab-harness for
// t0/t1/t4, terminal-harness for t2, the demo sandbox's routes for t4), tees
// each one's output to `<iteration>/run.log`, closes the room itself when the
// harness did not, reads the room's timeline once for the timings, and writes
// `.runs/loop/<loopId>/{iterations.jsonl,summary.json,summary.md}`. The plan is
// `.specify/local-investigation-harness/REPEAT-INCIDENTS-PLAN.md` sections 5 to 7.
//
// Flags:
//   --tiers=t0,t1,t2,t4   which tiers to run, in order (default t0)
//                           t0  collab plays, no model            (about 1 min a room)
//                           t1  collab plays on a scenario room, then the runner starts Beacon on it
//                               (the harness's --scenario only fires the trigger) and waits
//                           t2  terminal-harness smoke, a real Claude Code session
//                           t4  a demo sandbox room, then the collab plays on it
//   --scenarios=a,b       t1/t2: cloudfront-5xx, payments-degraded, db-pool-exhaustion,
//                         queue-backlog, cache-stampede, adversarial-misleading.
//                         t4: demo cards, one-bad-value, everything-is-red
//   --iterations=N        how many times to repeat the whole tier list (default 1)
//   --personas=<path>     a users file, passed to the harnesses as --users-file
//                         (absent: --users=3, the collab-alice/bob/carol users)
//   --org=<slug>          the organization the loop uses (default loop-smoke, owned by collab-alice)
//   --resolve-every=N     resolve a room on every Nth iteration, archive the rest;
//                         1 (default) resolves every room, 0 archives every room
//   --baseline=<id|path>  a loop id under .runs/loop, or a summary.json, to diff against
//   --stop-on=fail|never  stop after the iteration in which a check fails twice in a
//                         row; a single failure is a flake and never stops (default never)
//   --keep-last-room      leave the loop's very last room open (t4: leave its demo running)
//   --observe-timeout=ms  passed to the collab harness: wait budget per observer per play
//   --skip=a,b            collab plays to skip on top of the tier's own (t0 always skips
//                         `quiet`, t4 `quiet` and `voice`)
//   --child-timeout=ms    stop a child harness that has not finished (default 1800000)
//   --beacon-timeout=ms   t1/t4: how long to wait for Beacon to conclude before the timings
//                         are read and the room is closed; 0 neither starts nor waits for
//                         Beacon (default DIAGNOSIS_RUN_TIMEOUT_MS or 600000, plus 60000)
//
// The model lock: when any selected tier bears a model (t1, t2, t4) the loop holds
// `.runs/.lock` for its whole run and tells each child, through
// LANDFALL_HARNESS_LOCK_PARENT, that the holder is its parent (see lock.ts). Taking it
// per child would leave a gap between children, and t4's Beacon starts before any
// child does. t0 alone takes no lock: it runs no model.
//
// Environment: CORE_API_BASE_URL (default http://localhost:3001), LANDFALL_BIN, and
// whatever the child harnesses read. Exit code 1 when a check failed twice in a row.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { checkCoreApiHealth, CORE_API_BASE_URL, resolveLandfallCliBin } from '../bootstrap';
import { ensureInvestigators } from '../collab/fleet';
import { acquireLock, releaseLock } from '../lock';
import { stopCurrentChild } from './child';
import { bearsModel, parseOptions, planIteration, REGISTRY_SCENARIOS, type LoopOptions } from './options';
import { OwnerSession, practicePreflight } from './room';
import {
  aggregate,
  classifyChecks,
  diffAggregates,
  exitCodeFor,
  fmtMs,
  parseBaseline,
  renderSummaryMarkdown,
  verdictOf,
  type Aggregate,
  type IterationRow,
  type SummaryDoc,
} from './summary';
import { LIMIT_PREFIX, runStep, type StepContext } from './tiers';

const LOOP_RUNS_DIR = join(__dirname, '..', '.runs', 'loop');

/** `loop-20261019T121530Z`: sortable, and unique to the second (one loop runs at a time). */
function newLoopId(now = new Date()): string {
  return `loop-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
}

function personaCount(path: string): number {
  const raw = JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8')) as unknown;
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${path}: expected a non-empty JSON array of users`);
  return raw.length;
}

interface Baseline {
  loopId: string | null;
  aggregate: Pick<Aggregate, 'checks' | 'timings' | 'counts' | 'deliveries'>;
}

/** A loop id names a directory under .runs/loop; anything else is read as a summary.json path. */
function loadBaseline(ref: string): Baseline {
  const candidates = [join(LOOP_RUNS_DIR, ref, 'summary.json'), resolve(process.cwd(), ref)];
  const file = candidates.find((p) => existsSync(p) && statSync(p).isFile());
  if (!file) throw new Error(`--baseline ${ref}: neither a loop id under ${LOOP_RUNS_DIR} nor a path to a summary.json`);
  const parsed = parseBaseline(JSON.parse(readFileSync(file, 'utf8')));
  return { loopId: parsed.loopId ?? basename(dirname(file)), aggregate: parsed.aggregate };
}

function printRow(row: IterationRow, log: (l: string) => void): void {
  const failed = row.checks.filter((c) => c.verdict === 'fail').length;
  log(
    `[i${row.iteration} ${row.tier}${row.scenario ? ` ${row.scenario}` : ''}] incident ${row.incidentId ?? 'none'}; ended ${row.endedWith}${row.endedBy === 'runner' ? ' (by the runner)' : ''}; ` +
      `${fmtMs(row.wallMs)}; exit ${row.exitCode ?? 'n/a'}; ${row.checks.length - failed}/${row.checks.length} checks passed`,
  );
  for (const c of row.checks) log(`    ${c.verdict === 'pass' ? 'PASS' : 'FAIL'} ${c.id}${c.shortfall ? `  (${c.shortfall.slice(0, 200)})` : ''}`);
}

async function main(): Promise<void> {
  const opts = parseOptions(process.argv.slice(2));
  const startedAt = new Date();
  const loopId = newLoopId(startedAt);
  const loopDir = join(LOOP_RUNS_DIR, loopId);
  mkdirSync(loopDir, { recursive: true });
  const loopLog = join(loopDir, 'loop.log');
  const log = (line: string): void => {
    const stamped = `${new Date().toISOString()} ${line}`;
    process.stdout.write(`${stamped}\n`);
    try {
      appendFileSync(loopLog, `${stamped}\n`);
    } catch {
      /* best effort */
    }
  };

  // Fail on the cheap things first: a bad baseline path or a missing tool should not cost an hour.
  const baseline = opts.baseline ? loadBaseline(opts.baseline) : null;
  const steps = planIteration(opts);
  const userCount = opts.personas ? personaCount(opts.personas) : 3;
  if (opts.tiers.includes('t2') && userCount < 3) throw new Error(`t2 seats alice at a terminal and bob and carol as scripted agents: ${opts.personas} needs at least 3 users`);
  await checkCoreApiHealth();
  const bin = resolveLandfallCliBin();
  log(`${loopId}: core-api ${CORE_API_BASE_URL}; landfall ${bin}; org ${opts.org}; tiers ${opts.tiers.join(',')}; ${steps.length} room(s) x ${opts.iterations} iteration(s); directory ${loopDir}`);

  const holdsLock = bearsModel(opts.tiers);
  if (holdsLock) {
    acquireLock();
    log('lock: holding .runs/.lock for the whole loop (a selected tier runs a model)');
  }

  // People, once: cached sessions are reused and the register throttle is never spent per iteration.
  const people = await ensureInvestigators({ count: opts.personas ? undefined : 3, orgSlug: opts.org, orgName: 'Incident Loop', usersFile: opts.personas ? resolve(process.cwd(), opts.personas) : undefined, log });
  const session = new OwnerSession(people[0], opts.org);
  await session.fresh(log);
  if (opts.tiers.includes('t4')) await practicePreflight(session, opts.org, opts.scenarios.filter((s) => !REGISTRY_SCENARIOS.includes(s)));

  let interrupted = false;
  let halted = false; // a product limit refused the harness: stop without calling it an interruption
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      if (interrupted) process.exit(130);
      interrupted = true;
      log(`${sig}: stopping the running harness and writing the summary of what finished`);
      stopCurrentChild();
    });
  }

  const ctx: StepContext = { opts, loopId, loopDir, session, seen: new Set(), holdsLock, interrupted: () => interrupted, log };
  const rows: IterationRow[] = [];
  const jsonl = join(loopDir, 'iterations.jsonl');
  let stoppedEarly: SummaryDoc['stoppedEarly'] = null;

  try {
    for (let iteration = 1; iteration <= opts.iterations && !interrupted && !halted; iteration += 1) {
      log(`=== iteration ${iteration} of ${opts.iterations}`);
      for (const [index, step] of steps.entries()) {
        if (interrupted || halted) break;
        const isLastRoom = iteration === opts.iterations && index === steps.length - 1;
        const row = await runStep(ctx, step, iteration, isLastRoom);
        rows.push(row);
        appendFileSync(jsonl, `${JSON.stringify(row)}\n`);
        printRow(row, log);
        if (row.error?.startsWith(LIMIT_PREFIX)) {
          // Not a regression and not a flake: the environment is out of a daily allowance,
          // and every later iteration would burn minutes to fail the same way.
          stoppedEarly = { afterIteration: iteration, reason: `core-api refused the harness (${row.error.slice(LIMIT_PREFIX.length)}); the cap is the server's, see LOOP-QUICKSTART.md`, kind: 'limit' };
          log(`stopping: ${stoppedEarly.reason}`);
          halted = true;
        }
      }
      if (opts.stopOn === 'fail') {
        const { failures } = classifyChecks(rows);
        if (failures.length > 0 && iteration < opts.iterations) {
          stoppedEarly = { afterIteration: iteration, reason: `${failures.map((f) => f.key).join(', ')} failed in two iterations in a row (--stop-on=fail)`, kind: 'stop-on' };
          log(`stopping after iteration ${iteration}: ${stoppedEarly.reason}`);
          break;
        }
      }
    }
    if (interrupted) stoppedEarly = { afterIteration: rows.length ? rows[rows.length - 1].iteration : 0, reason: 'interrupted', kind: 'interrupted' };
  } finally {
    finalize(opts, loopId, loopDir, startedAt, rows, stoppedEarly, baseline, log);
    if (holdsLock) releaseLock();
  }
}

function finalize(
  opts: LoopOptions,
  loopId: string,
  loopDir: string,
  startedAt: Date,
  rows: IterationRow[],
  stoppedEarly: SummaryDoc['stoppedEarly'],
  baseline: Baseline | null,
  log: (l: string) => void,
): void {
  if (rows.length === 0) {
    log('no room finished, so there is no summary');
    process.exitCode = 1;
    return;
  }
  const agg = aggregate(rows);
  const doc: SummaryDoc = {
    loopId,
    startedAt: startedAt.toISOString(),
    endedAt: new Date().toISOString(),
    wallMs: Date.now() - startedAt.getTime(),
    options: { ...opts },
    stoppedEarly,
    verdict: verdictOf(agg),
    ...agg,
    diff: baseline ? diffAggregates(agg, baseline.aggregate, baseline.loopId) : null,
  };
  writeFileSync(join(loopDir, 'summary.json'), `${JSON.stringify(doc, null, 2)}\n`);
  writeFileSync(join(loopDir, 'summary.md'), renderSummaryMarkdown(doc, rows));
  process.exitCode = stoppedEarly?.kind === 'limit' || stoppedEarly?.kind === 'interrupted' ? 1 : exitCodeFor(agg);

  const flaky = agg.flakes.map((f) => f.key);
  log(`verdict: ${doc.verdict}; ${agg.failures.length} failure(s), ${agg.flakes.length} flake(s)${flaky.length ? ` (${flaky.join(', ')})` : ''}`);
  if (doc.diff) log(`baseline ${doc.diff.baselineLoopId ?? ''}: ${doc.diff.empty ? 'no differences' : `${doc.diff.regressed.length} regressed, ${doc.diff.recovered.length} recovered, ${doc.diff.timings.length + doc.diff.deliveries.length} timing(s) moved`}`);
  log(`summary: ${join(loopDir, 'summary.md')}`);
  log(`rows: ${join(loopDir, 'iterations.jsonl')}`);
}

process.on('exit', releaseLock);

main().catch((error: unknown) => {
  process.stderr.write(`incident-loop failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
