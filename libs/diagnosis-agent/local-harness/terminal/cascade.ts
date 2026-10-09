// terminal/cascade.ts - the cascade-demo simulation as the room's world, and the
// widgets a person would build from it.
//
// `libs/simulation/src/cascade-demo` is a long-running simulator, not a scenario
// with a trigger: `seed` builds the world in LocalStack (a VPC, three NAT
// gateways, route tables, production.env, log groups, an hour of healthy
// history), `live` ticks new points every few seconds, `fault` starts the
// network event. This module runs those as child processes of the harness,
// against LOCAL LocalStack only (it refuses any other endpoint), and reads the
// same series back for the widgets carol builds by hand.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sleep } from './measure';

const REPO = resolve(__dirname, '..', '..', '..', '..');

/** The alert the room is declared from (demos/live-session/SCENARIO.md, "on the alert"). */
export const CASCADE_INCIDENT_TITLE = 'Checkout and catalog 5xx on E123ABC, every edge region';
export const CASCADE_INCIDENT_SEVERITY = 'sev2';

export interface CascadeSim {
  /** `$SIM_CASCADE_BASE`: where seed, live and the commands keep their files. */
  base: string;
  endpoint: string;
  /** When the network event was started (the `fault` command queued), ms. */
  faultQueuedAt: number | null;
  stop(): Promise<void>;
}

export function localEndpoint(env: NodeJS.ProcessEnv = process.env): string {
  const endpoint = env.AWS_ENDPOINT_URL ?? 'http://localhost:4566';
  const host = new URL(endpoint).hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(`the cascade story seeds and writes to AWS_ENDPOINT_URL, which must be a local LocalStack (got ${endpoint}); it will not touch a shared sandbox`);
  }
  return endpoint;
}

function simEnv(base: string, endpoint: string, tickMs: number): NodeJS.ProcessEnv {
  return {
    ...process.env,
    AWS_ENDPOINT_URL: endpoint,
    AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID ?? 'test',
    AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
    AWS_REGION: process.env.AWS_REGION ?? 'us-east-1',
    AWS_DEFAULT_REGION: process.env.AWS_REGION ?? 'us-east-1',
    SIM_CASCADE_BASE: base,
    SIM_TICK_MS: String(tickMs),
    SIM_NOTIFY: '0',
  };
}

function runCli(cmd: string, env: NodeJS.ProcessEnv, logPath: string, extra: string[] = []): ChildProcess {
  const fd = openSync(logPath, 'a');
  const bin = join(REPO, 'node_modules', '.bin', 'ts-node');
  const child = spawn(bin, ['--project', 'libs/simulation/tsconfig.lib.json', '-r', 'tsconfig-paths/register', 'libs/simulation/src/cascade-demo/cli.ts', cmd, ...extra], {
    cwd: REPO,
    env,
    stdio: ['ignore', fd, fd],
  });
  child.on('exit', () => closeSync(fd));
  return child;
}

async function waitForLog(path: string, needle: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path) && readFileSync(path, 'utf8').includes(needle)) return true;
    await sleep(500);
  }
  return false;
}

/** Seed the world (about a minute), start `live` and queue `fault`. With
 * `reuseSeed` the existing seed record at `base` is kept (a rehearsal). */
export async function startCascade(opts: { runDir: string; base?: string; reuseSeed?: boolean; tickMs?: number; log: (l: string) => void }): Promise<CascadeSim> {
  const endpoint = localEndpoint();
  const dir = join(opts.runDir, 'cascade');
  mkdirSync(dir, { recursive: true });
  const base = opts.base ? resolve(opts.base) : join(dir, 'state');
  const env = simEnv(base, endpoint, opts.tickMs ?? 10_000);
  const seedLog = join(dir, 'seed.log');
  const liveLog = join(dir, 'live.log');

  if (!(opts.reuseSeed && existsSync(`${base}.seed.json`))) {
    opts.log(`cascade: seeding ${endpoint} (about a minute); log ${seedLog}`);
    const seed = runCli('seed', env, seedLog);
    const code = await new Promise<number | null>((done) => seed.on('exit', (c) => done(c)));
    if (code !== 0) throw new Error(`cascade seed failed (exit ${code}); see ${seedLog}`);
  } else {
    opts.log(`cascade: reusing the seed at ${base}`);
  }

  const live = runCli('live', env, liveLog);
  // A run that dies must not leave the ticker writing to LocalStack.
  process.on('exit', () => {
    if (live.exitCode === null) live.kill('SIGTERM');
  });
  const sim: CascadeSim = {
    base,
    endpoint,
    faultQueuedAt: null,
    async stop() {
      if (live.exitCode === null) {
        live.kill('SIGTERM');
        await Promise.race([new Promise((r) => live.on('exit', r)), sleep(15_000)]);
        if (live.exitCode === null) live.kill('SIGKILL');
      }
    },
  };
  if (!(await waitForLog(liveLog, 'live against', 120_000))) {
    await sim.stop();
    throw new Error(`the cascade's live ticker never started; see ${liveLog}`);
  }
  opts.log(`cascade: live ticker running (pid ${live.pid}); log ${liveLog}`);
  // The same line `cascade-demo fault` appends to the command queue.
  appendFileSync(`${base}.cmd.jsonl`, `${JSON.stringify({ cmd: 'fault', issuedAt: Date.now() })}\n`);
  sim.faultQueuedAt = Date.now();
  if (await waitForLog(liveLog, 'the network event starts now', 60_000)) opts.log('cascade: the network event is running');
  else opts.log('cascade: the fault was queued but live has not confirmed it yet');
  return sim;
}

// ── reading the world back (what a person's console would show) ──────────────

const CW_TARGET = 'GraniteServiceVersion20100801';
const LOGS_TARGET = 'Logs_20140328';

async function awsJson(endpoint: string, service: 'monitoring' | 'logs', target: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${endpoint}/`, {
    method: 'POST',
    headers: {
      'content-type': service === 'logs' ? 'application/x-amz-json-1.1' : 'application/x-amz-json-1.0',
      'x-amz-target': target,
      authorization: `AWS4-HMAC-SHA256 Credential=test/20260101/us-east-1/${service}/aws4_request, SignedHeaders=host, Signature=x`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${target}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as Record<string, unknown>;
}

export interface SeriesPoint {
  t: string;
  v: number;
}
export interface Series {
  label: string;
  unit?: string;
  points: SeriesPoint[];
}

/** `nat-web-edge-1a` -> `us-east-1a` (the zone a person reads the gateway by). */
export function zoneOfNat(natId: string): string {
  const m = /-(\d)([a-z])$/.exec(natId);
  return m ? `us-east-${m[1]}${m[2]}` : natId;
}

/** One metric of AWS/NATGateway for every gateway, one series per gateway named
 * by its zone, oldest point first. */
export async function readNatSeries(endpoint: string, metricName: string, minutes: number, unit?: string): Promise<Series[]> {
  const listed = (await awsJson(endpoint, 'monitoring', `${CW_TARGET}.ListMetrics`, { Namespace: 'AWS/NATGateway', MetricName: metricName })) as {
    Metrics?: Array<{ Dimensions?: Array<{ Name: string; Value: string }> }>;
  };
  const ids = [...new Set((listed.Metrics ?? []).flatMap((m) => (m.Dimensions ?? []).filter((d) => d.Name === 'NatGatewayId').map((d) => d.Value)))].sort();
  if (!ids.length) return [];
  const now = Math.floor(Date.now() / 1000);
  const res = (await awsJson(endpoint, 'monitoring', `${CW_TARGET}.GetMetricData`, {
    StartTime: now - minutes * 60,
    EndTime: now,
    MetricDataQueries: ids.map((id, i) => ({
      Id: `n${i}`,
      MetricStat: { Metric: { Namespace: 'AWS/NATGateway', MetricName: metricName, Dimensions: [{ Name: 'NatGatewayId', Value: id }] }, Period: 60, Stat: 'Sum' },
    })),
  })) as { MetricDataResults?: Array<{ Id: string; Timestamps?: Array<number | string>; Values?: number[] }> };
  return ids.map((id, i) => {
    const r = (res.MetricDataResults ?? []).find((x) => x.Id === `n${i}`);
    return { label: zoneOfNat(id), ...(unit ? { unit } : {}), points: pointsOf(r?.Timestamps ?? [], r?.Values ?? []) };
  });
}

/** Timestamps (epoch seconds or ISO) and values as chart points, oldest first. */
export function pointsOf(timestamps: Array<number | string>, values: number[]): SeriesPoint[] {
  return timestamps
    .map((ts, i) => ({ ms: typeof ts === 'number' ? ts * 1000 : Date.parse(ts), v: values[i] }))
    .filter((p) => Number.isFinite(p.ms) && Number.isFinite(p.v))
    .sort((a, b) => a.ms - b.ms)
    .map((p) => ({ t: new Date(p.ms).toISOString(), v: Math.round(p.v * 100) / 100 }));
}

export interface LogLine {
  t: string;
  level: 'error' | 'warn' | 'info';
  message: string;
}

export function levelOf(message: string): LogLine['level'] {
  if (/\b(error|err|fatal|etimedout|econn\w*|refused|timeout)\b/i.test(message)) return 'error';
  if (/\b(warn|warning|retry|retrying|slow)\b/i.test(message)) return 'warn';
  return 'info';
}

/** The newest `limit` lines of one log group, oldest first. */
export async function readLogLines(endpoint: string, group: string, minutes: number, limit: number): Promise<LogLine[]> {
  const res = (await awsJson(endpoint, 'logs', `${LOGS_TARGET}.FilterLogEvents`, { logGroupName: group, startTime: Date.now() - minutes * 60_000, limit: 500 })) as {
    events?: Array<{ timestamp?: number; message?: string }>;
  };
  return (res.events ?? [])
    .filter((e) => typeof e.timestamp === 'number' && e.message)
    .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))
    .slice(-limit)
    .map((e) => {
      const message = String(e.message).replace(/\s+/g, ' ').trim().slice(0, 180);
      return { t: new Date(e.timestamp as number).toISOString(), level: levelOf(message), message };
    });
}

/** The cascade's dependency chain as a topology (every link `inferred`: a
 * contributed link is always drawn unconfirmed). */
export function cascadeTopology(): Record<string, unknown> {
  const nodes = [
    { id: 'cloudfront', label: 'CloudFront E123ABC', kind: 'cdn', tone: 'warning' },
    { id: 'alb', label: 'ALB web-edge', kind: 'load-balancer', tone: 'warning' },
    { id: 'checkout', label: 'checkout (6 hosts)', kind: 'service', tone: 'critical' },
    { id: 'payments', label: 'payments', kind: 'service', tone: 'critical' },
    { id: 'nat-1a', label: 'NAT 1a', kind: 'nat-gateway', tone: 'serious' },
    { id: 'nat-1b', label: 'NAT 1b', kind: 'nat-gateway', tone: 'neutral' },
    { id: 'nat-1c', label: 'NAT 1c', kind: 'nat-gateway', tone: 'neutral' },
    { id: 'acquirer', label: 'card acquirer', kind: 'external', tone: 'neutral' },
    { id: 'db', label: 'checkout-db', kind: 'database', tone: 'serious' },
    { id: 'inventory', label: 'inventory', kind: 'service', tone: 'warning' },
    { id: 'orders', label: 'orders-worker', kind: 'service', tone: 'warning' },
  ];
  const edges = [
    { from: 'cloudfront', to: 'alb', kind: 'routes_to', trust: 'inferred' },
    { from: 'alb', to: 'checkout', kind: 'routes_to', trust: 'inferred' },
    { from: 'checkout', to: 'payments', kind: 'depends_on', trust: 'inferred', tone: 'critical' },
    { from: 'payments', to: 'nat-1a', kind: 'egress_via', trust: 'inferred', tone: 'critical' },
    { from: 'payments', to: 'nat-1b', kind: 'egress_via', trust: 'inferred' },
    { from: 'payments', to: 'nat-1c', kind: 'egress_via', trust: 'inferred' },
    { from: 'nat-1a', to: 'acquirer', kind: 'reaches', trust: 'inferred', tone: 'critical' },
    { from: 'nat-1b', to: 'acquirer', kind: 'reaches', trust: 'inferred' },
    { from: 'nat-1c', to: 'acquirer', kind: 'reaches', trust: 'inferred' },
    { from: 'checkout', to: 'db', kind: 'depends_on', trust: 'inferred', tone: 'serious' },
    { from: 'inventory', to: 'db', kind: 'depends_on', trust: 'inferred' },
    { from: 'orders', to: 'db', kind: 'depends_on', trust: 'inferred' },
  ];
  return { focus: 'payments', nodes, edges, legend: 'Every default route points at the NAT gateway in one zone. Links are drawn from the room, not confirmed.' };
}

/** Which zone the seed put the fault in, and the gateway every default route leads to. */
export function impairedGateway(base: string): { zone: string; nat: string } | null {
  try {
    const rec = JSON.parse(readFileSync(`${base}.seed.json`, 'utf8')) as { zone?: number };
    const letter = ['a', 'b', 'c'][rec.zone ?? -1];
    return letter ? { zone: `us-east-1${letter}`, nat: `nat-web-edge-1${letter}` } : null;
  } catch {
    return null;
  }
}

export type CarolBuild = 'nat-bytes' | 'payments-log' | 'topology' | 'route-tables';

/** The data of one widget carol builds by hand, read from the same world her
 * teammates' agents read through the room's signals. Throws when the world has
 * nothing to show: a widget with invented numbers would measure nothing. */
export async function buildCarolWidget(build: CarolBuild, sim: Pick<CascadeSim, 'base' | 'endpoint' | 'faultQueuedAt'>): Promise<Record<string, unknown>> {
  switch (build) {
    case 'nat-bytes': {
      const series = await readNatSeries(sim.endpoint, 'BytesOutToDestination', 20, 'Bytes');
      if (!series.some((s) => s.points.length)) throw new Error('no AWS/NATGateway BytesOutToDestination points in LocalStack: is the cascade seeded?');
      const markers = sim.faultQueuedAt && sim.faultQueuedAt > Date.now() - 20 * 60_000 ? [{ t: new Date(sim.faultQueuedAt).toISOString(), label: 'network event starts', kind: 'event' }] : [];
      return { series, ...(markers.length ? { markers } : {}) };
    }
    case 'payments-log': {
      const lines = await readLogLines(sim.endpoint, '/landfall/services/payments', 30, 20);
      if (!lines.length) throw new Error('no lines in /landfall/services/payments: is the cascade seeded?');
      return { lines };
    }
    case 'topology':
      return cascadeTopology();
    case 'route-tables': {
      const hit = impairedGateway(sim.base);
      const nat = hit?.nat ?? 'nat-web-edge-1a';
      return {
        columns: [
          { key: 'table', label: 'Route table', type: 'string' },
          { key: 'route', label: 'Default route', type: 'string' },
          { key: 'nat', label: 'Via', type: 'string' },
        ],
        rows: ['rtb-private-1a', 'rtb-private-1b', 'rtb-private-1c'].map((table) => ({ table, route: '0.0.0.0/0', nat })),
      };
    }
  }
}
