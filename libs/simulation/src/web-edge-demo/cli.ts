// `nx run simulation:web-edge-demo:<seed|live|reset>`: the web-edge demo incident.
//
//   seed   plant the S3 evidence (versioned production.env with DB_POOL_MAX=0, a
//          world-readable config bucket, the marketing-site bucket), recreate the
//          demo's log groups, and write 60 minutes of per-minute history (45 min
//          healthy, the eu-west-1 canary at T-18m, all regions at T-12m).
//   live   the long-running ticker: every 15 s the current point of every series and
//          a few log lines, held in the state named by the control file until switched.
//          Also polls production.env in S3 and starts the recovery on its own once a
//          person uploads a file with DB_POOL_MAX > 0.
//   reset  put production.env back to DB_POOL_MAX=0 and the control file to `fault`
//          (`--reseed` also rewrites the history for a fresh timeline).
//   status print the local state and what S3 currently holds (one request).
//
// Never calls the Landfall API and never fires a trigger. Talks only to the
// LocalStack endpoint in AWS_ENDPOINT_URL, paced for a shared sandbox.
//
// Env: AWS_ENDPOINT_URL (default http://localhost:4566), AWS_REGION, AWS_ACCESS_KEY_ID,
// AWS_SECRET_ACCESS_KEY, SIM_CONTROL_FILE (/tmp/web-edge-demo.state), SIM_SEED (42),
// SIM_TICK_MS (15000), SIM_S3_POLL_MS (15000, 0 disables), SIM_MAX_REQUESTS_PER_10S (8),
// SIM_MIN_GAP_MS (250), SIM_METRIC_BATCH (1000), SIM_LIVE_DURATION_S (unset: run until
// stopped), SIM_GAP_FILL_MAX_MIN (180).

import { unwatchFile, watchFile } from 'node:fs';
import { worldReadableBucketPolicy } from '../ctf/constants';
import { DEFAULT_PACING, DemoAws, errorName, type DemoAwsConfig, type PacingOptions } from './aws';
import {
  demoPaths,
  readControl,
  readJson,
  removeFile,
  writeControl,
  writeJson,
  type DemoPaths,
  type LiveRecord,
  type SeedRecord,
} from './control';
import { ENV_S3_URI, MARKETING, MIN, RELEASE, WEB_EDGE_DEMO, parsePoolMax, previousProductionEnv, productionEnv } from './refs';
import {
  TIMING,
  buildHistory,
  countPoints,
  createTimeline,
  floorMinute,
  historyPoints,
  logEvents,
  sampleWorld,
  stateAt,
  tickPoints,
  withTransition,
  type DemoState,
  type DemoTimeline,
  type DemoTransition,
} from './story';

const env = process.env;

function out(line = ''): void {
  process.stdout.write(`${line}\n`);
}

const hhmmss = (t: number): string => `${new Date(t).toISOString().slice(11, 19)}Z`;

function num(value: string | undefined, fallback: number): number {
  const n = value === undefined || value === '' ? Number.NaN : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** `--name value`, `--name=value`, or a bare `--name` (true). */
function flag(args: string[], name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const next = args[i + 1];
  return next !== undefined && !next.startsWith('--') ? next : 'true';
}

function awsConfig(): DemoAwsConfig {
  return {
    endpoint: env.AWS_ENDPOINT_URL ?? 'http://localhost:4566',
    region: env.AWS_REGION ?? env.AWS_DEFAULT_REGION ?? 'us-east-1',
    accessKeyId: env.AWS_ACCESS_KEY_ID ?? 'test',
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY ?? 'test',
  };
}

function pacing(): PacingOptions {
  return {
    ...DEFAULT_PACING,
    maxPerWindow: Math.max(1, num(env.SIM_MAX_REQUESTS_PER_10S, DEFAULT_PACING.maxPerWindow)),
    minGapMs: Math.max(0, num(env.SIM_MIN_GAP_MS, DEFAULT_PACING.minGapMs)),
    metricBatch: Math.min(1000, Math.max(1, num(env.SIM_METRIC_BATCH, DEFAULT_PACING.metricBatch))),
  };
}

function printLedger(aws: DemoAws): void {
  out('Requests per minute (UTC):');
  for (const m of aws.ledger.perMinute()) {
    const ops = Object.entries(m.byOp)
      .map(([op, n]) => `${op} ${n}`)
      .join(', ');
    out(`  ${hhmmss(m.minute).slice(0, 5)}Z  ${m.total}  (${ops})`);
  }
  out(`  total ${aws.ledger.total}, throttled ${aws.ledger.throttled}, failed ${aws.ledger.failed}`);
}

function printFixHowTo(): void {
  out('The on-camera fix (live mode notices within one tick and starts the recovery):');
  out(`  aws s3 cp ${ENV_S3_URI} ./production.env`);
  out("  sed -i '' 's/^DB_POOL_MAX=.*/DB_POOL_MAX=20/' ./production.env   # GNU sed: sed -i 's/...'");
  out(`  aws s3 cp ./production.env ${ENV_S3_URI}`);
}

// ── seed ─────────────────────────────────────────────────────────────────────

async function plantEvidence(aws: DemoAws): Promise<void> {
  const { configBucket, envKey } = WEB_EDGE_DEMO.s3;
  await aws.ensureBucket(configBucket);
  await aws.enableVersioning(configBucket);
  await aws.putObject(configBucket, envKey, previousProductionEnv(), 'text/plain', {
    release: `web-edge ${RELEASE.fromVersion}`,
    change: RELEASE.previousChange,
  });
  await aws.putObject(configBucket, envKey, productionEnv(0), 'text/plain', {
    release: `web-edge ${RELEASE.toVersion}`,
    change: RELEASE.change,
  });
  await aws.putBucketPolicy(configBucket, worldReadableBucketPolicy(configBucket));
  await aws.ensureBucket(MARKETING.bucket);
  for (const [key, body] of Object.entries(MARKETING.objects)) {
    const type = key.endsWith('.html') ? 'text/html' : key.endsWith('.css') ? 'text/css' : 'application/javascript';
    await aws.putObject(MARKETING.bucket, key, body, type, { release: `${MARKETING.service} ${MARKETING.version}` });
  }
}

async function seed(paths: DemoPaths): Promise<void> {
  const cfg = awsConfig();
  const seedNum = num(env.SIM_SEED, 42);
  const history = buildHistory(Date.now(), seedNum);
  const tl = history.timeline;
  const aws = new DemoAws(cfg, pacing(), out);
  out(`[web-edge-demo] seeding ${cfg.endpoint} (seed ${seedNum})`);
  out(`  history   ${hhmmss(history.from)} .. ${hhmmss(history.to)} (60 per-minute points per series)`);
  out(`  canary    ${hhmmss(tl.canaryAt)}  web-edge ${RELEASE.toVersion} wave 1/2 to eu-west-1 (T-18m)`);
  out(`  rollout   ${hhmmss(tl.canaryAt + TIMING.story.wave2Start)}  wave 2/2 to all regions (T-12m)`);
  try {
    out('[web-edge-demo] planting S3 evidence');
    await plantEvidence(aws);
    out('[web-edge-demo] recreating the demo log groups (a re-seed never mixes two stories)');
    for (const group of Object.values(WEB_EDGE_DEMO.logGroups)) await aws.deleteLogGroup(group);
    out(`[web-edge-demo] writing ${history.points.length} metric points`);
    const metricCalls = await aws.putMetricPoints(history.points);
    out(`[web-edge-demo] writing ${history.logs.length} log lines`);
    const logCalls = await aws.putLogEvents(history.logs);
    out(`  ${metricCalls} PutMetricData calls, ${logCalls} PutLogEvents calls`);
  } finally {
    aws.destroy();
  }
  const record: SeedRecord = {
    runId: `${history.anchorMs}-${seedNum}`,
    seed: seedNum,
    anchorMs: history.anchorMs,
    canaryAt: tl.canaryAt,
    endpoint: cfg.endpoint,
    createdAt: new Date().toISOString(),
  };
  writeJson(paths.seed, record);
  removeFile(paths.live);
  writeControl(paths.control, 'fault');
  out(`[web-edge-demo] seeded. state=fault (${paths.control})`);
  printLedger(aws);
  out('Next: nx run simulation:web-edge-demo:live');
  printFixHowTo();
}

// ── live ─────────────────────────────────────────────────────────────────────

interface Runtime {
  runId: string;
  tl: DemoTimeline;
  lastLogMs: number;
  lastCountedMinute: number;
  /** The control-file value last acted on (undefined until the first tick reads it). */
  lastApplied?: DemoState;
  lastS3PollAt: number;
  lastPoolMax?: number;
}

function loadRuntime(paths: DemoPaths, now: number): Runtime {
  const seedRec = readJson<SeedRecord>(paths.seed);
  if (!seedRec) {
    out('[web-edge-demo] no seed record found; run web-edge-demo:seed first for the 60-minute history.');
    out('                starting a bare timeline (canary 18 min ago, nothing backfilled).');
    const minute = floorMinute(now);
    return { runId: `bare-${minute}`, tl: createTimeline(now, num(env.SIM_SEED, 42)), lastLogMs: now, lastCountedMinute: minute - MIN, lastS3PollAt: 0 };
  }
  const liveRec = readJson<LiveRecord>(paths.live);
  const base: DemoTimeline = { seed: seedRec.seed, canaryAt: seedRec.canaryAt, transitions: [] };
  if (liveRec && liveRec.runId === seedRec.runId) {
    return {
      runId: seedRec.runId,
      tl: { ...base, transitions: liveRec.transitions },
      lastLogMs: liveRec.lastLogMs,
      lastCountedMinute: liveRec.lastCountedMinuteMs,
      lastS3PollAt: 0,
    };
  }
  return { runId: seedRec.runId, tl: base, lastLogMs: seedRec.anchorMs, lastCountedMinute: seedRec.anchorMs - MIN, lastS3PollAt: 0 };
}

function persist(paths: DemoPaths, rt: Runtime): void {
  if (rt.runId.startsWith('bare-')) return;
  const rec: LiveRecord = { runId: rt.runId, transitions: [...rt.tl.transitions], lastLogMs: rt.lastLogMs, lastCountedMinuteMs: rt.lastCountedMinute };
  writeJson(paths.live, rec);
}

/** Fill any hole between the last thing written and now (seed-to-live delay, a restart). */
async function catchUp(aws: DemoAws, rt: Runtime, now: number): Promise<void> {
  const currentMinute = floorMinute(now);
  const earliest = currentMinute - num(env.SIM_GAP_FILL_MAX_MIN, 180) * MIN;
  const from = Math.max(rt.lastCountedMinute + MIN, earliest);
  const points = from < currentMinute ? historyPoints(rt.tl, from, currentMinute) : [];
  const logs = logEvents(rt.tl, Math.max(rt.lastLogMs, earliest), now);
  if (points.length > 0 || logs.length > 0) {
    out(`[web-edge-demo] catching up ${Math.max(0, (currentMinute - from) / MIN)} min since the last write (${points.length} points, ${logs.length} log lines)`);
    await aws.putMetricPoints(points);
    await aws.putLogEvents(logs);
  }
  rt.lastCountedMinute = Math.max(rt.lastCountedMinute, currentMinute - MIN);
  rt.lastLogMs = Math.max(rt.lastLogMs, now);
}

function applyTransition(rt: Runtime, tr: DemoTransition): void {
  const before = stateAt(rt.tl, tr.at);
  rt.tl = withTransition(rt.tl, tr);
  const pool = tr.to === 'fixing' ? ` (DB_POOL_MAX=${tr.poolMax ?? RELEASE.goodPoolMax})` : '';
  out(`[web-edge-demo] ${hhmmss(tr.at)} state ${before} -> ${tr.to}${pool} via ${tr.source}`);
}

async function live(paths: DemoPaths, args: string[]): Promise<void> {
  const cfg = awsConfig();
  const aws = new DemoAws(cfg, pacing(), out);
  const tickMs = Math.max(5_000, num(env.SIM_TICK_MS, 15_000));
  const s3PollMs = Math.max(0, num(env.SIM_S3_POLL_MS, 15_000));
  const durationS = num(flag(args, '--for') ?? env.SIM_LIVE_DURATION_S, 0);
  const startedAt = Date.now();
  const stopAt = durationS > 0 ? startedAt + durationS * 1000 : Number.POSITIVE_INFINITY;
  const { configBucket, envKey } = WEB_EDGE_DEMO.s3;

  let stopping = false;
  let wake: (() => void) | undefined;
  const nap = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(0, ms));
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  const stop = (why: string): void => {
    if (!stopping) out(`[web-edge-demo] ${why}: stopping after the current tick`);
    stopping = true;
    wake?.();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGUSR1', () => {
    out('[web-edge-demo] SIGUSR1: fix requested');
    writeControl(paths.control, 'fixing');
    wake?.();
  });
  process.on('SIGUSR2', () => {
    out('[web-edge-demo] SIGUSR2: fault requested');
    writeControl(paths.control, 'fault');
    wake?.();
  });
  let rt = loadRuntime(paths, startedAt);
  // A person editing the control file should not wait for the next 15 s tick (our
  // own writes match `lastApplied` and do not wake the loop).
  watchFile(paths.control, { interval: 1000 }, () => {
    if (readControl(paths.control) !== rt.lastApplied) wake?.();
  });
  out(`[web-edge-demo] live against ${cfg.endpoint}, pid ${process.pid}, tick ${tickMs / 1000}s, S3 poll ${s3PollMs ? `${s3PollMs / 1000}s` : 'off'}`);
  out(`  control file ${paths.control} (fault | fixing | healthy), or kill -USR1 ${process.pid} to fix, -USR2 to break again`);
  printFixHowTo();

  const tick = async (t: number): Promise<void> => {
    // A re-seed while running: pick up the new timeline.
    const seedRec = readJson<SeedRecord>(paths.seed);
    if (seedRec && seedRec.runId !== rt.runId) {
      out('[web-edge-demo] a new seed was written; reloading its timeline');
      rt = loadRuntime(paths, t);
      await catchUp(aws, rt, t);
    }

    // 1. The control file, the one switch everything else writes through.
    const derived = stateAt(rt.tl, t);
    const desired = readControl(paths.control);
    if (desired === undefined) {
      writeControl(paths.control, derived);
      rt.lastApplied = derived;
    } else if (desired !== rt.lastApplied) {
      rt.lastApplied = desired;
      if (desired === 'fixing' && derived === 'healthy') {
        writeControl(paths.control, 'healthy');
        rt.lastApplied = 'healthy';
      } else if (desired !== derived) {
        const poolMax = rt.lastPoolMax !== undefined && rt.lastPoolMax > 0 ? rt.lastPoolMax : RELEASE.goodPoolMax;
        applyTransition(rt, { at: t, to: desired, source: 'control-file', ...(desired === 'fixing' ? { poolMax } : {}) });
      }
    }

    // 2. Watch production.env: a person's real fix starts the recovery.
    if (s3PollMs > 0 && t - rt.lastS3PollAt >= s3PollMs - 500) {
      rt.lastS3PollAt = t;
      try {
        const obj = await aws.getObjectText(configBucket, envKey);
        const pool = obj ? parsePoolMax(obj.text) : undefined;
        if (pool !== rt.lastPoolMax) out(`[web-edge-demo] ${hhmmss(t)} ${ENV_S3_URI} DB_POOL_MAX=${pool ?? '(missing)'}`);
        rt.lastPoolMax = pool;
        if (pool !== undefined && pool > 0 && stateAt(rt.tl, t) === 'fault') {
          applyTransition(rt, { at: t, to: 'fixing', poolMax: pool, source: 's3' });
          writeControl(paths.control, 'fixing');
          rt.lastApplied = 'fixing';
        }
      } catch (error) {
        out(`[web-edge-demo] S3 poll failed, will retry: ${errorName(error)}`);
      }
    }

    // 3. A finished recovery settles the control file on `healthy`.
    if (stateAt(rt.tl, t) === 'healthy' && rt.lastApplied === 'fixing') {
      writeControl(paths.control, 'healthy');
      rt.lastApplied = 'healthy';
      out(`[web-edge-demo] ${hhmmss(t)} recovery complete: state healthy`);
    }

    // 4. Metrics: every gauge now, plus the counts of each minute that just closed.
    const points = tickPoints(rt.tl, t);
    let counted = rt.lastCountedMinute;
    for (let m = rt.lastCountedMinute + MIN; m + MIN <= t; m += MIN) {
      points.push(...countPoints(rt.tl, m));
      counted = m;
    }
    try {
      await aws.putMetricPoints(points);
      rt.lastCountedMinute = counted;
    } catch (error) {
      out(`[web-edge-demo] metric write failed, next tick retries the counts: ${errorName(error)}`);
    }

    // 5. Logs since the last tick.
    try {
      await aws.putLogEvents(logEvents(rt.tl, rt.lastLogMs, t));
      rt.lastLogMs = t;
    } catch (error) {
      out(`[web-edge-demo] log write failed, next tick retries these lines: ${errorName(error)}`);
    }
    persist(paths, rt);
  };

  try {
    await catchUp(aws, rt, Date.now());
    persist(paths, rt);
    let lastMinute = floorMinute(Date.now());
    let lastTickAt = 0;
    let next = Date.now();
    while (!stopping && Date.now() < stopAt) {
      const t = Date.now();
      if (t - lastTickAt >= 3_000) {
        lastTickAt = t;
        try {
          await tick(t);
        } catch (error) {
          out(`[web-edge-demo] tick failed, continuing: ${errorName(error)}`);
        }
      }
      const minute = floorMinute(Date.now());
      if (minute !== lastMinute) {
        const prev = aws.ledger.minute(lastMinute);
        const w = sampleWorld(rt.tl, Date.now());
        const ops = Object.entries(prev.byOp)
          .map(([op, n]) => `${op} ${n}`)
          .join(', ');
        out(
          `[web-edge-demo] ${hhmmss(lastMinute).slice(0, 5)}Z state=${stateAt(rt.tl, Date.now())} healthy=${w.inService}/6 5xx=${w.global5xx.toFixed(2)}% ` +
            `requests=${prev.total}/min (${ops || 'none'}) throttled=${aws.ledger.throttled}`,
        );
        lastMinute = minute;
      }
      next = Math.ceil((Date.now() + 1) / tickMs) * tickMs;
      await nap(Math.min(next, stopAt) - Date.now());
    }
  } finally {
    unwatchFile(paths.control);
    persist(paths, rt);
    aws.destroy();
    out(`[web-edge-demo] stopped. state=${readControl(paths.control) ?? 'unknown'}`);
    printLedger(aws);
  }
}

// ── reset / status ───────────────────────────────────────────────────────────

async function reset(paths: DemoPaths, args: string[]): Promise<void> {
  const cfg = awsConfig();
  const aws = new DemoAws(cfg, pacing(), out);
  const { configBucket, envKey } = WEB_EDGE_DEMO.s3;
  try {
    // S3 first, then the control file: a running live process must never see
    // `fault` while the fixed file is still in S3 (it would start fixing again).
    await aws.ensureBucket(configBucket);
    await aws.putObject(configBucket, envKey, productionEnv(0), 'text/plain', { release: `web-edge ${RELEASE.toVersion}`, change: RELEASE.change });
  } finally {
    aws.destroy();
  }
  writeControl(paths.control, 'fault');
  out(`[web-edge-demo] reset: ${ENV_S3_URI} has DB_POOL_MAX=0 again, state=fault (${paths.control})`);
  out('  a running live process breaks the four v2.3.1 hosts again at its next tick');
  const reseed = flag(args, '--reseed');
  if (reseed !== undefined && reseed !== 'false') {
    out('[web-edge-demo] --reseed: writing a fresh 60-minute history');
    await seed(paths);
  }
}

async function status(paths: DemoPaths): Promise<void> {
  const seedRec = readJson<SeedRecord>(paths.seed);
  const liveRec = readJson<LiveRecord>(paths.live);
  out(`control   ${paths.control}: ${readControl(paths.control) ?? '(missing)'}`);
  if (seedRec) {
    out(`seed      run ${seedRec.runId} against ${seedRec.endpoint}`);
    out(`          canary ${new Date(seedRec.canaryAt).toISOString()}, all regions ${new Date(seedRec.canaryAt + TIMING.story.wave2Start).toISOString()}`);
  } else {
    out('seed      (none)');
  }
  if (liveRec && seedRec && liveRec.runId === seedRec.runId) {
    const tl: DemoTimeline = { seed: seedRec.seed, canaryAt: seedRec.canaryAt, transitions: liveRec.transitions };
    out(`live      last write ${new Date(liveRec.lastLogMs).toISOString()}, ${liveRec.transitions.length} transition(s), model state ${stateAt(tl, Date.now())}`);
  }
  const aws = new DemoAws(awsConfig(), pacing(), out);
  try {
    const obj = await aws.getObjectText(WEB_EDGE_DEMO.s3.configBucket, WEB_EDGE_DEMO.s3.envKey);
    out(`s3        ${ENV_S3_URI}: ${obj ? `DB_POOL_MAX=${parsePoolMax(obj.text) ?? '(missing)'}` : '(no object)'}`);
  } finally {
    aws.destroy();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args.find((a) => !a.startsWith('--')) ?? 'status';
  const paths = demoPaths(env);
  if (command === 'seed') await seed(paths);
  else if (command === 'live') await live(paths, args);
  else if (command === 'reset') await reset(paths, args);
  else if (command === 'status') await status(paths);
  else throw new Error(`unknown command "${command}" (seed | live | reset | status)`);
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    process.stderr.write(`web-edge-demo failed: ${errorName(error)}\n`);
    process.exit(1);
  },
);
