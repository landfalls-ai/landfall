// cascade-demo.spec.ts: two people and their agents will cross-check this story
// live, and they are free to apply the fixes in any order or only in part. So the
// model has to tell the truth in every cell of the outcome table, hold a
// self-sustaining overload after the network is repaired, and never disagree with
// itself between metrics and logs.
import {
  BAD_CONFIG,
  CASCADE,
  FRESH_COUNTERS,
  HOST_COUNT,
  MIN,
  NETWORK,
  PREVIOUS_CONFIG,
  SEC,
  STEP,
  TIMING,
  ZONES,
  buildHistory,
  consolidatedRoutes,
  countPoints,
  createTimeline,
  defaultRouteTargets,
  faultAt,
  guardOf,
  logEvents,
  parseAppConfig,
  parseWindow,
  parseXml,
  productionEnv,
  rootCause,
  routesFromTargets,
  sampleAt,
  sampleMinute,
  stageAt,
  stepAlerts,
  storyLines,
  tickPoints,
  withEvent,
  xmlItems,
  xmlText,
  zoneForSeed,
  type AlertAction,
  type AppConfig,
  type CascadeTimeline,
  type Infra,
  type LogEvent,
  type MetricPoint,
} from '../src/cascade-demo';

const ANCHOR = Date.parse('2026-10-04T10:00:20Z');
const SEED = 7;
const ZONE = 0;
const INFRA: Infra = {
  mode: 'ec2',
  vpcId: 'vpc-0abc',
  natIds: ['nat-0a1', 'nat-0b2', 'nat-0c3'],
  rtbIds: ['rtb-0a1', 'rtb-0b2', 'rtb-0c3'],
  zoneIds: ['use1-az6', 'use1-az1', 'use1-az2'],
};
const GUARD: AppConfig = { ...BAD_CONFIG, timeoutMs: 2_000, retries: 1 };
const SHED: AppConfig = { ...BAD_CONFIG, shed: 200 };

const base = (): CascadeTimeline => createTimeline(ANCHOR, SEED, INFRA, ZONE);
const A = base().anchorMs;
const F = A + 5 * MIN;
const T = F + 20 * MIN;

const faulted = (): CascadeTimeline => withEvent(base(), { at: F, kind: 'fault', on: true, source: 'command' });
const fixA = (tl: CascadeTimeline, at: number, routes: number[] = [1, 1, 2]): CascadeTimeline => withEvent(tl, { at, kind: 'routes', routes, source: 'ec2' });
const fixB = (tl: CascadeTimeline, at: number, config: AppConfig = GUARD): CascadeTimeline => withEvent(tl, { at, kind: 'config', config, source: 's3' });
const minute = (tl: CascadeTimeline, t: number) => sampleMinute(tl, Math.floor(t / MIN) * MIN);

const value = (points: MetricPoint[], metricName: string, dim?: string): number => {
  const p = points.find((x) => x.metricName === metricName && (!dim || x.dimensions.some((d) => d.Value === dim)));
  if (!p) throw new Error(`no point for ${metricName} ${dim ?? ''}`);
  return p.value;
};

describe('cascade-demo config', () => {
  it('reads the shipped file, and the previous version, back to the same values', () => {
    expect(parseAppConfig(productionEnv(BAD_CONFIG))).toEqual(BAD_CONFIG);
    expect(parseAppConfig(productionEnv(PREVIOUS_CONFIG))).toEqual(PREVIOUS_CONFIG);
  });

  it('the shipped config has no guard; the previous one did', () => {
    expect(guardOf(BAD_CONFIG)).toBe(false);
    expect(guardOf(PREVIOUS_CONFIG)).toBe(true);
  });

  it('accepts either remedy and nothing weaker', () => {
    expect(guardOf(SHED)).toBe(true);
    expect(guardOf(GUARD)).toBe(true);
    expect(guardOf({ ...BAD_CONFIG, timeoutMs: 2_000 })).toBe(false); // retries still 3
    expect(guardOf({ ...BAD_CONFIG, retries: 1 })).toBe(false); // timeout still 10 s
    expect(guardOf({ ...BAD_CONFIG, timeoutMs: 5_000, retries: 0 })).toBe(false);
  });

  it('tolerates export, quotes, comments and a later override; keeps running values for junk', () => {
    const text = ['export PAYMENTS_TIMEOUT_MS="1500"  # tightened', 'PAYMENTS_MAX_RETRIES=3', 'PAYMENTS_MAX_RETRIES=0', 'LOAD_SHED_MAX_INFLIGHT=abc', 'DB_POOL_MAX=0'].join('\n');
    expect(parseAppConfig(text, BAD_CONFIG)).toEqual({ timeoutMs: 1_500, retries: 0, shed: 0, poolMax: 60 });
    expect(parseAppConfig('', GUARD)).toEqual(GUARD);
  });

  it('parses an arm window', () => {
    expect(parseWindow('3-8', [1, 2])).toEqual([3, 8]);
    expect(parseWindow('8..3', [1, 2])).toEqual([3, 8]);
    expect(parseWindow('5', [1, 2])).toEqual([5, 5]);
    expect(parseWindow('soon', [1, 2])).toEqual([1, 2]);
  });
});

describe('cascade-demo model', () => {
  it('is deterministic: the same seed and events give the same samples and points', () => {
    const a = fixB(fixA(faulted(), T), T + 6 * MIN);
    const b = fixB(fixA(faulted(), T), T + 6 * MIN);
    for (const t of [A - 30 * MIN, F + 3 * MIN, T + 2 * MIN, T + 9 * MIN]) {
      expect(sampleAt(a, t)).toEqual(sampleAt(b, t));
      expect(tickPoints(a, t)).toEqual(tickPoints(b, t));
    }
  });

  it('gives the same trajectory whether events arrive while simulating or all at once', () => {
    let live = faulted();
    sampleAt(live, T - STEP); // the live process has already simulated up to here
    live = fixA(live, T);
    sampleAt(live, T + 6 * MIN - STEP);
    live = fixB(live, T + 6 * MIN);
    const replayed = fixB(fixA(faulted(), T), T + 6 * MIN);
    for (let t = A; t < T + 15 * MIN; t += 37 * SEC) expect(sampleAt(live, t)).toEqual(sampleAt(replayed, t));
  });

  it('an event inserted into the already-simulated past is honoured', () => {
    const tl = faulted();
    sampleAt(tl, T + 10 * MIN);
    const late = fixA(tl, T);
    expect(minute(late, T + 5 * MIN).payFail).toBeLessThan(0.02);
  });

  it('is healthy before the fault: low 5xx, six hosts, a quiet database, idle spare gateways', () => {
    const s = minute(base(), A - 10 * MIN);
    expect(s.global5xx).toBeLessThan(0.5);
    expect(s.healthyHosts).toBe(HOST_COUNT);
    expect(s.dbConnections).toBeGreaterThan(120);
    expect(s.dbConnections).toBeLessThan(160);
    expect(s.backlog).toBeLessThan(2);
    expect(s.natAttempts[ZONE]).toBeGreaterThan(3_000);
    expect(s.natAttempts[1]).toBe(0);
    expect(s.natAttempts[2]).toBe(0);
    expect(stageAt(base(), A)).toBe('healthy');
  });

  it('cascades in order: payments, then pools and the database, then inventory', () => {
    const tl = faulted();
    const when = (pred: (t: number) => boolean): number => {
      for (let t = F; t < F + 10 * MIN; t += STEP) if (pred(t)) return t - F;
      return Number.POSITIVE_INFINITY;
    };
    const payments = when((t) => sampleAt(tl, t).payFail > 0.5);
    const edge = when((t) => sampleAt(tl, t).global5xx > 5);
    const database = when((t) => sampleAt(tl, t).dbConnections >= 396);
    const inventory = when((t) => sampleAt(tl, t).inventoryErrPct > 20);
    const flapping = when((t) => sampleAt(tl, t).healthyHosts < HOST_COUNT);
    expect(payments).toBeLessThan(60 * SEC);
    expect(edge).toBeGreaterThanOrEqual(payments / 2);
    expect(edge).toBeLessThan(2 * MIN);
    expect(flapping).toBeGreaterThan(payments);
    expect(inventory).toBeGreaterThan(edge);
    expect(database).toBeGreaterThan(payments);
    expect(database).toBeLessThan(6 * MIN);
    expect(inventory).toBeLessThan(6 * MIN);
  });

  it('full fault: about 41% 5xx, database at its ceiling but idle, inventory failing, hosts flapping', () => {
    const s = minute(faulted(), F + 15 * MIN);
    expect(s.global5xx).toBeGreaterThan(39);
    expect(s.global5xx).toBeLessThan(43);
    expect(Math.round(s.dbConnections)).toBe(396);
    expect(s.rdsCpu).toBeLessThan(15);
    expect(s.inventoryErrPct).toBeGreaterThan(30);
    expect(s.healthyHosts).toBeLessThan(5);
    expect(s.acquirerErrPct.every((x) => x > 80)).toBe(true); // every zone, not only the impaired one
    expect(s.retryMult).toBeGreaterThan(2.1);
    expect(s.natEstablished[ZONE] / s.natAttempts[ZONE]).toBeLessThan(0.15);
    expect(stageAt(faulted(), F + 15 * MIN)).toBe('incident');
  });

  it('5xx is the same in every edge region (unlike the last incident)', () => {
    const s = minute(faulted(), F + 15 * MIN);
    expect(Math.max(...s.regional5xx) - Math.min(...s.regional5xx)).toBeLessThan(3);
  });

  it('fix A alone leaves a plateau: payments healthy, checkout still saturated', () => {
    const tl = fixA(faulted(), T);
    for (const m of [5, 15, 30]) {
      const s = minute(tl, T + m * MIN);
      expect(s.payFail).toBeLessThan(0.02);
      expect(s.global5xx).toBeGreaterThan(31);
      expect(s.global5xx).toBeLessThan(35);
      expect(Math.round(s.dbConnections)).toBe(396);
    }
    // And paid orders now pile up faster than during the fault itself.
    const before = minute(faulted(), T - MIN);
    const after = minute(tl, T + 5 * MIN);
    expect(after.ordersPerMin).toBeGreaterThan(before.ordersPerMin * 3);
    expect(minute(tl, T + 15 * MIN).backlog).toBeGreaterThan(minute(tl, T + 5 * MIN).backlog + 100);
  });

  it('a partial fix A helps payments in proportion and nothing else', () => {
    const one = minute(fixA(faulted(), T, [0, 1, 0]), T + 10 * MIN);
    const two = minute(fixA(faulted(), T, [0, 1, 2]), T + 10 * MIN);
    expect(one.payFail).toBeGreaterThan(0.55);
    expect(one.payFail).toBeLessThan(0.62);
    expect(two.payFail).toBeGreaterThan(0.27);
    expect(two.payFail).toBeLessThan(0.32);
    expect(one.global5xx).toBeGreaterThan(two.global5xx);
    expect(two.global5xx).toBeGreaterThan(34);
    expect(one.acquirerErrPct[1]).toBeLessThan(2); // the zone that got its own gateway back
    expect(one.acquirerErrPct[0]).toBeGreaterThan(80);
  });

  it('fix B alone: checkout serves, payments fail fast, the database and inventory recover', () => {
    for (const config of [GUARD, SHED]) {
      const s = minute(fixB(faulted(), T, config), T + 8 * MIN);
      expect(s.global5xx).toBeGreaterThan(7);
      expect(s.global5xx).toBeLessThan(11);
      expect(s.payFail).toBeGreaterThan(0.8);
      expect(s.dbConnections).toBeLessThan(200);
      expect(s.inventoryErrPct).toBeLessThan(1);
      expect(s.healthyHosts).toBe(HOST_COUNT);
    }
    expect(stageAt(fixB(faulted(), T), T + 8 * MIN)).toBe('degraded');
  });

  it('both fixes, in either order, recover within about four minutes of the second', () => {
    const aThenB = fixB(fixA(faulted(), T), T + 6 * MIN);
    const bThenA = fixA(fixB(faulted(), T), T + 6 * MIN);
    for (const tl of [aThenB, bThenA]) {
      const s = minute(tl, T + 6 * MIN + 4 * MIN);
      expect(s.global5xx).toBeLessThan(0.6);
      expect(s.healthyHosts).toBe(HOST_COUNT);
      expect(s.payFail).toBeLessThan(0.02);
    }
    expect(stageAt(aThenB, T + 25 * MIN)).toBe('recovered');
  });

  it('recovers in order after fix B: database, inventory, then 5xx, then the queue', () => {
    const at = T + 12 * MIN;
    const tl = fixB(fixA(faulted(), T), at);
    const when = (pred: (t: number) => boolean): number => {
      for (let t = at; t < at + 20 * MIN; t += STEP) if (pred(t)) return t - at;
      return Number.POSITIVE_INFINITY;
    };
    const database = when((t) => sampleAt(tl, t).starve === 0);
    const inventory = when((t) => sampleAt(tl, t).inventoryErrPct < 1);
    const edge = when((t) => sampleAt(tl, t).global5xx < 1);
    const queue = when((t) => sampleAt(tl, t).backlog < 5);
    expect(database).toBeLessThanOrEqual(inventory);
    expect(inventory).toBeLessThan(edge);
    expect(edge).toBeLessThan(queue);
    expect(queue).toBeGreaterThan(3 * MIN);
    expect(queue).toBeLessThan(12 * MIN);
    // The dead-letter queue keeps what it took.
    expect(minute(tl, at + 15 * MIN).dlq).toBeGreaterThan(50);
    expect(minute(tl, at + 15 * MIN).dlq).toBeCloseTo(minute(tl, at + 10 * MIN).dlq, 5);
  });

  it('a rolling restart with a config that has no guard does not clear the overload', () => {
    const tl = fixB(fixA(faulted(), T), T + 6 * MIN, { ...BAD_CONFIG, timeoutMs: 5_000 });
    expect(minute(tl, T + 16 * MIN).global5xx).toBeGreaterThan(31);
  });

  it('a smaller pool protects the database but not checkout', () => {
    const s = minute(fixB(fixA(faulted(), T), T + 6 * MIN, { ...BAD_CONFIG, poolMax: 30 }), T + 16 * MIN);
    expect(s.inventoryErrPct).toBeLessThan(1);
    expect(s.global5xx).toBeGreaterThan(31);
  });

  it('a route table with no default route fails that zone even without the network event', () => {
    const s = minute(fixA(base(), A, [0, -1, 0]), A + 5 * MIN);
    expect(s.acquirerErrPct[1]).toBeGreaterThan(95);
    expect(s.acquirerErrPct[0]).toBeLessThan(2);
  });

  it('the aftershock: routes reverted with the guard on degrades gracefully', () => {
    const recovered = fixB(fixA(faulted(), T), T + 6 * MIN);
    const drift = withEvent(recovered, { at: T + 25 * MIN, kind: 'routes', routes: consolidatedRoutes(ZONE), source: 'drift' });
    const s = minute(drift, T + 31 * MIN);
    expect(s.global5xx).toBeGreaterThan(7);
    expect(s.global5xx).toBeLessThan(11);
    expect(s.authSuccessPct).toBeLessThan(20);
    expect(s.healthyHosts).toBe(HOST_COUNT);
    expect(s.dbConnections).toBeLessThan(200);
    expect(stageAt(drift, T + 31 * MIN)).toBe('degraded');
  });

  it('the event ending returns the consolidated network to health only if the guard is on', () => {
    const healed = withEvent(faulted(), { at: T, kind: 'fault', on: false, source: 'command' });
    expect(minute(healed, T + 10 * MIN).payFail).toBeLessThan(0.02);
    expect(minute(healed, T + 10 * MIN).global5xx).toBeGreaterThan(31); // still self-sustaining
  });

  it('the seed picks a zone, and arming is visible only as a future fault', () => {
    expect([0, 1, 2]).toContain(zoneForSeed(123));
    expect(zoneForSeed(123)).toBe(zoneForSeed(123));
    const armed = withEvent(base(), { at: A + 7 * MIN, kind: 'fault', on: true, source: 'timer' });
    expect(faultAt(armed)).toBe(A + 7 * MIN);
    expect(stageAt(armed, A + 2 * MIN)).toBe('armed');
    expect(minute(armed, A + 2 * MIN).global5xx).toBeLessThan(0.5);
  });
});

describe('cascade-demo alerts', () => {
  /** Run the alert rules over every closed minute in [from, to) and list what they did, with the minute offset from F. */
  const run = (tl: CascadeTimeline, from: number, to: number): Array<AlertAction & { at: number }> => {
    let counters = FRESH_COUNTERS;
    const firing = new Set<string>();
    const out: Array<AlertAction & { at: number }> = [];
    for (let m = from; m + MIN <= to; m += MIN) {
      const step = stepAlerts(counters, firing, sampleMinute(tl, m));
      counters = step.counters;
      for (const a of step.actions) out.push({ ...a, at: (m + MIN - F) / MIN });
    }
    return out;
  };

  it('stays silent on a healthy system', () => {
    expect(run(base(), A - 30 * MIN, A + 30 * MIN)).toEqual([]);
  });

  it('raises the outage about three minutes in, and nothing else during the fault', () => {
    const actions = run(faulted(), A, F + 20 * MIN);
    expect(actions.map((a) => `${a.kind}:${a.key}`)).toEqual(['raise:5xx']);
    expect(actions[0].at).toBeGreaterThanOrEqual(2);
    expect(actions[0].at).toBeLessThanOrEqual(4);
    expect(actions[0].text).toContain('SEV2');
  });

  it('holds through the plateau after fix A and clears only after fix B', () => {
    const tl = fixB(fixA(faulted(), T), T + 10 * MIN);
    const actions = run(tl, A, T + 30 * MIN);
    expect(actions.map((a) => `${a.kind}:${a.key}`)).toEqual(['raise:5xx', 'clear:5xx']);
    expect(actions[1].at * MIN + F).toBeGreaterThan(T + 10 * MIN);
  });

  it('announces the aftershock as payments failing, not as a second outage', () => {
    const recovered = fixB(fixA(faulted(), T), T + 6 * MIN);
    const drift = withEvent(recovered, { at: T + 25 * MIN, kind: 'routes', routes: consolidatedRoutes(ZONE), source: 'drift' });
    const actions = run(drift, A, T + 40 * MIN);
    expect(actions.map((a) => `${a.kind}:${a.key}`)).toEqual(['raise:5xx', 'clear:5xx', 'raise:payments']);
    const payments = actions[2];
    expect(payments.at * MIN + F).toBeGreaterThan(T + 25 * MIN);
    expect(payments.at * MIN + F).toBeLessThanOrEqual(T + 29 * MIN);
    expect(payments.text).toContain('SEV3');
  });

  it('still announces an aftershock that comes before the first alert has cleared', () => {
    const recovered = fixB(fixA(faulted(), T), T + 6 * MIN);
    const early = withEvent(recovered, { at: T + 8 * MIN, kind: 'routes', routes: consolidatedRoutes(ZONE), source: 'drift' });
    const kinds = run(early, A, T + 20 * MIN).map((a) => `${a.kind}:${a.key}`);
    expect(kinds).toContain('raise:payments');
    expect(kinds.filter((k) => k === 'raise:5xx')).toHaveLength(1);
  });

  it('fix B before fix A is announced the same way, and clears when the routes are fixed', () => {
    const tl = fixA(fixB(faulted(), T), T + 10 * MIN);
    const kinds = run(tl, A, T + 25 * MIN).map((a) => `${a.kind}:${a.key}`);
    expect(kinds).toEqual(['raise:5xx', 'raise:payments', 'clear:5xx', 'clear:payments']);
  });
});

describe('cascade-demo metrics', () => {
  it('writes every gauge in at most seven namespaces per tick', () => {
    const points = tickPoints(faulted(), F + 15 * MIN);
    expect(new Set(points.map((p) => p.namespace)).size).toBeLessThanOrEqual(7);
    expect(points.every((p) => Number.isFinite(p.value))).toBe(true);
    expect(points.every((p) => p.timestamp === F + 15 * MIN)).toBe(true);
  });

  it('charts the NAT gateways by their real ids, the idle ones as zero', () => {
    const counts = countPoints(faulted(), F + 15 * MIN);
    expect(value(counts, 'ConnectionAttemptCount', 'nat-0a1')).toBeGreaterThan(10_000);
    expect(value(counts, 'ConnectionEstablishedCount', 'nat-0a1')).toBeLessThan(2_500);
    expect(value(counts, 'PacketsDropCount', 'nat-0a1')).toBeGreaterThan(1_000);
    expect(value(counts, 'ConnectionAttemptCount', 'nat-0b2')).toBe(0);
    expect(value(counts, 'BytesOutToDestination', 'nat-0c3')).toBe(0);
    const after = countPoints(fixA(faulted(), T), T + 10 * MIN);
    expect(value(after, 'ConnectionAttemptCount', 'nat-0a1')).toBe(0);
    expect(value(after, 'ConnectionAttemptCount', 'nat-0b2')).toBeGreaterThan(2_000);
    expect(value(after, 'PacketsDropCount', 'nat-0b2')).toBe(0);
  });

  it('gauges agree with the sample they were drawn from', () => {
    const t = F + 15 * MIN;
    const points = tickPoints(faulted(), t);
    expect(value(points, 'DatabaseConnections')).toBe(396);
    expect(value(points, 'HealthyHostCount')).toBe(sampleAt(faulted(), t).healthyHosts);
    expect(value(points, 'CPUUtilization')).toBeLessThan(16);
    expect(value(points, '5xxErrorRate', 'Global')).toBeGreaterThan(38);
    expect(value(points, 'DbPoolInUse', 'web-edge-origin-1')).toBeGreaterThan(55);
    expect(value(points, 'AcquirerLatencyP99', ZONES[1])).toBeGreaterThan(9_000);
  });

  it('seeds 60 minutes of history with 60 points per series', () => {
    const history = buildHistory(base());
    expect(history.to - history.from).toBe(60 * MIN);
    const global5xx = history.points.filter((p) => p.metricName === '5xxErrorRate' && p.dimensions.some((d) => d.Value === 'Global'));
    expect(global5xx).toHaveLength(60);
    expect(Math.max(...global5xx.map((p) => p.value))).toBeLessThan(0.6);
    const series = new Set(history.points.map((p) => `${p.namespace}|${p.metricName}|${p.dimensions.map((d) => d.Value).join(',')}`));
    expect(history.points).toHaveLength(series.size * 60);
  });
});

describe('cascade-demo log lines', () => {
  const inGroup = (events: LogEvent[], group: string): LogEvent[] => events.filter((e) => e.group === group);
  const G = CASCADE.logGroups;

  it('windows compose: [a,b) + [b,c) = [a,c), with nothing lost or doubled', () => {
    const tl = fixB(fixA(faulted(), T), T + 6 * MIN);
    const whole = logEvents(tl, F - 2 * MIN, T + 12 * MIN);
    const parts: LogEvent[] = [];
    for (let t = F - 2 * MIN; t < T + 12 * MIN; t += 20 * SEC) parts.push(...logEvents(tl, t, Math.min(t + 20 * SEC, T + 12 * MIN)));
    const key = (e: LogEvent): string => `${e.timestamp}|${e.group}|${e.message}`;
    expect(parts.map(key).sort()).toEqual(whole.map(key).sort());
  });

  it('carries the two old changes, dated days before the seeded hour', () => {
    const history = buildHistory(base());
    const network = inGroup(history.logs, G.network);
    const consolidation = network.find((e) => /NAT consolidation/.test(e.message));
    expect(consolidation).toBeDefined();
    expect(A - consolidation!.timestamp).toBeGreaterThan(3 * 24 * 60 * MIN);
    expect(network.some((e) => e.message.includes('rtb-0b2') && e.message.includes('nat-0b2') && e.message.includes('-> nat-0a1'))).toBe(true);
    expect(network.some((e) => /allowlist/.test(e.message))).toBe(true);
    const deploys = inGroup(history.logs, G.webEdgeDeploys);
    expect(deploys.some((e) => /PAYMENTS_TIMEOUT_MS 2000 -> 10000/.test(e.message) && A - e.timestamp > 9 * 24 * 60 * MIN)).toBe(true);
  });

  it('the NAT gateway has no log line anywhere during the fault', () => {
    const lines = logEvents(faulted(), F, F + 15 * MIN);
    expect(lines.some((e) => /nat-0a1|NAT Gateway|PacketsDrop/.test(e.message) && e.group !== G.health)).toBe(false);
  });

  it('AWS Health speaks nine minutes in and names one zone by its id', () => {
    const lines = inGroup(logEvents(faulted(), F, F + 30 * MIN), G.health);
    expect(lines.length).toBe(2);
    expect(lines[0].timestamp).toBe(F + TIMING.healthOpenMs);
    expect(lines[0].message).toContain('use1-az6');
    expect(logEvents(faulted(), F, F + 8 * MIN).some((e) => e.group === G.health)).toBe(false);
  });

  it('the loud logs during the fault are the database and the pools; payments shows the timeout and retries', () => {
    const lines = logEvents(faulted(), F + 8 * MIN, F + 12 * MIN);
    expect(inGroup(lines, G.rds).some((e) => /too many clients|remaining connection slots/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.rds).some((e) => /idle_in_transaction=\d{3}/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.checkout).some((e) => /timeout acquiring connection after 5000ms \(in_use=60 idle=0/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.checkout).some((e) => /payments call timed out after 10000ms \(attempt \d\/3\)/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.payments).some((e) => /connect ETIMEDOUT 203\.0\.113\.40:443/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.inventory).some((e) => /too many clients/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.worker).some((e) => /could not obtain a database connection/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.alb).some((e) => /target unhealthy/.test(e.message))).toBe(true);
    expect(inGroup(lines, G.edge).length).toBeGreaterThan(3);
    // Payments fail from every zone, which is what does not fit a one-zone event.
    for (const zone of ZONES) expect(inGroup(lines, G.payments).some((e) => e.message.includes(`az=${zone}`))).toBe(true);
  });

  it('stays readable: no group gets more than about 30 lines a minute', () => {
    const lines = logEvents(faulted(), F + 10 * MIN, F + 20 * MIN);
    for (const group of Object.values(G)) expect(inGroup(lines, group).length).toBeLessThanOrEqual(300);
  });

  it('after fix A the checkout lines change from payments timeouts to the retry storm', () => {
    const lines = inGroup(logEvents(fixA(faulted(), T), T + 5 * MIN, T + 9 * MIN), G.checkout);
    expect(lines.some((e) => /payments call timed out/.test(e.message))).toBe(false);
    expect(lines.some((e) => /client retry storm/.test(e.message))).toBe(true);
    expect(lines.some((e) => /timeout acquiring connection/.test(e.message))).toBe(true);
  });

  it('fix B narrates a rolling restart with the new values, host by host', () => {
    const at = T + 6 * MIN;
    const lines = logEvents(fixB(fixA(faulted(), T), at), at, at + 6 * MIN);
    const deploys = inGroup(lines, G.webEdgeDeploys);
    expect(deploys.some((e) => /PAYMENTS_TIMEOUT_MS 10000 -> 2000, PAYMENTS_MAX_RETRIES 3 -> 1/.test(e.message))).toBe(true);
    expect(deploys.filter((e) => /rolling restart host=/.test(e.message))).toHaveLength(HOST_COUNT);
    expect(deploys.filter((e) => /rolling restart complete/.test(e.message))).toHaveLength(1);
    const starts = inGroup(lines, G.checkout).filter((e) => /starting host=/.test(e.message));
    expect(starts).toHaveLength(HOST_COUNT);
    expect(starts.every((e) => e.message.includes('PAYMENTS_TIMEOUT_MS=2000'))).toBe(true);
  });

  it('the inventory deploy is a clean, complete story of its own', () => {
    const tl = withEvent(base(), { at: A + MIN, kind: 'deploy', source: 'command' });
    const lines = inGroup(logEvents(tl, A, A + 5 * MIN), G.inventoryDeploys);
    expect(lines[0].message).toMatch(/deploy started service=inventory version=v3\.9\.2/);
    expect(lines[lines.length - 1].message).toMatch(/deploy complete .* healthy/);
  });

  it('the drift run names every route it put back', () => {
    const tl = withEvent(base(), { at: A + MIN, kind: 'drift', run: 482, source: 'command' });
    const lines = inGroup(storyLines(tl), G.network).filter((e) => e.timestamp >= A);
    expect(lines).toHaveLength(5);
    expect(lines.filter((e) => /-> nat-0a1/.test(e.message))).toHaveLength(3);
  });

  it('states the root cause once, for whoever checks an investigation', () => {
    const text = rootCause(ZONE, INFRA.zoneIds[ZONE]);
    expect(text).toContain(NETWORK.natNames[ZONE]);
    expect(text).toContain('replace-route');
    expect(text).toContain('load shedding');
  });
});

describe('cascade-demo EC2 answers', () => {
  const DESCRIBE = `<?xml version='1.0' encoding='utf-8'?>
<DescribeRouteTablesResponse xmlns="http://ec2.amazonaws.com/doc/2016-11-15"><requestId>x</requestId><routeTableSet>
<item><associationSet><item><routeTableAssociationId>rtbassoc-1</routeTableAssociationId><routeTableId>rtb-0a1</routeTableId><main>false</main><subnetId>subnet-1</subnetId></item></associationSet>
<routeSet><item><destinationCidrBlock>10.20.0.0/16</destinationCidrBlock><gatewayId>local</gatewayId><state>active</state></item><item><destinationCidrBlock>0.0.0.0/0</destinationCidrBlock><natGatewayId>nat-0b2</natGatewayId><state>active</state></item></routeSet>
<routeTableId>rtb-0a1</routeTableId><tagSet><item><key>Name</key><value>rtb-private-1a</value></item></tagSet><vpcId>vpc-0abc</vpcId></item>
<item><associationSet /><routeSet><item><destinationCidrBlock>10.20.0.0/16</destinationCidrBlock><gatewayId>local</gatewayId><state>active</state></item></routeSet><routeTableId>rtb-0b2</routeTableId><tagSet /><vpcId>vpc-0abc</vpcId></item>
<item><routeSet><item><destinationCidrBlock>0.0.0.0/0</destinationCidrBlock><natGatewayId>nat-0zz9</natGatewayId><state>active</state></item></routeSet><routeTableId>rtb-0c3</routeTableId><vpcId>vpc-0abc</vpcId></item>
</routeTableSet></DescribeRouteTablesResponse>`;

  it('reads nested item sets without confusing an association with a table', () => {
    const doc = parseXml(DESCRIBE);
    expect(doc.name).toBe('DescribeRouteTablesResponse');
    const tables = xmlItems(doc, 'routeTableSet');
    expect(tables.map((t) => xmlText(t, 'routeTableId'))).toEqual(['rtb-0a1', 'rtb-0b2', 'rtb-0c3']);
  });

  it('finds each table default route, and maps targets to what the model wants', () => {
    const targets = defaultRouteTargets(parseXml(DESCRIBE));
    expect(targets.get('rtb-0a1')).toBe('nat-0b2');
    expect(targets.get('rtb-0b2')).toBeUndefined();
    // Known gateway, no default route, and a gateway somebody created themselves.
    expect(
      routesFromTargets(
        INFRA,
        ZONE,
        INFRA.rtbIds.map((id) => targets.get(id)),
      ),
    ).toEqual([1, -1, 2]);
  });

  it('decodes entities and tolerates self-closing tags', () => {
    const doc = parseXml('<a><b>x &amp; y</b><c /><d>1</d></a>');
    expect(xmlText(doc, 'b')).toBe('x & y');
    expect(xmlText(doc, 'd')).toBe('1');
  });
});
