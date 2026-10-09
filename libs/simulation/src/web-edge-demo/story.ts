// web-edge-demo story model: a pure, deterministic function of (timeline, seed, t).
//
// The world underneath the telemetry is six origin hosts behind one ALB target
// group. Everything the demo writes (every metric point, every log line) is
// derived from those hosts' health over time, so the charts, the ALB counts, the
// crash-loop logs and the deploy lines cannot disagree with each other:
//
//   C-42m .. C       healthy, diurnal traffic noise
//   C  (T-18m)       web-edge v2.3.1 canary wave 1/2: eu-west-1 cell (origin-1, -2).
//                    The build reads production.env with DB_POOL_MAX=0, so checkout
//                    crash-loops on "pool size 0"; ALB 6 -> 4 healthy; eu-west-1 5xx
//                    climbs alone. Same minute: marketing-site static deploy plus a
//                    CloudFront invalidation (a short cache-hit dip), and a transient
//                    eu-west-1 edge warning (red herrings).
//   C+6m (T-12m)     wave 2/2 to all regions: origin-3, -4 crash-loop too, the
//                    min-healthy guard pauses the rollout with origin-5, -6 still on
//                    v2.3.0 (overloaded). ALB 2/6 healthy; 5xx everywhere, eu-west-1
//                    worst; origin p99 about 4x; cache hit about 78%.
//   live             held in `fault` until a transition: `fixing` restarts the four
//                    crash-looping hosts one by one with the corrected pool size over
//                    about 3 minutes (2 -> 6 healthy), then `healthy`.
//
// No wall clock and no Math.random here: noise comes from a seeded hash of
// (seed, series, timestamp), so a window generated in one shot equals the same
// window generated tick by tick, and re-running a seed reproduces it exactly.

import type { MetricDimension } from '../model';
import { createRng } from '../rng';
import {
  CANARY_HOSTS,
  ENV_S3_URI,
  MAIN_HOSTS,
  MARKETING,
  MIN,
  ORIGIN_HOSTS,
  REGIONS,
  REGION_PROFILE,
  RELEASE,
  SEC,
  WEB_EDGE_DEMO,
  hostDimensions,
  logTarget,
  regionDimensions,
  type DemoLogStream,
  type EdgeRegion,
} from './refs';

// ── Timeline ─────────────────────────────────────────────────────────────────

export type DemoState = 'fault' | 'fixing' | 'healthy';
export const DEMO_STATES: readonly DemoState[] = ['fault', 'fixing', 'healthy'];

export type TransitionSource = 'control-file' | 'signal' | 's3' | 'startup';

/** A live-mode state change, appended at the moment it is applied (never in the past). */
export interface DemoTransition {
  at: number;
  to: DemoState;
  /** DB_POOL_MAX the fix brought (read from S3); defaults to 20. */
  poolMax?: number;
  source: TransitionSource;
}

/** Immutable: add a transition with `withTransition`, which returns a new timeline. */
export interface DemoTimeline {
  readonly seed: number;
  /** C: web-edge v2.3.1 canary wave 1/2 starts (18 minutes before the seed anchor). */
  readonly canaryAt: number;
  readonly transitions: readonly DemoTransition[];
  /**
   * Where this run's production.env lives, when it is not the shared demo bucket
   * (S3 bucket names are global on LocalStack, so concurrent runs need their own).
   */
  readonly envUri?: string;
}

export const TIMING = {
  historyMs: 60 * MIN,
  canaryBeforeAnchorMs: 18 * MIN,
  wave2AfterCanaryMs: 6 * MIN,
  /** ALB health checks every 15 s, threshold 2: a target flips 30 s after its host does. */
  healthRampMs: 30 * SEC,
  fixDurationMs: 180 * SEC,
  /** Recovery order on a fix (host indexes): the main cell first, the eu-west-1 cell last. */
  fixOrder: [2, 3, 0, 1] as readonly number[],
  fixOffsetsMs: [5 * SEC, 45 * SEC, 90 * SEC, 130 * SEC] as readonly number[],
  rebreakOffsetsMs: [3 * SEC, 5 * SEC, 7 * SEC, 9 * SEC] as readonly number[],
  /** Story beats, as offsets from C. */
  story: {
    marketingStart: 12 * SEC,
    canaryBoot: [20 * SEC, 23 * SEC] as readonly number[],
    invalidationCreated: 35 * SEC,
    wave1RolledOut: 48 * SEC,
    edgeWarn: 100 * SEC,
    invalidationDone: 170 * SEC,
    edgeInfo: 250 * SEC,
    gatePassed: 335 * SEC,
    wave2Start: 360 * SEC,
    wave2Boot: [378 * SEC, 382 * SEC] as readonly number[],
    guardPause: 425 * SEC,
  },
  /** Where inside a minute the per-minute backfill samples the model. */
  subSampleOffsetsMs: [7.5 * SEC, 22.5 * SEC, 37.5 * SEC, 52.5 * SEC] as readonly number[],
  /** One crash-loop cycle: boot, pool error 1.6 s later, exit 2.4 s after boot. */
  crashErrorAfterMs: 1600,
  crashExitAfterMs: 2400,
  crashPoolAttempts: 3,
} as const;

export function floorMinute(t: number): number {
  return Math.floor(t / MIN) * MIN;
}

/** A fresh story whose seed anchor (the "now" of the seed run) is `anchorMs`. */
export function createTimeline(anchorMs: number, seed: number): DemoTimeline {
  return { seed, canaryAt: floorMinute(anchorMs) - TIMING.canaryBeforeAnchorMs, transitions: [] };
}

/** The 60-minute backfill window for a seed anchor: [anchor-60m, anchor), minute-aligned. */
export function historyWindow(anchorMs: number): { from: number; to: number } {
  const to = floorMinute(anchorMs);
  return { from: to - TIMING.historyMs, to };
}

export function withTransition(tl: DemoTimeline, tr: DemoTransition): DemoTimeline {
  const last = tl.transitions[tl.transitions.length - 1];
  if (last && tr.at < last.at) throw new Error('transitions must be appended in time order');
  return { ...tl, transitions: [...tl.transitions, tr] };
}

/** The demo's control state at `t`: `fault` from the canary on, until a transition says otherwise. */
export function stateAt(tl: DemoTimeline, t: number): DemoState {
  let last: DemoTransition | undefined;
  for (const tr of tl.transitions) if (tr.at <= t) last = tr;
  if (!last) return t >= tl.canaryAt ? 'fault' : 'healthy';
  if (last.to === 'fixing') return t < last.at + TIMING.fixDurationMs ? 'fixing' : 'healthy';
  return last.to;
}

// ── Seeded noise ─────────────────────────────────────────────────────────────

/** A stable value in [0, 1) for (seed, parts). Same inputs, same value, every run. */
export function unitHash(seed: number, ...parts: Array<string | number>): number {
  const s = `${seed}|${parts.join('|')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return createRng(h >>> 0).next();
}

function signedNoise(seed: number, ...parts: Array<string | number>): number {
  return unitHash(seed, ...parts) * 2 - 1;
}

const round = (n: number, dp: number): number => Math.round(n * 10 ** dp) / 10 ** dp;

// ── Host plan ────────────────────────────────────────────────────────────────

export type HostChangeCause = 'deploy' | 'fix' | 'forced' | 'rebreak';

/** A change in one origin host's process: health, version and the pool size it booted with. */
export interface HostChange {
  at: number;
  healthy: boolean;
  version: string;
  poolMax: number;
  cause: HostChangeCause;
  /**
   * For a fix: when the rolling restart that produced this change was requested.
   * The host stops crash-looping from then (it waits its turn in the restart queue).
   */
  requestedAt?: number;
}

interface HostNow {
  healthy: boolean;
  version: string;
  poolMax: number;
}

interface Pending {
  at: number;
  healthy: boolean;
  poolMax: number;
  cause: HostChangeCause;
  requestedAt?: number;
}

const planCache = new WeakMap<DemoTimeline, HostChange[][]>();

/** Every host's changes, in time order, for this timeline (story deploys plus live transitions). */
export function hostChanges(tl: DemoTimeline): HostChange[][] {
  const cached = planCache.get(tl);
  if (cached) return cached;
  const plan = buildHostChanges(tl);
  planCache.set(tl, plan);
  return plan;
}

function buildHostChanges(tl: DemoTimeline): HostChange[][] {
  const n = ORIGIN_HOSTS.length;
  const changes: HostChange[][] = ORIGIN_HOSTS.map(() => []);
  const cur: HostNow[] = ORIGIN_HOSTS.map(() => ({ healthy: true, version: RELEASE.fromVersion, poolMax: RELEASE.goodPoolMax }));
  const pending: Array<Pending | undefined> = new Array(n).fill(undefined);
  // DB_POOL_MAX in the production.env that v2.3.1 reads at boot: 0 as shipped.
  let config = 0;

  const apply = (i: number, c: HostChange): void => {
    changes[i].push(c);
    cur[i] = { healthy: c.healthy, version: c.version, poolMax: c.poolMax };
  };
  const commit = (upTo: number): void => {
    const due = pending
      .map((p, i) => ({ p, i }))
      .filter((x): x is { p: Pending; i: number } => x.p !== undefined && x.p.at <= upTo)
      .sort((a, b) => a.p.at - b.p.at || a.i - b.i);
    for (const { p, i } of due) {
      pending[i] = undefined;
      apply(i, { at: p.at, healthy: p.healthy, version: cur[i].version, poolMax: p.poolMax, cause: p.cause, requestedAt: p.requestedAt });
    }
  };
  const goingDown = (i: number): boolean => (pending[i] ? !pending[i]!.healthy || !cur[i].healthy : !cur[i].healthy);

  const events: Array<{ at: number; order: number; run: () => void }> = [];
  const deploy = (i: number, at: number): void => {
    events.push({
      at,
      order: 0,
      run: () => {
        pending[i] = undefined;
        apply(i, { at, healthy: config > 0, version: RELEASE.toVersion, poolMax: config, cause: 'deploy' });
      },
    });
  };
  const S = TIMING.story;
  deploy(0, tl.canaryAt + S.canaryBoot[0]);
  deploy(1, tl.canaryAt + S.canaryBoot[1]);
  deploy(2, tl.canaryAt + S.wave2Boot[0]);
  deploy(3, tl.canaryAt + S.wave2Boot[1]);

  tl.transitions.forEach((tr, k) => {
    events.push({
      at: tr.at,
      order: 1 + k,
      run: () => {
        if (tr.to === 'fixing') {
          const pool = tr.poolMax && tr.poolMax > 0 ? tr.poolMax : RELEASE.goodPoolMax;
          config = pool;
          const order = [...TIMING.fixOrder, ...ORIGIN_HOSTS.map((_, i) => i).filter((i) => !TIMING.fixOrder.includes(i))];
          let slot = 0;
          for (const i of order) {
            if (!goingDown(i)) continue;
            const offset = TIMING.fixOffsetsMs[Math.min(slot, TIMING.fixOffsetsMs.length - 1)];
            pending[i] = { at: tr.at + offset, healthy: true, poolMax: pool, cause: 'fix', requestedAt: tr.at };
            slot += 1;
          }
        } else if (tr.to === 'healthy') {
          const pool = config > 0 ? config : tr.poolMax && tr.poolMax > 0 ? tr.poolMax : RELEASE.goodPoolMax;
          config = pool;
          for (let i = 0; i < n; i += 1) {
            if (!goingDown(i)) continue;
            pending[i] = undefined;
            if (!cur[i].healthy) apply(i, { at: tr.at, healthy: true, version: cur[i].version, poolMax: pool, cause: 'forced', requestedAt: tr.at });
          }
        } else {
          config = 0;
          let slot = 0;
          for (let i = 0; i < n; i += 1) {
            if (pending[i]?.healthy) pending[i] = undefined; // a fix in flight is abandoned
            if (cur[i].version !== RELEASE.toVersion || !cur[i].healthy || pending[i]) continue;
            const offset = TIMING.rebreakOffsetsMs[Math.min(slot, TIMING.rebreakOffsetsMs.length - 1)];
            pending[i] = { at: tr.at + offset, healthy: false, poolMax: 0, cause: 'rebreak' };
            slot += 1;
          }
        }
      },
    });
  });

  events.sort((a, b) => a.at - b.at || a.order - b.order);
  for (const ev of events) {
    commit(ev.at);
    ev.run();
  }
  commit(Number.POSITIVE_INFINITY);
  return changes;
}

function changeAt(changes: HostChange[], t: number): { c?: HostChange; prev?: HostChange } {
  let c: HostChange | undefined;
  let prev: HostChange | undefined;
  for (const ch of changes) {
    if (ch.at > t) break;
    prev = c;
    c = ch;
  }
  return { c, prev };
}

/** A host's serving health in [0, 1]: ramps over 30 s after it crashes or recovers. */
export function hostHealth(tl: DemoTimeline, host: number, t: number): number {
  const { c, prev } = changeAt(hostChanges(tl)[host], t);
  if (!c) return 1;
  if (!c.healthy) return Math.max(0, 1 - (t - c.at) / TIMING.healthRampMs);
  if (prev && !prev.healthy) return Math.min(1, (t - c.at) / TIMING.healthRampMs);
  return 1;
}

/** Whether the ALB counts the target healthy at `t` (it flips when the 30 s ramp completes). */
export function hostInService(tl: DemoTimeline, host: number, t: number): boolean {
  const { c, prev } = changeAt(hostChanges(tl)[host], t);
  if (!c) return true;
  if (!c.healthy) return t < c.at + TIMING.healthRampMs;
  if (prev && !prev.healthy) return t >= c.at + TIMING.healthRampMs;
  return true;
}

export function healthyHostCount(tl: DemoTimeline, t: number): number {
  let n = 0;
  for (let i = 0; i < ORIGIN_HOSTS.length; i += 1) if (hostInService(tl, i, t)) n += 1;
  return n;
}

/** The host's process state at `t` (version and the pool size it booted with). */
export function hostProcess(tl: DemoTimeline, host: number, t: number): HostNow {
  const { c } = changeAt(hostChanges(tl)[host], t);
  if (!c) return { healthy: true, version: RELEASE.fromVersion, poolMax: RELEASE.goodPoolMax };
  return { healthy: c.healthy, version: c.version, poolMax: c.poolMax };
}

// ── Crash loop ───────────────────────────────────────────────────────────────

export interface CrashCycle {
  host: number;
  /** 0-based attempt index within this crash-loop episode. */
  index: number;
  boot: number;
  error: number;
  exit: number;
  /** Backoff before the next attempt: 10 s doubling to an 80 s cap, plus up to 6 s jitter. */
  backoffMs: number;
}

/** Every crash-loop cycle of `host` whose boot is before `before`. */
export function crashCycles(tl: DemoTimeline, host: number, before: number): CrashCycle[] {
  const out: CrashCycle[] = [];
  const ch = hostChanges(tl)[host];
  for (let k = 0; k < ch.length; k += 1) {
    const c = ch[k];
    if (c.healthy) continue;
    // The loop ends when the host restarts healthy, or earlier when a fix queues it
    // for a health-gated rolling restart (it waits, stopped, for its turn).
    const next = ch[k + 1];
    const end = next ? (next.requestedAt ?? next.at) : Number.POSITIVE_INFINITY;
    let boot = c.at;
    let index = 0;
    while (boot < Math.min(end, before)) {
      const error = boot + TIMING.crashErrorAfterMs;
      const exit = boot + TIMING.crashExitAfterMs;
      if (exit >= end) break; // stopped for the restart queue before this attempt failed
      const backoffMs = Math.min(10_000 * 2 ** index, 80_000) + Math.floor(unitHash(tl.seed, 'backoff', host, c.at, index) * 6000);
      out.push({ host, index, boot, error, exit, backoffMs });
      boot = exit + backoffMs;
      index += 1;
    }
  }
  return out;
}

// ── The world at an instant ──────────────────────────────────────────────────

export interface WorldSample {
  t: number;
  load: number;
  hostHealth: number[];
  /** ALB HealthyHostCount at `t` (an integer for an instant, an average for a minute). */
  inService: number;
  failCanary: number;
  failMain: number;
  overload: number;
  invalidationDip: number;
  regional5xx: Record<EdgeRegion, number>;
  global5xx: number;
  cacheHit: number;
  originP99Ms: number;
  requestsPerMin: number;
  albRequestsPerMin: number;
  elb5xxPerMin: number;
  targetResponseTimeS: number;
}

/** Diurnal load (UTC) with a slow seeded wander: 1.0 is the daily mean. */
export function loadFactor(tl: DemoTimeline, t: number): number {
  const hours = (t / 3_600_000) % 24;
  const diurnal = 1 + 0.22 * Math.sin((2 * Math.PI * (hours - 12)) / 24);
  const phase = unitHash(tl.seed, 'wander') * 2 * Math.PI;
  const wander = 0.03 * Math.sin((2 * Math.PI * t) / (23 * MIN) + phase) + 0.02 * Math.sin((2 * Math.PI * t) / (7 * MIN) + 2 * phase);
  return diurnal * (1 + wander);
}

const BASE_REQUESTS_PER_MIN = 38_000;

/** The noise-free world at `t`. */
export function sampleWorld(tl: DemoTimeline, t: number): WorldSample {
  const hostH = ORIGIN_HOSTS.map((_, i) => hostHealth(tl, i, t));
  const mean = (idx: readonly number[]): number => idx.reduce((s, i) => s + hostH[i], 0) / idx.length;
  const failCanary = 1 - mean(CANARY_HOSTS);
  const failMain = 1 - mean(MAIN_HOSTS);
  const mainServing = MAIN_HOSTS.reduce((s, i) => s + hostH[i], 0);
  const overload = MAIN_HOSTS.length / Math.max(0.8, mainServing);
  const load = loadFactor(tl, t);

  const regional5xx = {} as Record<EdgeRegion, number>;
  let global5xx = 0;
  for (const r of REGIONS) {
    const p = REGION_PROFILE[r];
    const fail = p.cell === 'canary' ? failCanary : failMain;
    regional5xx[r] = p.base5xx + p.sensitivity * fail;
    global5xx += p.share * regional5xx[r];
  }

  const invalidationAt = tl.canaryAt + TIMING.story.invalidationCreated;
  const invalidationDip = t >= invalidationAt ? 5 * Math.exp(-(t - invalidationAt) / (60 * SEC)) : 0;
  const cacheHit = 92.2 - 6 * failCanary - 16 * failMain - invalidationDip;
  const excess5xx = Math.max(0, global5xx - 0.2);
  const requestsPerMin = BASE_REQUESTS_PER_MIN * load * (1 + (2 * excess5xx) / 100);

  return {
    t,
    load,
    hostHealth: hostH,
    inService: healthyHostCount(tl, t),
    failCanary,
    failMain,
    overload,
    invalidationDip,
    regional5xx,
    global5xx,
    cacheHit,
    originP99Ms: 38 * Math.sqrt(load) * overload ** 1.5 + 50 * failCanary,
    requestsPerMin,
    albRequestsPerMin: requestsPerMin * (1 - cacheHit / 100),
    elb5xxPerMin: requestsPerMin * (0.0004 + (0.97 * excess5xx) / 100),
    targetResponseTimeS: 0.024 * Math.sqrt(load) * overload ** 1.5,
  };
}

/** Average of several instants (a per-minute CloudWatch aggregate). */
export function averageWorld(samples: WorldSample[]): WorldSample {
  const k = samples.length;
  const avg = (f: (s: WorldSample) => number): number => samples.reduce((s, x) => s + f(x), 0) / k;
  const regional5xx = {} as Record<EdgeRegion, number>;
  for (const r of REGIONS) regional5xx[r] = avg((s) => s.regional5xx[r]);
  return {
    t: samples[0].t,
    load: avg((s) => s.load),
    hostHealth: ORIGIN_HOSTS.map((_, i) => avg((s) => s.hostHealth[i])),
    inService: avg((s) => s.inService),
    failCanary: avg((s) => s.failCanary),
    failMain: avg((s) => s.failMain),
    overload: avg((s) => s.overload),
    invalidationDip: avg((s) => s.invalidationDip),
    regional5xx,
    global5xx: avg((s) => s.global5xx),
    cacheHit: avg((s) => s.cacheHit),
    originP99Ms: avg((s) => s.originP99Ms),
    requestsPerMin: avg((s) => s.requestsPerMin),
    albRequestsPerMin: avg((s) => s.albRequestsPerMin),
    elb5xxPerMin: avg((s) => s.elb5xxPerMin),
    targetResponseTimeS: avg((s) => s.targetResponseTimeS),
  };
}

/** The per-minute aggregate for the minute starting at `minute`. */
export function sampleMinute(tl: DemoTimeline, minute: number): WorldSample {
  return averageWorld(TIMING.subSampleOffsetsMs.map((o) => sampleWorld(tl, minute + o)));
}

// ── Metric points ────────────────────────────────────────────────────────────

export interface MetricPoint {
  namespace: string;
  metricName: string;
  unit: string;
  dimensions: MetricDimension[];
  timestamp: number;
  value: number;
}

const M = WEB_EDGE_DEMO.metrics;
const NS = WEB_EDGE_DEMO.namespaces;
const DIM = WEB_EDGE_DEMO.dimensions;

/**
 * Gauge-style series (rates, latencies, host counts) for one aggregate, stamped at
 * `stamp`. CloudWatch averages every sample in a period, so these can be written
 * per minute (backfill) or every tick (live) and still read back at the same level.
 */
export function gaugePoints(tl: DemoTimeline, s: WorldSample, stamp: number): MetricPoint[] {
  const nz = (key: string): number => signedNoise(tl.seed, key, stamp);
  const cfPoint = (metricName: string, unit: string, value: number, dimensions: MetricDimension[] = DIM.cloudfrontGlobal): MetricPoint => ({
    namespace: NS.cloudfront,
    metricName,
    unit,
    dimensions,
    timestamp: stamp,
    value,
  });
  const out: MetricPoint[] = [];
  let global = 0;
  for (const r of REGIONS) {
    const v = Math.max(0.01, round(s.regional5xx[r] * (1 + 0.05 * nz(`5xx:${r}`)) + 0.03 * nz(`5xx0:${r}`), 2));
    global += REGION_PROFILE[r].share * v;
    out.push(cfPoint(M.fivexx, 'Percent', v, regionDimensions(r)));
  }
  out.push(cfPoint(M.fivexx, 'Percent', Math.max(0.01, round(global + 0.01 * nz('5xx:global'), 2))));
  out.push(cfPoint(M.fourxx, 'Percent', round(1.1 + 0.12 * nz('4xx'), 2)));
  out.push(cfPoint(M.cacheHit, 'Percent', Math.min(99.5, round(s.cacheHit + 0.45 * nz('cache'), 2))));
  out.push(cfPoint(M.originP99, 'Milliseconds', round(s.originP99Ms * (1 + 0.05 * nz('p99')), 1)));
  const albPoint = (metricName: string, unit: string, value: number): MetricPoint => ({
    namespace: NS.alb,
    metricName,
    unit,
    dimensions: DIM.alb,
    timestamp: stamp,
    value,
  });
  out.push(albPoint(M.healthyHosts, 'Count', round(s.inService, 2)));
  out.push(albPoint(M.unhealthyHosts, 'Count', round(ORIGIN_HOSTS.length - s.inService, 2)));
  out.push(albPoint(M.targetResponseTime, 'Seconds', round(s.targetResponseTimeS * (1 + 0.06 * nz('trt')), 4)));
  return out;
}

export interface MinuteCounts {
  dbPoolErrors: number;
  restartsByHost: number[];
}

/** Crash-loop counts inside [minute, minute + 60 s): pool errors and process exits. */
export function crashCountsForMinute(tl: DemoTimeline, minute: number): MinuteCounts {
  const end = minute + MIN;
  let errors = 0;
  const restartsByHost = ORIGIN_HOSTS.map(() => 0);
  for (let h = 0; h < ORIGIN_HOSTS.length; h += 1) {
    for (const c of crashCycles(tl, h, end)) {
      if (c.error >= minute && c.error < end) errors += TIMING.crashPoolAttempts;
      if (c.exit >= minute && c.exit < end) restartsByHost[h] += 1;
    }
  }
  return { dbPoolErrors: errors, restartsByHost };
}

/**
 * Count-style series for one complete minute (requests, 5xx counts, crash-loop
 * counts, invalidations, deployments). Written once per minute, stamped at the
 * minute start, so both Sum and Average read back consistently.
 */
export function countPoints(tl: DemoTimeline, minute: number, agg: WorldSample = sampleMinute(tl, minute)): MetricPoint[] {
  const nz = (key: string): number => signedNoise(tl.seed, key, minute);
  const inMinute = (t: number): boolean => t >= minute && t < minute + MIN;
  const point = (namespace: string, metricName: string, value: number, dimensions: MetricDimension[]): MetricPoint => ({
    namespace,
    metricName,
    unit: 'Count',
    dimensions,
    timestamp: minute,
    value,
  });
  const S = TIMING.story;
  const crash = crashCountsForMinute(tl, minute);
  const out: MetricPoint[] = [
    point(NS.cloudfront, M.requests, Math.round(agg.requestsPerMin * (1 + 0.02 * nz('req'))), DIM.cloudfrontGlobal),
    point(NS.cloudfront, M.invalidationPaths, inMinute(tl.canaryAt + S.invalidationCreated) ? MARKETING.invalidatedPaths.length : 0, DIM.cloudfrontGlobal),
    point(NS.alb, M.albRequests, Math.round(agg.albRequestsPerMin * (1 + 0.02 * nz('albreq'))), DIM.alb),
    point(NS.alb, M.elb5xx, Math.round(agg.elb5xxPerMin * (1 + 0.05 * nz('elb5xx'))), DIM.alb),
    point(NS.checkout, M.dbPoolErrors, crash.dbPoolErrors, DIM.checkout),
    ...crash.restartsByHost.map((n, h) => point(NS.checkout, M.processRestarts, n, hostDimensions(h))),
  ];
  const deployDims = (service: string): MetricDimension[] => [{ Name: 'Service', Value: service }];
  if (inMinute(tl.canaryAt)) out.push(point(NS.deployments, M.deployments, 1, deployDims(RELEASE.service)));
  if (inMinute(tl.canaryAt + S.wave2Start)) out.push(point(NS.deployments, M.deployments, 1, deployDims(RELEASE.service)));
  if (inMinute(tl.canaryAt + S.marketingStart)) out.push(point(NS.deployments, M.deployments, 1, deployDims(MARKETING.service)));
  return out;
}

/** Every series for one backfill minute: the gauges (averaged over the minute) plus the counts. */
export function minutePoints(tl: DemoTimeline, minute: number): MetricPoint[] {
  const agg = sampleMinute(tl, minute);
  return [...gaugePoints(tl, agg, minute), ...countPoints(tl, minute, agg)];
}

/** Per-minute points for every minute in [from, to) (both minute-aligned). */
export function historyPoints(tl: DemoTimeline, from: number, to: number): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (let m = floorMinute(from); m < to; m += MIN) out.push(...minutePoints(tl, m));
  return out;
}

/** The live tick's gauges at `t`. */
export function tickPoints(tl: DemoTimeline, t: number): MetricPoint[] {
  return gaugePoints(tl, sampleWorld(tl, t), t);
}

// ── Log events ───────────────────────────────────────────────────────────────

export interface LogEvent {
  group: string;
  stream: string;
  timestamp: number;
  message: string;
}

function ev(which: DemoLogStream, timestamp: number, message: string): LogEvent {
  return { ...logTarget(which), timestamp, message };
}

const hostList = (idx: readonly number[]): string => idx.map((i) => ORIGIN_HOSTS[i].name).join(' ');

/** What the canary gate saw: the noise-free Global 5xx averaged over the bake window. */
export function canaryGateGlobal5xx(tl: DemoTimeline): number {
  const from = tl.canaryAt + 60 * SEC;
  const to = tl.canaryAt + 330 * SEC;
  let sum = 0;
  let k = 0;
  for (let t = from; t <= to; t += 10 * SEC) {
    sum += sampleWorld(tl, t).global5xx;
    k += 1;
  }
  return round(sum / k, 1);
}

const storyCache = new WeakMap<DemoTimeline, LogEvent[]>();

/**
 * The discrete, narrated lines: deploys, the marketing deploy and its invalidation,
 * the eu-west-1 edge warning, ALB target flips, fix restarts and config changes.
 */
export function storyLines(tl: DemoTimeline): LogEvent[] {
  const cached = storyCache.get(tl);
  if (cached) return cached;
  const C = tl.canaryAt;
  const S = TIMING.story;
  const v = RELEASE.toVersion;
  const out: LogEvent[] = [
    ev('webEdgeDeploys', C, `deploy web-edge ${v} started (${RELEASE.change}, by deploy-bot): wave 1/2 canary to eu-west-1, hosts ${hostList(CANARY_HOSTS)}, config ${tl.envUri ?? ENV_S3_URI}`),
    ev('webEdgeDeploys', C + S.wave1RolledOut, `wave 1/2 rolled out: ${hostList(CANARY_HOSTS)} now on ${v}, eu-west-1 edge traffic routed to them; canary bake 5m`),
    ev('webEdgeDeploys', C + S.gatePassed, `canary gate PASSED: Global 5xxErrorRate ${canaryGateGlobal5xx(tl).toFixed(1)}% over the bake window (threshold 5%); promoting ${v} to all regions`),
    ev('webEdgeDeploys', C + S.wave2Start, `deploy web-edge ${v} wave 2/2 started: all regions, hosts ${hostList(MAIN_HOSTS)}`),
    ev(
      'marketingDeploys',
      C + S.marketingStart,
      `deploy ${MARKETING.service} ${MARKETING.version} started (${MARKETING.change}, by ci-marketing): static assets only (${Object.keys(MARKETING.objects).join(', ')}) to s3://${MARKETING.bucket}`,
    ),
    ev(
      'marketingDeploys',
      C + S.invalidationCreated,
      `CloudFront invalidation ${MARKETING.invalidationId} created on distribution ${WEB_EDGE_DEMO.distributionId}: ${MARKETING.invalidatedPaths.join(' ')}`,
    ),
    ev('marketingDeploys', C + S.invalidationDone, `invalidation ${MARKETING.invalidationId} completed; deploy ${MARKETING.service} ${MARKETING.version} finished`),
    ev(
      'edge',
      C + S.edgeWarn,
      `WARN edge=eu-west-1 pop=${REGION_PROFILE['eu-west-1'].pop} origin connection errors elevated (upstreams ${CANARY_HOSTS.map((i) => `${ORIGIN_HOSTS[i].ip}:8080`).join(' ')}), 5xx rising; possible eu-west-1 regional network degradation region=eu-west-1`,
    ),
    ev(
      'edge',
      C + S.edgeInfo,
      `INFO edge=eu-west-1 pop=${REGION_PROFILE['eu-west-1'].pop} edge network probes nominal; cached and static traffic unaffected; errors limited to origin fetches from web-edge-origin region=eu-west-1`,
    ),
  ];

  // The min-healthy guard pauses wave 2 once the ALB is down to its floor.
  const plan = hostChanges(tl);
  const wave2Hosts = MAIN_HOSTS.filter((i) => plan[i].some((c) => c.cause === 'deploy'));
  const oldHosts = MAIN_HOSTS.filter((i) => !wave2Hosts.includes(i));
  const pauseAt = C + S.guardPause;
  out.push(
    ev(
      'webEdgeDeploys',
      pauseAt,
      `wave 2/2 paused by min-healthy guard: healthy targets ${healthyHostCount(tl, pauseAt)}/6 (floor 2); ${hostList(wave2Hosts)} on ${v}, ${hostList(oldHosts)} still on ${RELEASE.fromVersion}; auto-rollback disabled for web-edge`,
    ),
  );

  // ALB target flips, 30 s after each host change that flips its health.
  plan.forEach((changes, i) => {
    const h = ORIGIN_HOSTS[i];
    let prevHealthy = true;
    for (const c of changes) {
      if (c.healthy !== prevHealthy) {
        const at = c.at + TIMING.healthRampMs;
        const count = healthyHostCount(tl, at);
        out.push(
          ev(
            'alb',
            at,
            c.healthy
              ? `target ${h.name} (${h.ip}:8080) unhealthy -> healthy; healthy targets ${count}/6`
              : `target ${h.name} (${h.ip}:8080) healthy -> unhealthy reason=Target.FailedHealthChecks health_check="GET /healthz" detail="connection refused"; healthy targets ${count}/6`,
          ),
        );
      }
      prevHealthy = c.healthy;
      if (c.cause === 'fix' || c.cause === 'forced') {
        out.push(ev('checkout', c.at, `INFO checkout restarted with DB_POOL_MAX=${c.poolMax} host=${h.name} (${c.version}, config ${tl.envUri ?? ENV_S3_URI})`));
        out.push(ev('checkout', c.at + 1200, `INFO db pool ready: size=${c.poolMax} in_use=0 host=${h.name}`));
      }
    }
  });

  // Live transitions that leave a trace of their own.
  tl.transitions.forEach((tr, k) => {
    const next = tl.transitions[k + 1];
    if (tr.to === 'fixing') {
      const pool = tr.poolMax && tr.poolMax > 0 ? tr.poolMax : RELEASE.goodPoolMax;
      const queue = ORIGIN_HOSTS.map((_, i) => i)
        .map((i) => ({ i, c: plan[i].find((c) => c.cause === 'fix' && c.requestedAt === tr.at) }))
        .filter((x): x is { i: number; c: HostChange } => x.c !== undefined)
        .sort((a, b) => a.c.at - b.c.at)
        .map((x) => x.i);
      const restart = queue.length > 0 ? `rolling restart of crash-looping ${v} hosts, one at a time, health-gated: ${hostList(queue)}` : 'no crash-looping hosts to restart';
      out.push(
        ev(
          'webEdgeDeploys',
          tr.at,
          tr.source === 's3' ? `config change detected: ${tl.envUri ?? ENV_S3_URI} now sets DB_POOL_MAX=${pool}; ${restart}` : `${restart} (requested by on-call)`,
        ),
      );
      const doneAt = tr.at + TIMING.fixDurationMs;
      if (!next || next.at > doneAt) {
        const updated = ORIGIN_HOSTS.filter((_, i) => hostProcess(tl, i, doneAt).version === v).length;
        out.push(
          ev(
            'webEdgeDeploys',
            doneAt,
            `recovery complete: healthy targets ${healthyHostCount(tl, doneAt)}/6 (DB_POOL_MAX=${pool}); rollout of web-edge ${v} still paused with ${updated}/6 hosts updated`,
          ),
        );
      }
    } else if (tr.to === 'fault') {
      const restarted = ORIGIN_HOSTS.map((_, i) => i).filter((i) =>
        plan[i].some((c) => c.cause === 'rebreak' && c.at >= tr.at && c.at <= tr.at + 10 * SEC),
      );
      if (restarted.length > 0) {
        out.push(ev('webEdgeDeploys', tr.at, `config change detected: ${tl.envUri ?? ENV_S3_URI} now sets DB_POOL_MAX=0; restarting ${v} hosts ${hostList(restarted)}`));
      }
    }
  });

  out.sort(byTime);
  storyCache.set(tl, out);
  return out;
}

function byTime(a: LogEvent, b: LogEvent): number {
  return a.timestamp - b.timestamp || a.group.localeCompare(b.group) || a.message.localeCompare(b.message);
}

/** checkout crash-loop lines for cycles that boot before `to`. */
function crashLines(tl: DemoTimeline, to: number): LogEvent[] {
  const out: LogEvent[] = [];
  for (let h = 0; h < ORIGIN_HOSTS.length; h += 1) {
    const host = ORIGIN_HOSTS[h].name;
    for (const c of crashCycles(tl, h, to)) {
      const proc = hostProcess(tl, h, c.boot);
      const pid = 4000 + Math.floor(unitHash(tl.seed, 'pid', h, c.boot) * 5000);
      out.push(ev('checkout', c.boot, `INFO checkout ${proc.version} starting host=${host} pid=${pid} config=${tl.envUri ?? ENV_S3_URI}`));
      out.push(
        ev(
          'checkout',
          c.error,
          `ERROR db pool: cannot acquire connection, pool size 0 (DB_POOL_MAX=0) attempts=${TIMING.crashPoolAttempts} timeout_ms=500 host=${host}`,
        ),
      );
      out.push(
        ev(
          'checkout',
          c.exit,
          `FATAL checkout startup aborted: connection pool has no capacity (pool size 0); process exited code=1 restarts=${c.index + 1} next_restart_in=${Math.round(c.backoffMs / 1000)}s host=${host}`,
        ),
      );
    }
  }
  return out;
}

/** A serving host's own p99: the main cell slows down when it carries the whole load. */
function hostP99(s: WorldSample, host: number): number {
  return Math.round(38 * Math.sqrt(s.load) * (ORIGIN_HOSTS[host].cell === 'main' ? s.overload ** 1.5 : 1));
}

/** Per-host origin requests per minute, from the cell it serves and how many are in service. */
function perHostRpm(tl: DemoTimeline, s: WorldSample, host: number, t: number): number {
  const cell = ORIGIN_HOSTS[host].cell === 'canary' ? CANARY_HOSTS : MAIN_HOSTS;
  const share = ORIGIN_HOSTS[host].cell === 'canary' ? REGION_PROFILE['eu-west-1'].share : 1 - REGION_PROFILE['eu-west-1'].share;
  const serving = Math.max(1, cell.filter((i) => hostInService(tl, i, t)).length);
  return Math.round((s.albRequestsPerMin * share) / serving);
}

/** Periodic checkout status lines (every 5 min) and overload warnings (every minute while overloaded). */
function periodicLines(tl: DemoTimeline, minute: number): LogEvent[] {
  const out: LogEvent[] = [];
  const statusAt = minute + 20 * SEC;
  const s = sampleWorld(tl, statusAt);
  if ((minute / MIN) % 5 === 0) {
    const h = Math.floor(minute / (5 * MIN)) % ORIGIN_HOSTS.length;
    const proc = hostProcess(tl, h, statusAt);
    if (hostInService(tl, h, statusAt) && s.overload < 1.3 && proc.poolMax > 0) {
      const inUse = Math.max(1, Math.round(proc.poolMax * (0.28 + 0.1 * unitHash(tl.seed, 'inuse', minute))));
      out.push(
        ev(
          'checkout',
          statusAt,
          `INFO checkout ${proc.version} host=${ORIGIN_HOSTS[h].name} status ok rpm=${perHostRpm(tl, s, h, statusAt)} p99=${hostP99(s, h)}ms db_pool in_use=${inUse}/${proc.poolMax}`,
        ),
      );
    }
  }
  MAIN_HOSTS.forEach((h, k) => {
    const at = minute + 40 * SEC + k * 2 * SEC;
    const w = sampleWorld(tl, at);
    const proc = hostProcess(tl, h, at);
    if (w.overload < 1.3 || !hostInService(tl, h, at) || proc.poolMax <= 0) return;
    const rpm = perHostRpm(tl, w, h, at);
    out.push(
      ev(
        'checkout',
        at,
        `WARN checkout ${proc.version} host=${ORIGIN_HOSTS[h].name} high load: rpm=${rpm} (baseline ~${Math.round(rpm / w.overload)}) p99=${hostP99(w, h)}ms db_pool in_use=${Math.max(1, Math.round(proc.poolMax * 0.95))}/${proc.poolMax}`,
      ),
    );
  });
  return out;
}

const EDGE_SLOTS = 12;

/** Sampled CloudFront origin-error lines for one minute: count follows each region's 5xx rate. */
function edgeLines(tl: DemoTimeline, minute: number): LogEvent[] {
  const out: LogEvent[] = [];
  for (let slot = 0; slot < EDGE_SLOTS; slot += 1) {
    const t = minute + 2.5 * SEC + slot * 5 * SEC;
    const w = sampleWorld(tl, t);
    for (const r of REGIONS) {
      if (unitHash(tl.seed, 'edge', t, r) >= w.regional5xx[r] / 30) continue;
      const profile = REGION_PROFILE[r];
      const cell = profile.cell === 'canary' ? CANARY_HOSTS : MAIN_HOSTS;
      const failing = cell.filter((i) => w.hostHealth[i] < 0.5);
      const serving = cell.filter((i) => w.hostHealth[i] >= 0.5);
      const pick = unitHash(tl.seed, 'edge-kind', t, r);
      const pick2 = unitHash(tl.seed, 'edge-host', t, r);
      const ms = (base: number): string => (base + unitHash(tl.seed, 'edge-ms', t, r) * 0.009).toFixed(3);
      const where = `edge=${r} pop=${profile.pop}`;
      let msg: string;
      if (failing.length > 0 && (serving.length === 0 || pick < 0.65 || w.overload < 1.3)) {
        const host = ORIGIN_HOSTS[failing[Math.floor(pick2 * failing.length)]];
        const path = pick2 < 0.7 ? 'method=POST path=/api/checkout' : 'method=GET path=/api/cart';
        msg = `CloudFront origin 502 Bad Gateway ${path} ${where} upstream=${host.ip}:8080 time_taken=${ms(0.002)}s detail=OriginConnectError region=${r}`;
      } else if (serving.length > 0 && w.overload >= 1.3) {
        const host = ORIGIN_HOSTS[serving[Math.floor(pick2 * serving.length)]];
        msg = `CloudFront origin 504 Gateway Timeout method=POST path=/api/checkout ${where} upstream=${host.ip}:8080 time_taken=${ms(10)}s detail=OriginReadTimeout region=${r}`;
      } else {
        const host = ORIGIN_HOSTS[cell[Math.floor(pick2 * cell.length)]];
        msg =
          pick < 0.5
            ? `CloudFront origin 504 Gateway Timeout method=GET path=/api/search ${where} upstream=${host.ip}:8080 time_taken=${ms(10)}s detail=OriginReadTimeout region=${r}`
            : `CloudFront origin 503 Service Unavailable method=GET path=/api/recommendations ${where} upstream=${host.ip}:8080 time_taken=${ms(0.04)}s detail=OriginError region=${r}`;
      }
      out.push(ev('edge', t, msg));
    }
  }
  return out;
}

/** Every log line with a timestamp in [from, to), sorted. Windows compose: [a,b) + [b,c) = [a,c). */
export function logEvents(tl: DemoTimeline, from: number, to: number): LogEvent[] {
  if (to <= from) return [];
  const inWindow = (e: LogEvent): boolean => e.timestamp >= from && e.timestamp < to;
  const out: LogEvent[] = [...storyLines(tl).filter(inWindow), ...crashLines(tl, to).filter(inWindow)];
  for (let m = floorMinute(from); m < to; m += MIN) {
    out.push(...periodicLines(tl, m).filter(inWindow), ...edgeLines(tl, m).filter(inWindow));
  }
  return out.sort(byTime);
}

// ── Seeded history ───────────────────────────────────────────────────────────

export interface StoryHistory {
  timeline: DemoTimeline;
  anchorMs: number;
  from: number;
  to: number;
  points: MetricPoint[];
  logs: LogEvent[];
}

/** The 60-minute seeded history for a seed run at `anchorMs`: per-minute points plus every log line. */
export function buildHistory(anchorMs: number, seed: number): StoryHistory {
  const timeline = createTimeline(anchorMs, seed);
  const { from, to } = historyWindow(anchorMs);
  return { timeline, anchorMs: to, from, to, points: historyPoints(timeline, from, to), logs: logEvents(timeline, from, to) };
}
