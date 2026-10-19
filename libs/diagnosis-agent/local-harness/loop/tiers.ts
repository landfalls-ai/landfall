// loop/tiers.ts — one room of one iteration: open it through an existing
// harness, let it run, close the room whoever has to, read the timeline once.
//
//   t0  collab-harness (no scenario)          the room, the gate, delivery; no model
//   t1  collab-harness --scenario=<key>       the same plus Beacon, started by the real trigger
//   t2  terminal-harness --script=smoke       a real Claude Code session in the room
//   t4  demo sandbox, then collab-harness     a practice run's room, ended through its own route
//
// Every tier ends the same way: the child harness is done, then the runner makes
// sure the room is resolved or archived (a harness that crashed before its own
// cleanup is exactly what would leave a room open for the next alert to fold
// into), reads the room's timeline once for the timings, and returns one row.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Run } from '../report';
import { limitRefusal, ROOM_LINE, runChild, type ChildResult } from './child';
import { endModeFor, type LoopOptions, type Step } from './options';
import { checksFromRun, deliveriesFromTelemetry, partsFromTerminalLedger } from './reports';
import { endPractice, endRoom, readEvents, startDiagnosis, startPractice, waitForBeacon, waitPracticeReady, type OwnerSession, type PracticeRun } from './room';
import type { CheckRow, DeliveryDigest, IterationRow } from './summary';
import { hasBeaconRun, lastStatus, timelineTimings } from './timeline';

export interface StepContext {
  opts: LoopOptions;
  loopId: string;
  loopDir: string;
  session: OwnerSession;
  /** Incident ids this loop has already used: a repeat means a re-fired alert was folded into an open room. */
  seen: Set<string>;
  holdsLock: boolean;
  interrupted: () => boolean;
  log: (line: string) => void;
}

/** A row whose error starts with this was refused by a product limit: every later iteration would be too. */
export const LIMIT_PREFIX = 'limit: ';

const pad = (n: number): string => String(n).padStart(2, '0');

function jsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function failCheck(id: string, shortfall: string, durationMs = 0): CheckRow {
  return { id, verdict: 'fail', shortfall, durationMs, genuineEvidence: false };
}

function passCheck(id: string, durationMs = 0): CheckRow {
  return { id, verdict: 'pass', shortfall: null, durationMs, genuineEvidence: true };
}

/** What a child that produced no result looked like, for the error and the failed check. */
function describeChild(child: ChildResult): string {
  const how = child.timedOut
    ? 'timed out'
    : child.spawnError
      ? `did not start (${child.spawnError})`
      : child.signal
        ? `was stopped by ${child.signal}`
        : `exited ${child.exitCode}`;
  const lines = child.tail.filter((l) => l.trim()).slice(-6).join(' / ');
  return `the harness ${how}${lines ? `; last output: ${lines}` : ''}`.slice(0, 600);
}

function childEnv(ctx: StepContext): NodeJS.ProcessEnv {
  // The loop holds .runs/.lock for the whole run when a tier bears a model; this
  // tells the child's own acquireLock that the holder is its parent (lock.ts).
  return ctx.holdsLock ? { ...process.env, LANDFALL_HARNESS_LOCK_PARENT: String(process.pid) } : { ...process.env };
}

/** A users file runs whole (the collab harness seats every entry when --users is absent);
 * without one the harness's own three generated users. */
function peopleArgs(ctx: StepContext): string[] {
  return ctx.opts.personas ? [`--users-file=${resolve(process.cwd(), ctx.opts.personas)}`] : ['--users=3'];
}

function collabArgs(ctx: StepContext, extra: string[], skipDefaults: string[]): string[] {
  const args = [`--org=${ctx.opts.org}`, ...peopleArgs(ctx), ...extra];
  const skip = [...new Set([...skipDefaults, ...ctx.opts.skip])];
  if (skip.length) args.push(`--skip=${skip.join(',')}`);
  if (ctx.opts.observeTimeoutMs !== undefined) args.push(`--observe-timeout=${ctx.opts.observeTimeoutMs}`);
  return args;
}

interface CollabOutcome {
  child: ChildResult;
  run: Run | null;
  /** The room, from the report when there is one, else from the child's own log line. */
  roomId: string | null;
  /** The product limit that refused the harness, if one did; null otherwise. */
  limit: string | null;
  childRunDir: string | null;
  deliveries: DeliveryDigest[];
  checks: CheckRow[];
}

async function runCollab(ctx: StepContext, label: string, logPath: string, args: string[]): Promise<CollabOutcome> {
  const child = await runChild({
    label,
    target: 'collab-harness',
    args,
    logPath,
    env: childEnv(ctx),
    timeoutMs: ctx.opts.childTimeoutMs,
    patterns: { report: /^report: (.+)$/, telemetry: /^telemetry: (.+)$/, room: ROOM_LINE },
    log: ctx.log,
  });
  const reportPath = child.captured['report'];
  const loggedRoom = child.captured['room'] ?? null;
  const limit = limitRefusal(child.tail);
  if (!reportPath) {
    const why = limit ? `refused by a product limit, not a regression: ${limit}` : describeChild(child);
    return { child, run: null, roomId: loggedRoom, limit, childRunDir: null, deliveries: [], checks: [failCheck('harness-completed', why, child.wallMs)] };
  }
  try {
    const run = jsonFile(reportPath) as Run;
    const childRunDir = dirname(reportPath);
    let deliveries: DeliveryDigest[] = [];
    try {
      deliveries = deliveriesFromTelemetry(jsonFile(child.captured['telemetry'] ?? join(childRunDir, 'telemetry.json')));
    } catch {
      /* telemetry is a bonus; the checks are the verdict */
    }
    const timedOutAfterReport = child.timedOut ? [failCheck('harness-completed', describeChild(child), child.wallMs)] : [passCheck('harness-completed', child.wallMs)];
    return { child, run, roomId: run.incidentId ?? loggedRoom, limit: null, childRunDir, deliveries, checks: [...timedOutAfterReport, ...checksFromRun(run)] };
  } catch (err) {
    return { child, run: null, roomId: loggedRoom, limit: null, childRunDir: dirname(reportPath), deliveries: [], checks: [failCheck('harness-completed', `report ${reportPath} unreadable: ${String(err)}`, child.wallMs)] };
  }
}

interface TerminalOutcome {
  child: ChildResult;
  childRunDir: string | null;
  incidentId: string | null;
  checks: CheckRow[];
  timings: Record<string, number | null>;
  counts: Record<string, number>;
}

async function runTerminal(ctx: StepContext, label: string, logPath: string, scenario: string): Promise<TerminalOutcome> {
  // No --users-file: this tier is about the interruption ledger of alice at the terminal with bob
  // and carol scripted, and the harness's own collab-alice/bob/carol are exactly those three
  // (the committed personas.json uses the same addresses). A personas file adds nobody here.
  const args = ['--script=smoke', `--scenario=${scenario}`, '--no-video', '--keep-room', `--org=${ctx.opts.org}`];
  const child = await runChild({
    label,
    target: 'terminal-harness',
    args,
    logPath,
    env: childEnv(ctx),
    timeoutMs: ctx.opts.childTimeoutMs,
    patterns: { ledger: /^ledger: (.+)$/, room: ROOM_LINE },
    log: ctx.log,
  });
  const ledgerPath = child.captured['ledger'];
  const loggedRoom = child.captured['room'] ?? null;
  if (!ledgerPath) return { child, childRunDir: null, incidentId: loggedRoom, checks: [failCheck('harness-completed', describeChild(child), child.wallMs)], timings: {}, counts: {} };
  try {
    const parts = partsFromTerminalLedger(jsonFile(ledgerPath));
    return { child, childRunDir: dirname(ledgerPath), incidentId: parts.incidentId ?? loggedRoom, checks: [passCheck('harness-completed', child.wallMs), ...parts.checks], timings: parts.timings, counts: parts.counts };
  } catch (err) {
    return { child, childRunDir: dirname(ledgerPath), incidentId: loggedRoom, checks: [failCheck('harness-completed', `ledger ${ledgerPath} unreadable: ${String(err)}`, child.wallMs)], timings: {}, counts: {} };
  }
}

/** Run one room of one iteration. Never throws: a runner-level failure becomes a
 * failed `harness-completed` check on the row, so the loop's flake and failure
 * rules see it like any other red check instead of the loop dying halfway. */
export async function runStep(ctx: StepContext, step: Step, iteration: number, isLastRoom: boolean): Promise<IterationRow> {
  const name = `${step.tier}${step.scenario ? `-${step.scenario}` : ''}`;
  const label = `i${iteration} ${name}`;
  const iterDir = join(ctx.loopDir, `iter-${pad(iteration)}-${name}`);
  mkdirSync(iterDir, { recursive: true });
  const logPath = join(iterDir, 'run.log');
  const startedAt = new Date();
  const t0 = Date.now();
  const endMode = endModeFor(iteration, ctx.opts, isLastRoom);

  const row: IterationRow = {
    loopId: ctx.loopId,
    iteration,
    tier: step.tier,
    scenario: step.scenario,
    incidentId: null,
    endedWith: 'unknown',
    endedBy: 'none',
    startedAt: startedAt.toISOString(),
    wallMs: 0,
    exitCode: null,
    checks: [],
    timings: {},
    counts: {},
    deliveries: [],
    childRunDir: null,
    logPath,
    error: null,
  };
  const checks: CheckRow[] = [];
  let practice: PracticeRun | null = null;

  try {
    await ctx.session.fresh(ctx.log);
    ctx.log(`${label}: starting (room will be ${endMode === 'keep' ? 'left open' : endMode === 'resolve' ? 'resolved' : 'archived'})`);

    if (step.tier === 't0' || step.tier === 't1') {
      // T1 keeps its room open in the child: --scenario only fires the trigger and never
      // starts Beacon, so the runner starts it after the plays, waits for it to conclude,
      // and closes the room itself.
      const extra = [...(step.scenario ? [`--scenario=${step.scenario}`] : []), `--end=${step.tier === 't1' ? 'keep' : endMode}`];
      // quiet needs a model behind core-api and waits minutes: T0 is the no-model tier.
      const out = await runCollab(ctx, label, logPath, collabArgs(ctx, extra, step.tier === 't0' ? ['quiet'] : []));
      row.incidentId = out.roomId;
      row.childRunDir = out.childRunDir;
      row.exitCode = out.child.exitCode;
      row.deliveries = out.deliveries;
      if (out.limit) row.error = `${LIMIT_PREFIX}${out.limit}`;
      checks.push(...out.checks);
    } else if (step.tier === 't2') {
      const out = await runTerminal(ctx, label, logPath, step.scenario!);
      row.incidentId = out.incidentId;
      row.childRunDir = out.childRunDir;
      row.exitCode = out.child.exitCode;
      row.timings = { ...row.timings, ...out.timings };
      row.counts = out.counts;
      checks.push(...out.checks);
    } else {
      // t4: the demo sandbox opens and owns the room; the collab plays run on it.
      try {
        const started = await startPractice(ctx.session, ctx.opts.org, step.scenario!);
        practice = started;
        ctx.log(`${label}: demo run ${started.id} preparing`);
        const ready = await waitPracticeReady(ctx.session, ctx.opts.org, started.id);
        practice = ready;
        if (ready.state === 'failed' || !ready.incidentId) throw new Error(`demo run ${ready.id} is ${ready.state}${ready.failure ? `: ${ready.failure}` : ''} and has no room`);
        row.incidentId = ready.incidentId;
        checks.push(passCheck('practice-ready', Date.now() - t0));
      } catch (err) {
        checks.push(failCheck('practice-ready', String(err instanceof Error ? err.message : err), Date.now() - t0));
      }
      if (row.incidentId) {
        const out = await runCollab(ctx, label, logPath, collabArgs(ctx, [`--incident=${row.incidentId}`, '--end=keep'], ['quiet', 'voice']));
        row.childRunDir = out.childRunDir;
        row.exitCode = out.child.exitCode;
        row.deliveries = out.deliveries;
        if (out.limit) row.error = `${LIMIT_PREFIX}${out.limit}`;
        checks.push(...out.checks);
      }
    }
  } catch (err) {
    row.error = String(err instanceof Error ? err.message : err);
    checks.push(failCheck('harness-completed', row.error, Date.now() - t0));
  }

  // After the child: freshness, Beacon, close the room, read the timeline once.
  try {
    if (ctx.interrupted()) row.error = row.error ?? 'interrupted';
    if (row.incidentId) {
      await ctx.session.fresh(ctx.log);
      if (ctx.seen.has(row.incidentId)) {
        checks.push(failCheck('room-is-fresh', `incident ${row.incidentId} was already used by an earlier iteration: a re-fired alert was folded into a room that was still open`));
      } else {
        ctx.seen.add(row.incidentId);
        checks.push(passCheck('room-is-fresh'));
      }

      if ((step.tier === 't1' || step.tier === 't4') && ctx.opts.beaconTimeoutMs > 0 && !ctx.interrupted()) {
        // t1: the harness only fired the trigger, so Beacon is started here. t4: the sandbox
        // starts it through its own room-scoped connection; start it here only if nothing did.
        let started: CheckRow | null = null;
        if (step.tier === 't1') {
          started = await startDiagnosis(ctx.session, ctx.opts.org, row.incidentId, ctx.log);
        } else if (!hasBeaconRun(await readEvents(ctx.session, ctx.opts.org, row.incidentId).catch(() => []))) {
          ctx.log(`${label}: no Beacon run on the demo room yet; starting one`);
          started = await startDiagnosis(ctx.session, ctx.opts.org, row.incidentId, ctx.log);
        }
        if (started) checks.push(started);
        if (started && started.verdict === 'fail') {
          checks.push(failCheck('beacon-concluded', 'not waited for: Beacon was never started'));
          row.counts = { ...row.counts, beaconConcluded: 0 };
        } else {
          const wait = await waitForBeacon(ctx.session, ctx.opts.org, row.incidentId, ctx.opts.beaconTimeoutMs, ctx.log, ctx.interrupted);
          checks.push(wait.check);
          row.counts = { ...row.counts, beaconConcluded: wait.concluded ? 1 : 0 };
          row.timings = { ...row.timings, diagnoseToConcludedMs: wait.waitedMs };
        }
        // The wait can outlive the owner's access token (seen in the 2026-10-19 T1 soak:
        // an 11-minute wait, then a 401 on the close left the room open for the next
        // alert to fold into), so the session is checked again before the room is closed.
        await ctx.session.fresh(ctx.log);
      }

      if (step.tier === 't4') {
        if (practice && endMode !== 'keep') {
          const ended = await endPractice(ctx.session, ctx.opts.org, practice.id);
          checks.push(ended.ok ? passCheck('practice-ended') : failCheck('practice-ended', `ending the demo failed: ${ended.detail}`));
          row.endedBy = ended.ok ? 'practice' : 'none';
          row.endedWith = ended.ok ? 'practice-ended' : 'unknown';
          practice = null;
        } else if (endMode === 'keep') {
          // --keep-last-room: the demo stays running, so the finally below must not end it.
          row.endedWith = 'keep';
          practice = null;
        }
      } else {
        const ended = await endRoom(ctx.session, ctx.opts.org, row.incidentId, endMode, `incident-loop ${ctx.loopId} iteration ${iteration}`, ctx.log);
        row.endedWith = ended.endedWith;
        row.endedBy = ended.endedBy;
        if (ended.check) checks.push(ended.check);
      }

      try {
        const events = await readEvents(ctx.session, ctx.opts.org, row.incidentId);
        row.timings = { ...row.timings, ...timelineTimings(events) };
        const status = lastStatus(events);
        if (step.tier === 't4' && row.endedWith === 'practice-ended' && status) row.endedWith = status;
      } catch (err) {
        ctx.log(`${label}: could not read the timeline (${String(err)}); its timings are null`);
      }
    }
  } catch (err) {
    row.error = row.error ?? String(err instanceof Error ? err.message : err);
    checks.push(failCheck('harness-completed', `after the harness: ${row.error}`, Date.now() - t0));
  } finally {
    // A demo that was started and never ended holds the one sandbox slot.
    if (practice) {
      const ended = await endPractice(ctx.session, ctx.opts.org, practice.id).catch((e) => ({ ok: false, detail: String(e) }));
      if (!ended.ok) ctx.log(`${label}: could not end demo run ${practice.id} (${ended.detail}); end it by hand`);
    }
  }

  row.checks = checks;
  row.wallMs = Date.now() - t0;
  return row;
}
