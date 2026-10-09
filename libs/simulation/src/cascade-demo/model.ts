// cascade-demo model: a deterministic simulation of one cascading failure.
//
// Unlike web-edge-demo, this story has memory: once checkout is saturated it stays
// saturated without the thing that saturated it (a self-sustaining overload). So
// the world is not a closed-form function of t. It is integrated in fixed steps
// from the start of the seeded history, driven by an ordered list of events:
//
//   fault   the cloud network event in one zone begins (or ends)
//   routes  which NAT gateway each private route table's default route uses
//   config  the application config the checkout hosts roll onto, one host at a time
//   deploy  an unrelated inventory deploy (a false lead; no effect on the model)
//   drift   a pipeline run that put the routes back (a log line; the routes event does the work)
//
// Same seed and same events give the same trajectory, sample for sample, so a
// window written in one shot equals the same window written tick by tick, and a
// restarted live process can rebuild everything it already wrote.
//
// No wall clock and no Math.random here.

import type { MetricDimension } from '../model';
import { createRng } from '../rng';
import {
  BAD_CONFIG,
  CASCADE,
  DB,
  HOSTS,
  HOST_COUNT,
  MIN,
  QUEUE,
  REGIONS,
  REGION_PROFILE,
  SEC,
  ZONE_COUNT,
  guardOf,
  hostDimensions,
  natDimensions,
  queueDimensions,
  regionDimensions,
  sameConfig,
  serviceDimensions,
  type AppConfig,
} from './refs';

// ── Timeline ─────────────────────────────────────────────────────────────────

/** The network the routes live in: real EC2 resources, or one JSON object in S3. */
export interface Infra {
  mode: 'ec2' | 's3';
  vpcId?: string;
  /** Per zone. In s3 mode these are the Name tags. */
  natIds: string[];
  rtbIds: string[];
  /** Per zone: the AZ ID AWS Health would name (use1-az6 ...). */
  zoneIds: string[];
  /** ec2 mode: the elastic IP allocations made for the NAT gateways, released on destroy. */
  allocationIds?: string[];
  /**
   * The config bucket this run owns. Absent means the shared demo bucket. S3 bucket
   * names are global on LocalStack even across accounts, so two runs on one sandbox
   * need two buckets.
   */
  bucket?: string;
}

export type EventSource = 'seed' | 'command' | 'timer' | 'ec2' | 's3' | 'drift' | 'reset';

export type CascadeEvent =
  | { at: number; kind: 'fault'; on: boolean; source: EventSource }
  /** Per zone: the index of the NAT gateway its private table routes through, or -1 for none. */
  | { at: number; kind: 'routes'; routes: number[]; source: EventSource }
  | { at: number; kind: 'config'; config: AppConfig; source: EventSource }
  | { at: number; kind: 'deploy'; source: EventSource }
  | { at: number; kind: 'drift'; run: number; source: EventSource };

/** Immutable: add an event with `withEvent`, which returns a new timeline. */
export interface CascadeTimeline {
  readonly seed: number;
  /** Start of the seeded history, minute-aligned. The simulation integrates from here. */
  readonly startAt: number;
  /** The seed anchor: history covers [startAt, anchorMs). */
  readonly anchorMs: number;
  /** Index into ZONES: the zone whose NAT gateway the network event hits. */
  readonly zone: number;
  readonly infra: Infra;
  readonly events: readonly CascadeEvent[];
}

export const HISTORY_MS = 60 * MIN;
/** Integration step. Every sample sits on a multiple of this from `startAt`. */
export const STEP = 5 * SEC;

export const TIMING = {
  /** The network event reaches full strength this long after it starts. */
  faultRampMs: 40 * SEC,
  /** A config change reaches the first host after `first`, then one host every `gap`. */
  restartFirstMs: 15 * SEC,
  restartGapMs: 30 * SEC,
  restartDownMs: 12 * SEC,
  /** ALB health checks are evaluated in windows this long. */
  flapWindowMs: 30 * SEC,
  /** AWS Health posts this long after the event starts, then updates. */
  healthOpenMs: 9 * MIN,
  healthUpdateMs: 24 * MIN,
  healthResolvedMs: 2 * MIN,
  /** The inventory deploy story, as offsets from its event. */
  deploy: { start: 20 * SEC, wave: [45 * SEC, 70 * SEC, 95 * SEC] as readonly number[], done: 110 * SEC },
} as const;

export function floorMinute(t: number): number {
  return Math.floor(t / MIN) * MIN;
}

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

export function signedNoise(seed: number, ...parts: Array<string | number>): number {
  return unitHash(seed, ...parts) * 2 - 1;
}

/** The zone a seed picks when none is forced. */
export function zoneForSeed(seed: number): number {
  return Math.floor(unitHash(seed, 'impaired-zone') * ZONE_COUNT) % ZONE_COUNT;
}

/** Every private table through the impaired zone's NAT gateway: the consolidation. */
export function consolidatedRoutes(zone: number): number[] {
  return Array.from({ length: ZONE_COUNT }, () => zone);
}

/** A fresh, healthy story whose seed anchor (the "now" of the seed run) is `anchorMs`. */
export function createTimeline(anchorMs: number, seed: number, infra: Infra, zone: number = zoneForSeed(seed)): CascadeTimeline {
  const anchor = floorMinute(anchorMs);
  return { seed, startAt: anchor - HISTORY_MS, anchorMs: anchor, zone, infra, events: [] };
}

const simCache = new WeakMap<CascadeTimeline, SimCache>();

/** Insert an event in time order (after any event at the same instant). */
export function withEvent(tl: CascadeTimeline, ev: CascadeEvent): CascadeTimeline {
  const events = [...tl.events];
  let i = events.length;
  while (i > 0 && events[i - 1].at > ev.at) i -= 1;
  events.splice(i, 0, ev);
  const next: CascadeTimeline = { ...tl, events };
  // Everything already simulated stays valid when the event is in its future.
  // The cache moves to the new timeline (it is mutable, so the old one gives it up).
  const cache = simCache.get(tl);
  if (cache && ev.at > cache.lastT) {
    simCache.delete(tl);
    simCache.set(next, cache);
  }
  return next;
}

// ── Simulation state ─────────────────────────────────────────────────────────

interface HostState {
  s: number;
  cfg: AppConfig;
  nextCfg: AppConfig | null;
  restartAt: number | null;
  downUntil: number;
}

interface SimState {
  faultOn: boolean;
  ramp: number;
  routes: number[];
  e: number[];
  hosts: HostState[];
  backlog: number;
  dlq: number;
  ageS: number;
  starveS: number;
  healthy: boolean[];
  /** Client and internal retries, 0..1: rises while requests fail, falls only once they stop failing. */
  storm: number;
}

/** One host process (re)start the simulation performed. */
export interface HostRestart {
  host: number;
  at: number;
  config: AppConfig;
}

/** One ALB target health transition. */
export interface TargetFlip {
  host: number;
  at: number;
  healthy: boolean;
  reason: 'healthcheck' | 'restart';
}

/**
 * The world at one instant. Every field is a number or a number array, so a
 * minute aggregate is the field-wise mean of its samples.
 */
export interface Sample {
  t: number;
  load: number;
  /** Strength of the network event, 0..1. */
  ramp: number;
  /** Per zone: NAT index its table routes through, -1 for none. Not averaged. */
  routes: number[];
  /** Per zone: share of outbound connections failing, 0..1. */
  egressFail: number[];
  /** Mean payments failure share, 0..1. */
  payFail: number;
  /** Per host. */
  hostS: number[];
  hostSat: number[];
  hostGuard: number[];
  hostDown: number[];
  hostHealthy: number[];
  hostFail: number[];
  poolInUse: number[];
  poolMax: number[];
  poolWaitMs: number[];
  /** Mean saturation across hosts, 0..1. */
  pressure: number;
  failMean: number;
  healthyHosts: number;
  dbDemand: number;
  dbConnections: number;
  starve: number;
  idleInTransaction: number;
  rdsCpu: number;
  inventoryErrPct: number;
  inventoryP99Ms: number;
  global5xx: number;
  /** Aligned with REGIONS. */
  regional5xx: number[];
  cacheHit: number;
  originP99Ms: number;
  requestsPerMin: number;
  albRequestsPerMin: number;
  elb5xxPerMin: number;
  target5xxPerMin: number;
  targetResponseTimeS: number;
  retryMult: number;
  threadsBusyPct: number;
  paymentsCallP99Ms: number;
  poolErrorsPerMin: number;
  /** Per zone. */
  acquirerErrPct: number[];
  acquirerP99Ms: number[];
  authSuccessPct: number;
  ordersPerMin: number;
  processedPerMin: number;
  workerFailPerMin: number;
  dlqPerMin: number;
  backlog: number;
  dlq: number;
  ageS: number;
  /** Per NAT gateway. */
  natAttempts: number[];
  natEstablished: number[];
  natDrops: number[];
  natPortErr: number[];
  natActive: number[];
  natBytes: number[];
}

interface SimCache {
  state: SimState;
  samples: Sample[];
  restarts: HostRestart[];
  flips: TargetFlip[];
  applied: number;
  /** Time of the last sample, or startAt - STEP when there is none. */
  lastT: number;
}

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/** Diurnal load (UTC) with a slow seeded wander: 1.0 is the daily mean. */
export function loadFactor(seed: number, t: number): number {
  const hours = (t / 3_600_000) % 24;
  const diurnal = 1 + 0.2 * Math.sin((2 * Math.PI * (hours - 12)) / 24);
  const phase = unitHash(seed, 'wander') * 2 * Math.PI;
  const wander = 0.03 * Math.sin((2 * Math.PI * t) / (23 * MIN) + phase) + 0.02 * Math.sin((2 * Math.PI * t) / (7 * MIN) + 2 * phase);
  return diurnal * (1 + wander);
}

const BASE_REQUESTS_PER_MIN = 38_000;
const BASE_ORDERS_PER_MIN = 62;
const WORKER_CAPACITY_PER_MIN = 110;
const OTHER_DB_SESSIONS = 62; // inventory 30, orders worker 18, everything else 14
const NAT_ATTEMPTS_PER_MIN = 5_400;
/** Share of new connections the impaired NAT gateway drops at full strength. */
export const NAT_LOSS = 0.88;

function freshState(tl: CascadeTimeline): SimState {
  return {
    faultOn: false,
    ramp: 0,
    routes: consolidatedRoutes(tl.zone),
    e: Array.from({ length: ZONE_COUNT }, () => 0),
    hosts: HOSTS.map(() => ({ s: 0.04, cfg: BAD_CONFIG, nextCfg: null, restartAt: null, downUntil: 0 })),
    backlog: 0,
    dlq: 0,
    ageS: 1.5,
    starveS: 0,
    healthy: HOSTS.map(() => true),
    storm: 0,
  };
}

function applyEvent(st: SimState, ev: CascadeEvent): void {
  if (ev.kind === 'fault') st.faultOn = ev.on;
  else if (ev.kind === 'routes') st.routes = Array.from({ length: ZONE_COUNT }, (_, z) => (Number.isInteger(ev.routes[z]) ? ev.routes[z] : -1));
  else if (ev.kind === 'config') {
    st.hosts.forEach((h, i) => {
      const target = h.nextCfg ?? h.cfg;
      if (h.restartAt === null && sameConfig(target, ev.config)) return;
      h.nextCfg = ev.config;
      h.restartAt = ev.at + TIMING.restartFirstMs + i * TIMING.restartGapMs;
    });
  }
}

function step(tl: CascadeTimeline, cache: SimCache, t: number): Sample {
  const st = cache.state;
  while (cache.applied < tl.events.length && tl.events[cache.applied].at <= t) {
    applyEvent(st, tl.events[cache.applied]);
    cache.applied += 1;
  }
  const dtS = STEP / SEC;
  const dtMin = STEP / MIN;
  const load = loadFactor(tl.seed, t);

  // 1. The network event and what each zone's outbound traffic sees.
  const rampStep = STEP / TIMING.faultRampMs;
  st.ramp = st.faultOn ? Math.min(1, st.ramp + rampStep) : Math.max(0, st.ramp - rampStep);
  for (let z = 0; z < ZONE_COUNT; z += 1) {
    const via = st.routes[z];
    const target = via < 0 ? 1 : via === tl.zone ? NAT_LOSS * st.ramp : 0;
    st.e[z] += (target - st.e[z]) * (1 - Math.exp(-dtS / 20));
  }
  const egressFail = st.e.map((x) => Math.min(1, x + 0.004));
  const payFail = mean(egressFail);

  // 2. Checkout saturation, host by host. The retry storm is what makes the
  //    overload sustain itself once it is established: a host without the guard
  //    stays saturated for as long as requests keep failing, whatever started it,
  //    so restarting hosts one at a time does not clear it.
  st.hosts.forEach((h, i) => {
    if (h.restartAt !== null && t >= h.restartAt && h.nextCfg) {
      h.cfg = h.nextCfg;
      h.nextCfg = null;
      h.restartAt = null;
      h.downUntil = t + TIMING.restartDownMs;
      h.s = 0.12;
      cache.restarts.push({ host: i, at: t, config: h.cfg });
    }
    const target = guardOf(h.cfg) ? 0.04 + 0.1 * payFail : payFail > 0.2 || st.storm > 0.5 ? 0.92 : 0.04 + 0.6 * payFail;
    const tau = target > h.s ? 100 : 40;
    h.s += (target - h.s) * (1 - Math.exp(-dtS / tau));
  });

  const hostS = st.hosts.map((h) => h.s);
  const hostSat = hostS.map((s) => clamp01((s - 0.08) / 0.84));
  const hostGuard: number[] = st.hosts.map((h) => (guardOf(h.cfg) ? 1 : 0));
  const hostDown: number[] = st.hosts.map((h) => (t < h.downUntil ? 1 : 0));
  const pressure = mean(hostSat);

  // 3. Database: every checkout request holds a connection while it waits.
  const poolMax = st.hosts.map((h) => h.cfg.poolMax);
  const poolInUse = st.hosts.map((h, i) => (hostDown[i] ? 0 : h.cfg.poolMax * clamp01(0.18 + 0.86 * h.s)));
  const poolWaitMs = hostS.map((s, i) => (hostDown[i] ? 0 : 3 + 4997 * clamp01((s - 0.3) / 0.6) ** 1.5));
  const dbDemand = poolInUse.reduce((a, b) => a + b, 0) + OTHER_DB_SESSIONS;
  const starve = clamp01((dbDemand - 340) / 50);
  const dbConnections = Math.min(DB.maxConnections - DB.reserved, dbDemand);
  const idleInTransaction = poolInUse.reduce((a, inUse, i) => a + inUse * 0.93 * hostSat[i], 0);

  // 4. ALB health: /healthz needs a database connection, so saturated hosts flap.
  const window = Math.floor(t / TIMING.flapWindowMs);
  const hostHealthy: number[] = st.hosts.map((h, i) => {
    if (hostDown[i]) return 0;
    const probFail = 0.62 * clamp01((h.s - 0.55) / 0.3);
    return unitHash(tl.seed, 'flap', i, window) < probFail ? 0 : 1;
  });
  hostHealthy.forEach((ok, i) => {
    const now = ok === 1;
    if (now !== st.healthy[i]) {
      cache.flips.push({ host: i, at: t, healthy: now, reason: hostDown[i] || (now && t - st.hosts[i].downUntil < TIMING.flapWindowMs) ? 'restart' : 'healthcheck' });
      st.healthy[i] = now;
    }
  });

  // 5. What customers see.
  const hostFail = st.hosts.map((h, i) =>
    guardOf(h.cfg) ? 0.001 + 0.1 * payFail : 0.001 + hostSat[i] * (0.335 + 0.08 * Math.min(1, payFail / NAT_LOSS)),
  );
  const serving = hostFail.filter((_, i) => !hostDown[i]);
  const failMean = serving.length > 0 ? mean(serving) : 1;
  const global5xx = 100 * failMean * 0.985 + 0.18;
  st.storm += ((failMean > 0.05 ? 1 : 0) - st.storm) * (1 - Math.exp(-dtS / 60));
  const regional5xx = REGIONS.map((r) => global5xx * REGION_PROFILE[r].tilt);
  const retryMult = 1 + 1.3 * pressure;
  const requestsPerMin = BASE_REQUESTS_PER_MIN * load * (1 + 0.22 * pressure);
  const albRequestsPerMin = BASE_REQUESTS_PER_MIN * load * 0.078 * retryMult;
  const albFailures = albRequestsPerMin * failMean;

  // 6. Orders: a successful payment puts one message on the queue.
  const ordersPerMin = BASE_ORDERS_PER_MIN * load * (1 - failMean) * (1 - 0.9 * payFail);
  const capacity = WORKER_CAPACITY_PER_MIN * (1 - starve) ** 2;
  const available = st.backlog / dtMin + ordersPerMin;
  const processedPerMin = Math.min(available, capacity);
  st.starveS = starve > 0.5 ? st.starveS + dtS : 0;
  const dlqPerMin = st.starveS > 180 ? Math.min(0.45 * ordersPerMin, Math.max(0, available - processedPerMin)) : 0;
  const backlogBefore = st.backlog;
  st.backlog = Math.max(0, st.backlog + (ordersPerMin - processedPerMin - dlqPerMin) * dtMin);
  st.dlq += dlqPerMin * dtMin;
  if (st.backlog < 6) st.ageS = 1.5;
  else if (st.backlog >= backlogBefore) st.ageS += dtS;
  else st.ageS = Math.max(1.5, st.ageS * (st.backlog / Math.max(1, backlogBefore)));

  // 7. NAT gateways: traffic follows the route tables.
  const natAttempts: number[] = [];
  const natEstablished: number[] = [];
  const natDrops: number[] = [];
  const natPortErr: number[] = [];
  const natActive: number[] = [];
  const natBytes: number[] = [];
  for (let n = 0; n < ZONE_COUNT; n += 1) {
    const zones = st.routes.map((via, z) => (via === n ? z : -1)).filter((z) => z >= 0);
    const share = zones.length / ZONE_COUNT;
    const loss = n === tl.zone ? NAT_LOSS * st.ramp : 0;
    const attempts = NAT_ATTEMPTS_PER_MIN * load * share * (1 + 2 * loss);
    natAttempts.push(attempts);
    natEstablished.push(attempts * (1 - loss) * 0.999);
    natDrops.push(attempts * loss * 5);
    natPortErr.push(n === tl.zone ? 900 * st.ramp * share * clamp01(pressure * 1.2) : 0);
    natActive.push(attempts * (0.35 + 2.4 * loss));
    natBytes.push(attempts * (1 - loss) * 4_300);
  }

  const majority = [...st.hosts].sort((a, b) => a.cfg.timeoutMs - b.cfg.timeoutMs)[Math.floor(HOST_COUNT / 2)].cfg;
  return {
    t,
    load,
    ramp: st.ramp,
    routes: [...st.routes],
    egressFail,
    payFail,
    hostS,
    hostSat,
    hostGuard,
    hostDown,
    hostHealthy,
    hostFail,
    poolInUse,
    poolMax,
    poolWaitMs,
    pressure,
    failMean,
    healthyHosts: hostHealthy.reduce((a, b) => a + b, 0),
    dbDemand,
    dbConnections,
    starve,
    idleInTransaction,
    rdsCpu: 4 + 34 * load * (1 - 0.8 * pressure),
    inventoryErrPct: 0.3 + 36 * starve ** 1.2,
    inventoryP99Ms: 85 * Math.sqrt(load) + 2_400 * starve,
    global5xx,
    regional5xx,
    cacheHit: 92.2 - 9 * pressure,
    originP99Ms: 150 * Math.sqrt(load) + 9_850 * clamp01(pressure * 1.1),
    requestsPerMin,
    albRequestsPerMin,
    elb5xxPerMin: albFailures * 0.55,
    target5xxPerMin: albFailures * 0.45,
    targetResponseTimeS: 0.045 * Math.sqrt(load) + 6.2 * pressure ** 2,
    retryMult,
    threadsBusyPct: 22 + 76 * pressure,
    paymentsCallP99Ms: payFail > 0.012 ? majority.timeoutMs : 240 * Math.sqrt(load),
    poolErrorsPerMin: st.hosts.reduce((a, h, i) => a + (hostDown[i] ? 0 : 230 * hostSat[i] ** 2 * (guardOf(h.cfg) ? 0.1 : 1)), 0),
    acquirerErrPct: egressFail.map((x) => 100 * x),
    acquirerP99Ms: st.e.map((x) => 180 * Math.sqrt(load) + (10_000 - 180) * clamp01(x / 0.02)),
    authSuccessPct: 100 * (1 - payFail) * 0.992,
    ordersPerMin,
    processedPerMin,
    workerFailPerMin: WORKER_CAPACITY_PER_MIN * starve,
    dlqPerMin,
    backlog: st.backlog,
    dlq: st.dlq,
    ageS: st.ageS,
    natAttempts,
    natEstablished,
    natDrops,
    natPortErr,
    natActive,
    natBytes,
  };
}

function cacheFor(tl: CascadeTimeline): SimCache {
  let cache = simCache.get(tl);
  if (!cache) {
    cache = { state: freshState(tl), samples: [], restarts: [], flips: [], applied: 0, lastT: tl.startAt - STEP };
    simCache.set(tl, cache);
  }
  return cache;
}

/** Integrate up to (and including) the last step at or before `t`. */
function simulateTo(tl: CascadeTimeline, t: number): SimCache {
  const cache = cacheFor(tl);
  const last = tl.startAt + Math.floor((t - tl.startAt) / STEP) * STEP;
  while (cache.lastT < last) {
    const next = cache.lastT + STEP;
    cache.samples.push(step(tl, cache, next));
    cache.lastT = next;
  }
  return cache;
}

/** The world at the last step at or before `t` (clamped to the start of the history). */
export function sampleAt(tl: CascadeTimeline, t: number): Sample {
  const at = Math.max(tl.startAt, t);
  const cache = simulateTo(tl, at);
  return cache.samples[Math.floor((at - tl.startAt) / STEP)];
}

/** Host (re)starts the simulation has performed up to `t`. */
export function restartsUntil(tl: CascadeTimeline, t: number): HostRestart[] {
  return simulateTo(tl, t).restarts.filter((r) => r.at <= t);
}

/** ALB target health transitions up to `t`. */
export function flipsUntil(tl: CascadeTimeline, t: number): TargetFlip[] {
  return simulateTo(tl, t).flips.filter((f) => f.at <= t);
}

function averageSamples(samples: Sample[]): Sample {
  const first = samples[0];
  const out: Record<string, number | number[]> = {};
  for (const [key, value] of Object.entries(first) as Array<[string, number | number[]]>) {
    if (Array.isArray(value)) {
      out[key] = value.map((_, i) => mean(samples.map((s) => (s as unknown as Record<string, number[]>)[key][i])));
    } else {
      out[key] = mean(samples.map((s) => (s as unknown as Record<string, number>)[key]));
    }
  }
  const agg = out as unknown as Sample;
  agg.t = first.t;
  agg.routes = [...samples[samples.length - 1].routes];
  // Levels that are read as "the value at the end of the minute", not its mean.
  agg.backlog = samples[samples.length - 1].backlog;
  agg.dlq = samples[samples.length - 1].dlq;
  agg.ageS = samples[samples.length - 1].ageS;
  return agg;
}

/** The per-minute aggregate for the minute starting at `minute`. */
export function sampleMinute(tl: CascadeTimeline, minute: number): Sample {
  const samples: Sample[] = [];
  for (let t = minute; t < minute + MIN; t += STEP) samples.push(sampleAt(tl, t));
  return averageSamples(samples);
}

// ── What stage the story is in ───────────────────────────────────────────────

export type Stage = 'healthy' | 'armed' | 'incident' | 'degraded' | 'recovering' | 'recovered';

/** When the network event starts (the first `fault on`), if one is scheduled. */
export function faultAt(tl: CascadeTimeline): number | undefined {
  return tl.events.find((e) => e.kind === 'fault' && e.on)?.at;
}

export function stageAt(tl: CascadeTimeline, t: number): Stage {
  const f = faultAt(tl);
  if (f === undefined) return 'healthy';
  if (t < f) return 'armed';
  const s = sampleAt(tl, t);
  if (s.global5xx > 15) return 'incident';
  if (s.global5xx > 1 || s.payFail > 0.1) return 'degraded';
  if (s.backlog > 20) return 'recovering';
  return 'recovered';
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

const NS = CASCADE.namespaces;
const DIM = CASCADE.dimensions;
const round = (n: number, dp: number): number => Math.round(n * 10 ** dp) / 10 ** dp;

/**
 * Gauge-style series (rates, latencies, levels) for one sample or minute aggregate,
 * stamped at `stamp`. CloudWatch averages every sample in a period, so these can be
 * written per minute (backfill) or every tick (live) and read back at the same level.
 */
export function gaugePoints(tl: CascadeTimeline, s: Sample, stamp: number): MetricPoint[] {
  const nz = (key: string): number => signedNoise(tl.seed, key, stamp);
  const out: MetricPoint[] = [];
  const add = (namespace: string, metricName: string, unit: string, value: number, dimensions: MetricDimension[]): void => {
    out.push({ namespace, metricName, unit, dimensions, timestamp: stamp, value });
  };

  let global = 0;
  REGIONS.forEach((r, i) => {
    const v = Math.max(0.01, round(s.regional5xx[i] * (1 + 0.04 * nz(`5xx:${r}`)) + 0.03 * nz(`5xx0:${r}`), 2));
    global += REGION_PROFILE[r].share * v;
    add(NS.cloudfront, '5xxErrorRate', 'Percent', v, regionDimensions(r));
  });
  add(NS.cloudfront, '5xxErrorRate', 'Percent', Math.max(0.01, round(global + 0.01 * nz('5xx:global'), 2)), DIM.cloudfrontGlobal);
  add(NS.cloudfront, '4xxErrorRate', 'Percent', round(1.1 + 0.12 * nz('4xx'), 2), DIM.cloudfrontGlobal);
  add(NS.cloudfront, 'CacheHitRate', 'Percent', Math.min(99.5, round(s.cacheHit + 0.45 * nz('cache'), 2)), DIM.cloudfrontGlobal);
  add(NS.cloudfront, 'OriginLatencyP99', 'Milliseconds', round(s.originP99Ms * (1 + 0.04 * nz('p99')), 1), DIM.cloudfrontGlobal);

  add(NS.alb, 'HealthyHostCount', 'Count', round(s.healthyHosts, 2), DIM.alb);
  add(NS.alb, 'UnHealthyHostCount', 'Count', round(HOST_COUNT - s.healthyHosts, 2), DIM.alb);
  add(NS.alb, 'TargetResponseTime', 'Seconds', round(s.targetResponseTimeS * (1 + 0.06 * nz('trt')), 4), DIM.alb);

  tl.infra.natIds.forEach((id, n) => {
    add(NS.nat, 'ActiveConnectionCount', 'Count', Math.round(s.natActive[n] * (1 + 0.04 * nz(`nat-active:${n}`))), natDimensions(id));
  });

  add(NS.rds, 'DatabaseConnections', 'Count', Math.round(s.dbConnections + (s.starve > 0.9 ? 0 : 2 * nz('dbconn'))), DIM.rds);
  add(NS.rds, 'CPUUtilization', 'Percent', round(Math.max(2, s.rdsCpu + 1.2 * nz('dbcpu')), 1), DIM.rds);
  add(NS.rds, 'WriteLatency', 'Seconds', round(0.0041 + 0.0004 * nz('dbw'), 5), DIM.rds);
  add(NS.rds, 'ReadLatency', 'Seconds', round(0.0019 + 0.0002 * nz('dbr'), 5), DIM.rds);

  add(NS.sqs, 'ApproximateNumberOfMessagesVisible', 'Count', Math.max(0, Math.round(s.backlog + 1.5 + 1.5 * nz('q'))), queueDimensions(QUEUE.main));
  add(NS.sqs, 'ApproximateNumberOfMessagesVisible', 'Count', Math.round(s.dlq), queueDimensions(QUEUE.dlq));
  add(NS.sqs, 'ApproximateAgeOfOldestMessage', 'Seconds', round(s.ageS, 1), queueDimensions(QUEUE.main));

  HOSTS.forEach((_, i) => {
    add(NS.checkout, 'DbPoolInUse', 'Count', Math.min(s.poolMax[i], Math.max(0, Math.round(s.poolInUse[i] + 1.2 * nz(`pool:${i}`)))), hostDimensions(i));
    add(NS.checkout, 'DbPoolWaitMs', 'Milliseconds', round(Math.max(0, s.poolWaitMs[i] * (1 + 0.05 * nz(`wait:${i}`))), 1), hostDimensions(i));
  });
  add(NS.checkout, 'ThreadsBusyPercent', 'Percent', round(Math.min(100, s.threadsBusyPct + 1.5 * nz('threads')), 1), DIM.checkout);
  add(NS.checkout, 'PaymentsCallP99Ms', 'Milliseconds', round(s.paymentsCallP99Ms * (1 + 0.02 * nz('paycall')), 0), DIM.checkout);

  for (let z = 0; z < ZONE_COUNT; z += 1) {
    add(NS.services, 'AcquirerErrorRate', 'Percent', round(Math.min(100, Math.max(0, s.acquirerErrPct[z] * (1 + 0.03 * nz(`acq:${z}`)))), 2), serviceDimensions('payments', z));
    add(NS.services, 'AcquirerLatencyP99', 'Milliseconds', round(s.acquirerP99Ms[z] * (1 + 0.02 * nz(`acqp:${z}`)), 0), serviceDimensions('payments', z));
  }
  add(NS.services, 'AuthorizationSuccessRate', 'Percent', round(Math.min(100, s.authSuccessPct + 0.2 * nz('auth')), 2), serviceDimensions('payments'));
  add(NS.services, 'ErrorRate', 'Percent', round(Math.max(0, s.inventoryErrPct * (1 + 0.05 * nz('inv'))), 2), serviceDimensions('inventory'));
  add(NS.services, 'LatencyP99', 'Milliseconds', round(s.inventoryP99Ms * (1 + 0.05 * nz('invp')), 0), serviceDimensions('inventory'));
  return out;
}

/**
 * Count-style series for one complete minute, stamped at the minute start, so both
 * Sum and Average read back consistently.
 */
export function countPoints(tl: CascadeTimeline, minute: number, agg: Sample = sampleMinute(tl, minute)): MetricPoint[] {
  const nz = (key: string): number => signedNoise(tl.seed, key, minute);
  const out: MetricPoint[] = [];
  const add = (namespace: string, metricName: string, value: number, dimensions: MetricDimension[], unit = 'Count'): void => {
    out.push({ namespace, metricName, unit, dimensions, timestamp: minute, value: Math.max(0, Math.round(value)) });
  };
  add(NS.cloudfront, 'RequestCount', agg.requestsPerMin * (1 + 0.02 * nz('req')), DIM.cloudfrontGlobal);
  add(NS.alb, 'RequestCount', agg.albRequestsPerMin * (1 + 0.02 * nz('albreq')), DIM.alb);
  add(NS.alb, 'HTTPCode_ELB_5XX_Count', agg.elb5xxPerMin * (1 + 0.05 * nz('elb5xx')), DIM.alb);
  add(NS.alb, 'HTTPCode_Target_5XX_Count', agg.target5xxPerMin * (1 + 0.05 * nz('t5xx')), DIM.alb);
  tl.infra.natIds.forEach((id, n) => {
    const dims = natDimensions(id);
    add(NS.nat, 'ConnectionAttemptCount', agg.natAttempts[n] * (1 + 0.03 * nz(`na:${n}`)), dims);
    add(NS.nat, 'ConnectionEstablishedCount', agg.natEstablished[n] * (1 + 0.03 * nz(`na:${n}`)), dims);
    add(NS.nat, 'PacketsDropCount', agg.natDrops[n] * (1 + 0.06 * nz(`nd:${n}`)), dims);
    add(NS.nat, 'ErrorPortAllocation', agg.natPortErr[n] * (1 + 0.08 * nz(`np:${n}`)), dims);
    add(NS.nat, 'BytesOutToDestination', agg.natBytes[n] * (1 + 0.04 * nz(`nb:${n}`)), dims, 'Bytes');
  });
  add(NS.sqs, 'NumberOfMessagesSent', agg.ordersPerMin * (1 + 0.05 * nz('sent')), queueDimensions(QUEUE.main));
  add(NS.sqs, 'NumberOfMessagesDeleted', agg.processedPerMin * (1 + 0.05 * nz('deleted')), queueDimensions(QUEUE.main));
  add(NS.checkout, 'DbPoolErrors', agg.poolErrorsPerMin * (1 + 0.06 * nz('poolerr')), DIM.checkout);
  add(NS.services, 'ProcessedCount', agg.processedPerMin * (1 + 0.05 * nz('proc')), serviceDimensions('orders-worker'));
  add(NS.services, 'FailureCount', agg.workerFailPerMin * (1 + 0.05 * nz('wfail')), serviceDimensions('orders-worker'));
  return out;
}

/** Every series for one backfill minute: the gauges (averaged over the minute) plus the counts. */
export function minutePoints(tl: CascadeTimeline, minute: number): MetricPoint[] {
  const agg = sampleMinute(tl, minute);
  return [...gaugePoints(tl, agg, minute), ...countPoints(tl, minute, agg)];
}

/** Per-minute points for every minute in [from, to) (both minute-aligned). */
export function historyPoints(tl: CascadeTimeline, from: number, to: number): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (let m = Math.max(tl.startAt, floorMinute(from)); m < to; m += MIN) out.push(...minutePoints(tl, m));
  return out;
}

/** The live tick's gauges at `t`. */
export function tickPoints(tl: CascadeTimeline, t: number): MetricPoint[] {
  return gaugePoints(tl, sampleAt(tl, t), t);
}
