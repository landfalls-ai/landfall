// `nx run simulation:cascade-demo:<command>`: the cascading-failure demo incident.
//
//   seed    build the network (a VPC, three NAT gateways, three private route
//           tables, every table routed through one zone's gateway), plant the
//           versioned production.env, recreate the demo's log groups and write
//           60 minutes of healthy history plus the two old changes.
//   live    the long-running ticker. Every tick it reads the route tables and
//           production.env (the two things a person fixes), then writes the
//           current point of every series and the lines since the last tick.
//   arm     tell live to start the network event at a hidden minute inside a
//           window (default 3 to 8 minutes from now). An unrelated inventory
//           deploy starts right away.
//   fault   start the network event now.   heal   end it.
//   drift   play the nightly pipeline: put every route back as configured.
//   fix     apply a fix yourself, for rehearsals: --routes=independent|partial|
//           consolidated and/or --config=guard|shed|bad.
//   reset   routes and config back to the broken starting point.
//   status  where the story is. Says nothing about the cause unless --reveal.
//
// Never calls the Landfall API and never fires a trigger. Talks only to the
// LocalStack endpoint in AWS_ENDPOINT_URL, paced for a shared sandbox.
//
// Env: AWS_ENDPOINT_URL (default http://localhost:4566), AWS_REGION, AWS_ACCESS_KEY_ID,
// AWS_SECRET_ACCESS_KEY, SIM_CASCADE_BASE (/tmp/cascade-demo), SIM_SEED (random),
// SIM_ZONE (a|b|c, default chosen by the seed), SIM_NETWORK_MODE (auto|ec2|s3),
// SIM_TICK_MS (20000), SIM_MAX_REQUESTS_PER_10S (10), SIM_MIN_GAP_MS (250),
// SIM_LIVE_DURATION_S (unset: run until stopped), SIM_GAP_FILL_MAX_MIN (180),
// SIM_NOTIFY (1: a desktop notification when an alert fires; 0 turns it off).

import { execFile } from 'node:child_process';
import { unwatchFile, watchFile } from 'node:fs';
import { DEFAULT_PACING, DemoAws, errorName, type DemoAwsConfig, type PacingOptions } from '../web-edge-demo/aws';
import {
  cascadePaths,
  parseWindow,
  queueCommand,
  readJson,
  removeFile,
  takeCommands,
  writeJson,
  type AlertRecord,
  type CascadePaths,
  type CommandName,
  type LiveRecord,
  type SeedRecord,
} from './control';
import { NetworkActuator, detectNetworkMode, type NetworkMode } from './infra';
import { buildHistory, independentRoutes, logEvents } from './lines';
import {
  consolidatedRoutes,
  countPoints,
  createTimeline,
  faultAt,
  floorMinute,
  historyPoints,
  sampleAt,
  sampleMinute,
  stageAt,
  tickPoints,
  unitHash,
  withEvent,
  zoneForSeed,
  type CascadeEvent,
  type CascadeTimeline,
  type Infra,
} from './model';
import {
  BAD_CONFIG,
  CASCADE,
  CHANGES,
  DB,
  ENV_S3_URI,
  HOST_COUNT,
  MIN,
  NETWORK,
  PREVIOUS_CONFIG,
  ROUTES_S3_URI,
  ZONES,
  ZONE_COUNT,
  describeConfig,
  guardOf,
  parseAppConfig,
  productionEnv,
  rootCause,
  sameConfig,
  type AppConfig,
} from './refs';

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
    maxPerWindow: Math.max(1, num(env.SIM_MAX_REQUESTS_PER_10S, 10)),
    minGapMs: Math.max(0, num(env.SIM_MIN_GAP_MS, DEFAULT_PACING.minGapMs)),
    metricBatch: Math.min(1000, Math.max(1, num(env.SIM_METRIC_BATCH, DEFAULT_PACING.metricBatch))),
  };
}

async function networkMode(cfg: DemoAwsConfig): Promise<NetworkMode> {
  const forced = (env.SIM_NETWORK_MODE ?? 'auto').toLowerCase();
  if (forced === 'ec2' || forced === 's3') return forced;
  return detectNetworkMode(cfg.endpoint);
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

function timelineFrom(seedRec: SeedRecord, events: readonly CascadeEvent[]): CascadeTimeline {
  let tl = createTimeline(seedRec.anchorMs, seedRec.seed, seedRec.infra, seedRec.zone);
  for (const e of events) tl = withEvent(tl, e);
  return tl;
}

function currentRoutes(tl: CascadeTimeline, t: number): number[] {
  let routes = consolidatedRoutes(tl.zone);
  for (const e of tl.events) if (e.kind === 'routes' && e.at <= t) routes = e.routes;
  return routes;
}

function currentConfig(tl: CascadeTimeline, t: number): AppConfig {
  let config = BAD_CONFIG;
  for (const e of tl.events) if (e.kind === 'config' && e.at <= t) config = e.config;
  return config;
}

function faultActive(tl: CascadeTimeline, t: number): boolean {
  let on = false;
  for (const e of tl.events) if (e.kind === 'fault' && e.at <= t) on = e.on;
  return on;
}

const sameRoutes = (a: number[], b: number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** How many private tables avoid the impaired gateway (the host-side view; says nothing about why). */
function routesSummary(tl: CascadeTimeline, routes: number[]): string {
  const ok = routes.filter((r) => r >= 0 && r !== tl.zone).length;
  return `${ok} of ${ZONE_COUNT} private route tables have a healthy way out`;
}

// ── seed ─────────────────────────────────────────────────────────────────────

function zoneFromEnv(seed: number): number {
  const raw = (env.SIM_ZONE ?? '').trim().toLowerCase();
  const byLetter = ['a', 'b', 'c'].indexOf(raw.slice(-1));
  if (raw && byLetter >= 0) return byLetter;
  return zoneForSeed(seed);
}

async function plantConfig(aws: DemoAws, anchorMs: number): Promise<void> {
  const { configBucket, envKey } = CASCADE.s3;
  const W = CHANGES.webEdge;
  await aws.ensureBucket(configBucket);
  await aws.enableVersioning(configBucket);
  await aws.putObject(configBucket, envKey, productionEnv(PREVIOUS_CONFIG, { version: W.previous, change: W.previousChange }, anchorMs - W.previousAgoMs), 'text/plain', {
    release: `web-edge ${W.previous}`,
    change: W.previousChange,
    'deployed-at': new Date(anchorMs - W.previousAgoMs).toISOString(),
  });
  await aws.putObject(configBucket, envKey, productionEnv(BAD_CONFIG, W, anchorMs - W.agoMs), 'text/plain', {
    release: `web-edge ${W.version}`,
    change: W.change,
    'deployed-at': new Date(anchorMs - W.agoMs).toISOString(),
  });
}

async function seed(paths: CascadePaths, args: string[]): Promise<void> {
  const cfg = awsConfig();
  const seedNum = Math.floor(num(env.SIM_SEED, Math.floor(Math.random() * 1_000_000_000)));
  const zone = zoneFromEnv(seedNum);
  const mode = await networkMode(cfg);
  const aws = new DemoAws(cfg, pacing(), out);
  const reveal = flag(args, '--reveal') !== undefined;
  out(`[cascade-demo] seeding ${cfg.endpoint} (network: ${mode === 'ec2' ? 'real EC2 route tables' : `routes object ${ROUTES_S3_URI}`})`);
  let infra: Infra;
  let tl: CascadeTimeline;
  try {
    out('[cascade-demo] building the network');
    infra = await new NetworkActuator(aws, cfg, mode).ensure(consolidatedRoutes(zone));
    tl = createTimeline(Date.now(), seedNum, infra, zone);
    out('[cascade-demo] planting the versioned production.env');
    await plantConfig(aws, tl.anchorMs);
    out('[cascade-demo] recreating the demo log groups (a re-seed never mixes two stories)');
    for (const group of Object.values(CASCADE.logGroups)) await aws.deleteLogGroup(group);
    // Every group exists from the start, lines or not, so the catalog a responder's
    // agent discovers does not change shape when the incident begins.
    for (const which of Object.keys(CASCADE.logGroups) as Array<keyof typeof CASCADE.logGroups>) {
      await aws.ensureLogStream(CASCADE.logGroups[which], CASCADE.logStreams[which]);
    }
    const history = buildHistory(tl);
    out(`[cascade-demo] writing ${history.points.length} metric points for ${hhmmss(history.from)} .. ${hhmmss(history.to)}`);
    const metricCalls = await aws.putMetricPoints(history.points);
    out(`[cascade-demo] writing ${history.logs.length} log lines`);
    const logCalls = await aws.putLogEvents(history.logs);
    out(`  ${metricCalls} PutMetricData calls, ${logCalls} PutLogEvents calls`);
  } finally {
    aws.destroy();
  }
  const record: SeedRecord = {
    runId: `${tl.anchorMs}-${seedNum}`,
    seed: seedNum,
    zone,
    anchorMs: tl.anchorMs,
    infra,
    endpoint: cfg.endpoint,
    createdAt: new Date().toISOString(),
  };
  writeJson(paths.seed, record);
  removeFile(paths.live);
  removeFile(paths.commands);
  out('[cascade-demo] seeded: the system is healthy and nothing is scheduled.');
  if (reveal) out(`  zone ${ZONES[zone]} (${infra.zoneIds[zone]}), seed ${seedNum}`);
  printLedger(aws);
  out('Next: nx run simulation:cascade-demo:live, then cascade-demo:arm when the session starts.');
}

// ── live ─────────────────────────────────────────────────────────────────────

interface Runtime {
  runId: string;
  tl: CascadeTimeline;
  lastLogMs: number;
  lastCountedMinute: number;
  alerts: AlertRecord[];
  driftRuns: number;
  /** Consecutive closed minutes over/under each alert's line. */
  over5xx: number;
  under5xx: number;
  authLow: number;
  authOk: number;
  firing: Set<string>;
  lastAlertMinute: number;
}

function loadRuntime(paths: CascadePaths): Runtime | undefined {
  const seedRec = readJson<SeedRecord>(paths.seed);
  if (!seedRec) return undefined;
  const liveRec = readJson<LiveRecord>(paths.live);
  const resumed = liveRec && liveRec.runId === seedRec.runId ? liveRec : undefined;
  return {
    runId: seedRec.runId,
    tl: timelineFrom(seedRec, resumed?.events ?? []),
    lastLogMs: resumed?.lastLogMs ?? seedRec.anchorMs,
    lastCountedMinute: resumed?.lastCountedMinuteMs ?? seedRec.anchorMs - MIN,
    alerts: resumed?.alerts ?? [],
    driftRuns: resumed?.driftRuns ?? 0,
    over5xx: 0,
    under5xx: 0,
    authLow: 0,
    authOk: 0,
    firing: new Set((resumed?.alerts ?? []).map((a) => a.key)),
    lastAlertMinute: resumed?.lastCountedMinuteMs ?? seedRec.anchorMs - MIN,
  };
}

function persist(paths: CascadePaths, rt: Runtime): void {
  const rec: LiveRecord = {
    runId: rt.runId,
    events: [...rt.tl.events],
    lastLogMs: rt.lastLogMs,
    lastCountedMinuteMs: rt.lastCountedMinute,
    alerts: rt.alerts,
    driftRuns: rt.driftRuns,
  };
  writeJson(paths.live, rec);
}

function addEvent(rt: Runtime, ev: CascadeEvent): void {
  rt.tl = withEvent(rt.tl, ev);
}

function notify(title: string, text: string): void {
  if ((env.SIM_NOTIFY ?? '1') === '0' || process.platform !== 'darwin') return;
  const quote = (s: string): string => s.replace(/[\\"]/g, ' ');
  execFile('osascript', ['-e', `display notification "${quote(text)}" with title "${quote(title)}"`], () => undefined);
}

function raise(rt: Runtime, key: string, at: number, text: string): void {
  rt.firing.add(key);
  rt.alerts.push({ key, at, text });
  out('');
  out('  ================================================================');
  out(`  ALERT ${hhmmss(at)}  ${text}`);
  out('  ================================================================');
  out('');
  notify('Landfall demo: alert', text);
}

/** Alert rules, evaluated once per closed minute (like an alarm with a one-minute period). */
function evaluateAlerts(rt: Runtime, upTo: number): void {
  for (let m = rt.lastAlertMinute + MIN; m + MIN <= upTo; m += MIN) {
    rt.lastAlertMinute = m;
    const agg = sampleMinute(rt.tl, m);
    rt.over5xx = agg.global5xx > 5 ? rt.over5xx + 1 : 0;
    rt.under5xx = agg.global5xx < 1 ? rt.under5xx + 1 : 0;
    rt.authLow = agg.authSuccessPct < 50 ? rt.authLow + 1 : 0;
    rt.authOk = agg.authSuccessPct > 90 ? rt.authOk + 1 : 0;
    if (rt.over5xx >= 2 && !rt.firing.has('5xx')) {
      raise(rt, '5xx', m + MIN, `[SEV2] CloudFront ${CASCADE.distributionId} Global 5xxErrorRate ${agg.global5xx.toFixed(1)}% above 5% for 2 minutes, every edge region. Runbook: web-edge 5xx at the CDN.`);
    }
    if (rt.authLow >= 2 && agg.global5xx <= 15 && !rt.firing.has('payments') && !rt.firing.has('5xx')) {
      raise(rt, 'payments', m + MIN, `[SEV3] payments AuthorizationSuccessRate ${agg.authSuccessPct.toFixed(0)}% below 50% for 2 minutes. Checkout is serving; card payments are failing.`);
    }
    if (rt.under5xx >= 3 && rt.firing.delete('5xx')) out(`[cascade-demo] ${hhmmss(m + MIN)} alert cleared: Global 5xx back under 1% for 3 minutes`);
    if (rt.authOk >= 3 && rt.firing.delete('payments')) out(`[cascade-demo] ${hhmmss(m + MIN)} alert cleared: payment authorizations back above 90% for 3 minutes`);
  }
}

/** Fill any hole between the last thing written and now (seed-to-live delay, a restart). */
async function catchUp(aws: DemoAws, rt: Runtime, now: number): Promise<void> {
  const currentMinute = floorMinute(now);
  const earliest = currentMinute - num(env.SIM_GAP_FILL_MAX_MIN, 180) * MIN;
  const from = Math.max(rt.lastCountedMinute + MIN, earliest);
  const points = from < currentMinute ? historyPoints(rt.tl, from, currentMinute) : [];
  // And one sample for the minute in progress, so a start just before a minute
  // boundary does not leave that minute empty on every chart.
  points.push(...tickPoints(rt.tl, now));
  const logs = logEvents(rt.tl, Math.max(rt.lastLogMs, earliest), now);
  out(`[cascade-demo] catching up ${Math.max(0, (currentMinute - from) / MIN)} min since the last write (${points.length} points, ${logs.length} log lines)`);
  await aws.putMetricPoints(points);
  await aws.putLogEvents(logs);
  rt.lastCountedMinute = Math.max(rt.lastCountedMinute, currentMinute - MIN);
  rt.lastLogMs = Math.max(rt.lastLogMs, now);
  rt.lastAlertMinute = Math.max(rt.lastAlertMinute, currentMinute - MIN);
}

async function live(paths: CascadePaths, args: string[]): Promise<void> {
  const cfg = awsConfig();
  const loaded = loadRuntime(paths);
  if (!loaded) {
    out('[cascade-demo] no seed record found; run cascade-demo:seed first.');
    process.exitCode = 1;
    return;
  }
  let rt: Runtime = loaded;
  const aws = new DemoAws(cfg, pacing(), out);
  let network = new NetworkActuator(aws, cfg, rt.tl.infra.mode);
  const tickMs = Math.max(5_000, num(env.SIM_TICK_MS, 20_000));
  const durationS = num(flag(args, '--for') ?? env.SIM_LIVE_DURATION_S, 0);
  const startedAt = Date.now();
  const stopAt = durationS > 0 ? startedAt + durationS * 1000 : Number.POSITIVE_INFINITY;
  const { configBucket, envKey } = CASCADE.s3;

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
    if (!stopping) out(`[cascade-demo] ${why}: stopping after the current tick`);
    stopping = true;
    wake?.();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  // A queued command should not wait for the next tick.
  watchFile(paths.commands, { interval: 1000 }, () => wake?.());
  out(`[cascade-demo] live against ${cfg.endpoint}, pid ${process.pid}, tick ${tickMs / 1000}s, network ${rt.tl.infra.mode}`);
  out('  commands (another terminal): cascade-demo:arm | fault | heal | drift | status');
  out('  keep this terminal off any shared screen: its alert lines are for the host.');

  const applyCommands = async (t: number): Promise<void> => {
    for (const c of takeCommands(paths.commands)) {
      if (c.cmd === 'arm') {
        if (faultAt(rt.tl) !== undefined) {
          out('[cascade-demo] arm ignored: the network event is already scheduled or running');
          continue;
        }
        const min = Math.max(2, c.minMin ?? 3);
        const max = Math.max(min, c.maxMin ?? 8);
        const at = t + Math.round((min + unitHash(rt.tl.seed, 'arm', t) * (max - min)) * MIN);
        addEvent(rt, { at: t, kind: 'deploy', source: 'command' });
        addEvent(rt, { at, kind: 'fault', on: true, source: 'timer' });
        out(`[cascade-demo] ${hhmmss(t)} armed: the network event starts at a hidden minute between ${min} and ${max} minutes from now`);
      } else if (c.cmd === 'fault') {
        if (faultActive(rt.tl, t)) out('[cascade-demo] fault ignored: the network event is already running');
        else {
          addEvent(rt, { at: t, kind: 'fault', on: true, source: 'command' });
          out(`[cascade-demo] ${hhmmss(t)} the network event starts now`);
        }
      } else if (c.cmd === 'heal') {
        addEvent(rt, { at: t, kind: 'fault', on: false, source: 'command' });
        out(`[cascade-demo] ${hhmmss(t)} the network event ends now`);
      } else if (c.cmd === 'drift') {
        rt.driftRuns += 1;
        const routes = consolidatedRoutes(rt.tl.zone);
        try {
          await network.setRoutes(rt.tl.infra, routes);
          addEvent(rt, { at: t, kind: 'drift', run: 481 + rt.driftRuns, source: 'command' });
          addEvent(rt, { at: t + 1, kind: 'routes', routes, source: 'drift' });
          out(`[cascade-demo] ${hhmmss(t)} drift: the pipeline put every private route back as configured`);
        } catch (error) {
          out(`[cascade-demo] drift failed, issue it again: ${errorName(error)}`);
        }
      }
    }
  };

  const tick = async (): Promise<void> => {
    // A re-seed while running: pick up the new timeline.
    const seedRec = readJson<SeedRecord>(paths.seed);
    if (seedRec && seedRec.runId !== rt.runId) {
      out('[cascade-demo] a new seed was written; reloading its timeline');
      rt = loadRuntime(paths) ?? rt;
      network = new NetworkActuator(aws, cfg, rt.tl.infra.mode);
      await catchUp(aws, rt, Date.now());
    }

    // 1. Commands from the other terminal.
    await applyCommands(Date.now());

    // 2. The two things a person fixes: the route tables and production.env.
    try {
      const routes = await network.readRoutes(rt.tl.infra, rt.tl.zone);
      const at = Date.now();
      if (!sameRoutes(routes, currentRoutes(rt.tl, at))) {
        addEvent(rt, { at, kind: 'routes', routes, source: rt.tl.infra.mode });
        out(`[cascade-demo] ${hhmmss(at)} routes changed: ${routesSummary(rt.tl, routes)}`);
      }
    } catch (error) {
      out(`[cascade-demo] route read failed, will retry: ${errorName(error)}`);
    }
    try {
      const obj = await aws.getObjectText(configBucket, envKey);
      const at = Date.now();
      const running = currentConfig(rt.tl, at);
      const wanted = obj ? parseAppConfig(obj.text, running) : running;
      if (!sameConfig(wanted, running)) {
        addEvent(rt, { at, kind: 'config', config: wanted, source: 's3' });
        out(`[cascade-demo] ${hhmmss(at)} ${ENV_S3_URI} changed: ${describeConfig(wanted)} (${guardOf(wanted) ? 'stops the overload feeding itself' : 'does not stop the overload'}); rolling restart over ${HOST_COUNT} hosts`);
      }
    } catch (error) {
      out(`[cascade-demo] config read failed, will retry: ${errorName(error)}`);
    }

    // 3. Metrics: every gauge now, plus the counts of each minute that just closed.
    const t = Date.now();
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
      out(`[cascade-demo] metric write failed, next tick retries the counts: ${errorName(error)}`);
    }

    // 4. Logs since the last tick.
    try {
      await aws.putLogEvents(logEvents(rt.tl, rt.lastLogMs, t));
      rt.lastLogMs = t;
    } catch (error) {
      out(`[cascade-demo] log write failed, next tick retries these lines: ${errorName(error)}`);
    }

    // 5. Alerts, once per closed minute.
    evaluateAlerts(rt, t);
    persist(paths, rt);
  };

  try {
    await catchUp(aws, rt, Date.now());
    persist(paths, rt);
    let lastMinute = floorMinute(Date.now());
    let lastTickAt = 0;
    while (!stopping && Date.now() < stopAt) {
      const now = Date.now();
      if (now - lastTickAt >= 3_000) {
        lastTickAt = now;
        try {
          await tick();
        } catch (error) {
          out(`[cascade-demo] tick failed, continuing: ${errorName(error)}`);
        }
      }
      const minute = floorMinute(Date.now());
      if (minute !== lastMinute) {
        const prev = aws.ledger.minute(lastMinute);
        const s = sampleAt(rt.tl, Date.now());
        out(
          `[cascade-demo] ${hhmmss(lastMinute).slice(0, 5)}Z stage=${stageAt(rt.tl, Date.now())} 5xx=${s.global5xx.toFixed(1)}% healthy=${s.healthyHosts}/${HOST_COUNT} ` +
            `db=${Math.round(s.dbConnections)}/${DB.maxConnections} payments_ok=${s.authSuccessPct.toFixed(0)}% queue=${Math.round(s.backlog)} dlq=${Math.round(s.dlq)} ` +
            `requests=${prev.total}/min throttled=${aws.ledger.throttled}`,
        );
        lastMinute = minute;
      }
      const next = Math.ceil((Date.now() + 1) / tickMs) * tickMs;
      await nap(Math.min(next, stopAt) - Date.now());
    }
  } finally {
    unwatchFile(paths.commands);
    persist(paths, rt);
    aws.destroy();
    out(`[cascade-demo] stopped. stage=${stageAt(rt.tl, Date.now())}`);
    printLedger(aws);
  }
}

// ── one-shot commands ────────────────────────────────────────────────────────

function command(paths: CascadePaths, cmd: CommandName, args: string[]): void {
  if (!readJson<SeedRecord>(paths.seed)) {
    out('[cascade-demo] no seed record found; run cascade-demo:seed first.');
    process.exitCode = 1;
    return;
  }
  const [minMin, maxMin] = parseWindow(flag(args, '--window'), [3, 8]);
  queueCommand(paths.commands, { cmd, issuedAt: Date.now(), ...(cmd === 'arm' ? { minMin, maxMin } : {}) });
  out(`[cascade-demo] ${cmd} queued; the live process picks it up at its next tick (it must be running).`);
}

function partialRoutes(zone: number): number[] {
  // One table moved to its own gateway; the impaired zone's own table and one other still consolidated.
  const routes = consolidatedRoutes(zone);
  const other = (zone + 1) % ZONE_COUNT;
  routes[other] = other;
  return routes;
}

function evacuatedRoutes(zone: number): number[] {
  const routes = independentRoutes();
  routes[zone] = (zone + 1) % ZONE_COUNT;
  return routes;
}

async function fix(paths: CascadePaths, args: string[]): Promise<void> {
  const seedRec = readJson<SeedRecord>(paths.seed);
  if (!seedRec) {
    out('[cascade-demo] no seed record found; run cascade-demo:seed first.');
    process.exitCode = 1;
    return;
  }
  const cfg = awsConfig();
  const aws = new DemoAws(cfg, pacing(), out);
  try {
    const routes = flag(args, '--routes');
    if (routes) {
      const wanted = routes === 'independent' ? evacuatedRoutes(seedRec.zone) : routes === 'partial' ? partialRoutes(seedRec.zone) : consolidatedRoutes(seedRec.zone);
      await new NetworkActuator(aws, cfg, seedRec.infra.mode).setRoutes(seedRec.infra, wanted);
      out(`[cascade-demo] routes written (${routes}).`);
    }
    const config = flag(args, '--config');
    if (config) {
      const wanted: AppConfig = config === 'guard' ? { ...BAD_CONFIG, timeoutMs: 2_000, retries: 1 } : config === 'shed' ? { ...BAD_CONFIG, shed: 200 } : BAD_CONFIG;
      await aws.putObject(CASCADE.s3.configBucket, CASCADE.s3.envKey, productionEnv(wanted), 'text/plain', { release: `web-edge ${CHANGES.webEdge.version}` });
      out(`[cascade-demo] ${ENV_S3_URI} written (${config}).`);
    }
    if (!routes && !config) out('nothing to do: pass --routes=independent|partial|consolidated and/or --config=guard|shed|bad');
  } finally {
    aws.destroy();
  }
}

async function reset(paths: CascadePaths): Promise<void> {
  await fix(paths, ['--routes=consolidated', '--config=bad']);
  out('[cascade-demo] reset: routes and config are back at the broken starting point. A running live process notices within a tick.');
  out('  For a clean chart, recreate the sandbox container and seed again (CloudWatch data cannot be deleted).');
}

function status(paths: CascadePaths, args: string[]): void {
  const seedRec = readJson<SeedRecord>(paths.seed);
  if (!seedRec) {
    out('seed      (none)');
    return;
  }
  const liveRec = readJson<LiveRecord>(paths.live);
  const events = liveRec && liveRec.runId === seedRec.runId ? liveRec.events : [];
  const tl = timelineFrom(seedRec, events);
  const now = Date.now();
  const s = sampleAt(tl, now);
  out(`seed      run ${seedRec.runId} against ${seedRec.endpoint} (network ${seedRec.infra.mode})`);
  out(`live      ${liveRec && liveRec.runId === seedRec.runId ? `last write ${new Date(liveRec.lastLogMs).toISOString()}` : 'not started'}`);
  out(`stage     ${stageAt(tl, now)}`);
  out(`now       5xx ${s.global5xx.toFixed(1)}%, healthy hosts ${s.healthyHosts}/${HOST_COUNT}, db ${Math.round(s.dbConnections)}/${DB.maxConnections}, payments ok ${s.authSuccessPct.toFixed(0)}%, queue ${Math.round(s.backlog)}, dlq ${Math.round(s.dlq)}`);
  for (const a of liveRec?.alerts ?? []) out(`alert     ${hhmmss(a.at)} ${a.text}`);
  if (flag(args, '--reveal') === undefined) {
    out('          (add -- --reveal for the zone, the fault time and the root cause)');
    return;
  }
  const f = faultAt(tl);
  out(`zone      ${ZONES[seedRec.zone]} (${seedRec.infra.zoneIds[seedRec.zone]}), gateway ${seedRec.infra.natIds[seedRec.zone]} (${NETWORK.natNames[seedRec.zone]})`);
  out(`fault     ${f === undefined ? 'not scheduled' : `${new Date(f).toISOString()}${f > now ? ` (in ${Math.round((f - now) / 1000)} s)` : ''}`}`);
  out(`routes    ${routesSummary(tl, currentRoutes(tl, now))}: ${currentRoutes(tl, now).map((r, z) => `${NETWORK.rtbNames[z]} -> ${r < 0 ? 'none' : NETWORK.natNames[r]}`).join(', ')}`);
  out(`config    ${describeConfig(currentConfig(tl, now))} (${guardOf(currentConfig(tl, now)) ? 'guard on' : 'guard off'})`);
  out(`cause     ${rootCause(seedRec.zone, seedRec.infra.zoneIds[seedRec.zone])}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args.find((a) => !a.startsWith('--')) ?? 'status';
  const paths = cascadePaths(env);
  if (cmd === 'seed') await seed(paths, args);
  else if (cmd === 'live') await live(paths, args);
  else if (cmd === 'arm' || cmd === 'fault' || cmd === 'heal' || cmd === 'drift') command(paths, cmd, args);
  else if (cmd === 'fix') await fix(paths, args);
  else if (cmd === 'reset') await reset(paths);
  else if (cmd === 'status') status(paths, args);
  else throw new Error(`unknown command "${cmd}" (seed | live | arm | fault | heal | drift | fix | reset | status)`);
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (error: unknown) => {
    process.stderr.write(`cascade-demo failed: ${errorName(error)}\n`);
    process.exit(1);
  },
);
