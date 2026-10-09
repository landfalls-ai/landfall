// web-edge-demo.spec.ts: the demo story must be internally consistent, because two
// engineers and their agents will cross-check it live (log timestamps against metric
// steps, ALB counts against crash loops, regional 5xx against the rollout waves).
import {
  DemoAws,
  MIN,
  ORIGIN_HOSTS,
  REGIONS,
  REGION_PROFILE,
  RequestPacer,
  SEC,
  TIMING,
  WEB_EDGE_DEMO,
  assertSandboxEndpoint,
  buildHistory,
  canaryGateGlobal5xx,
  chunkLogEvents,
  countPoints,
  demoPaths,
  floorMinute,
  healthyHostCount,
  hostHealth,
  isRetryable,
  isThrottle,
  logEvents,
  parseControlState,
  parsePoolMax,
  previousProductionEnv,
  productionEnv,
  sampleMinute,
  sampleWorld,
  stateAt,
  tickPoints,
  withTransition,
  type DemoTimeline,
  type LogEvent,
  type MetricPoint,
} from '../src/web-edge-demo';

const ANCHOR = Date.parse('2026-09-28T18:00:20Z');
const history = buildHistory(ANCHOR, 42);
const tl = history.timeline;
const C = tl.canaryAt;
const WAVE2 = C + TIMING.story.wave2Start;
const G = WEB_EDGE_DEMO.logGroups;

const dimValue = (p: MetricPoint, name: string): string | undefined => p.dimensions.find((d) => d.Name === name)?.Value;
const seriesOf = (points: MetricPoint[], metricName: string, dim?: [string, string], namespace?: string): MetricPoint[] =>
  points
    .filter((p) => p.metricName === metricName && (!namespace || p.namespace === namespace) && (!dim || dimValue(p, dim[0]) === dim[1]))
    .sort((a, b) => a.timestamp - b.timestamp);
const valueAt = (series: MetricPoint[], minute: number): number => {
  const p = series.find((x) => x.timestamp === minute);
  if (!p) throw new Error(`no point at ${new Date(minute).toISOString()}`);
  return p.value;
};
const minutes = (from: number, to: number): number[] => {
  const out: number[] = [];
  for (let m = from; m < to; m += MIN) out.push(m);
  return out;
};
const inGroup = (logs: LogEvent[], group: string): LogEvent[] => logs.filter((l) => l.group === group);
const global5xx = seriesOf(history.points, '5xxErrorRate', ['Region', 'Global']);
const regional = (r: string): MetricPoint[] => seriesOf(history.points, '5xxErrorRate', ['Region', r]);
const healthy = seriesOf(history.points, 'HealthyHostCount');

describe('web-edge-demo history', () => {
  it('is 60 minute-aligned points per series inside [anchor-60m, anchor), few enough for one call per namespace', () => {
    expect(history.to).toBe(floorMinute(ANCHOR));
    expect(history.from).toBe(history.to - 60 * MIN);
    const bySeries = new Map<string, number>();
    const byNamespace = new Map<string, number>();
    for (const p of history.points) {
      expect(p.timestamp % MIN).toBe(0);
      expect(p.timestamp).toBeGreaterThanOrEqual(history.from);
      expect(p.timestamp).toBeLessThan(history.to);
      expect(Number.isFinite(p.value)).toBe(true);
      const key = `${p.namespace}|${p.metricName}|${p.dimensions.map((d) => `${d.Name}=${d.Value}`).join(',')}`;
      bySeries.set(key, (bySeries.get(key) ?? 0) + 1);
      byNamespace.set(p.namespace, (byNamespace.get(p.namespace) ?? 0) + 1);
    }
    for (const [key, n] of bySeries) {
      if (key.includes('DeploymentCount')) continue;
      expect([key, n]).toEqual([key, 60]);
    }
    for (const n of byNamespace.values()) expect(n).toBeLessThanOrEqual(1000);
    for (const l of history.logs) {
      expect(l.timestamp).toBeGreaterThanOrEqual(history.from);
      expect(l.timestamp).toBeLessThan(history.to);
    }
  });

  it('is deterministic for a seed and different for another seed', () => {
    const again = buildHistory(ANCHOR, 42);
    expect(again.points).toEqual(history.points);
    expect(again.logs).toEqual(history.logs);
    const other = buildHistory(ANCHOR, 7);
    expect(other.points).not.toEqual(history.points);
  });

  it('puts the canary at T-18m and the full rollout at T-12m, with deploy lines at exactly those instants', () => {
    expect(C).toBe(history.to - 18 * MIN);
    expect(WAVE2).toBe(history.to - 12 * MIN);
    const deploys = inGroup(history.logs, G.webEdgeDeploys);
    const canary = deploys.find((l) => /wave 1\/2 canary to eu-west-1/.test(l.message));
    const wave2 = deploys.find((l) => /wave 2\/2 started: all regions/.test(l.message));
    expect(canary?.timestamp).toBe(C);
    expect(canary?.message).toContain('v2.3.1');
    expect(canary?.message).toContain('s3://landfall-ctf-config/web-edge/production.env');
    expect(wave2?.timestamp).toBe(WAVE2);
    const pause = deploys.find((l) => /paused by min-healthy guard/.test(l.message));
    expect(pause?.message).toContain('healthy targets 2/6');
    expect(healthyHostCount(tl, pause!.timestamp)).toBe(2);

    const deployCounts = seriesOf(history.points, 'DeploymentCount');
    expect(deployCounts.map((p) => [p.timestamp, dimValue(p, 'Service')])).toEqual([
      [C, 'web-edge'],
      [C, 'marketing-site'],
      [WAVE2, 'web-edge'],
    ]);
  });

  it('steps HealthyHostCount 6 -> 4 -> 2 in the minute each wave lands, matching the ALB target-health lines', () => {
    for (const m of minutes(history.from, C)) expect(valueAt(healthy, m)).toBe(6);
    expect(valueAt(healthy, C)).toBeGreaterThan(4);
    expect(valueAt(healthy, C)).toBeLessThan(6);
    for (const m of minutes(C + MIN, WAVE2)) expect(valueAt(healthy, m)).toBe(4);
    expect(valueAt(healthy, WAVE2)).toBeGreaterThan(2);
    expect(valueAt(healthy, WAVE2)).toBeLessThan(4);
    for (const m of minutes(WAVE2 + MIN, history.to)) expect(valueAt(healthy, m)).toBe(2);
    const unhealthy = seriesOf(history.points, 'UnHealthyHostCount');
    for (const p of healthy) expect(valueAt(unhealthy, p.timestamp)).toBeCloseTo(6 - p.value, 5);

    const flips = inGroup(history.logs, G.alb);
    expect(flips).toHaveLength(4);
    expect(flips.map((l) => floorMinute(l.timestamp))).toEqual([C, C, WAVE2, WAVE2]);
    for (const l of flips) {
      expect(l.message).toContain('healthy -> unhealthy');
      const stated = Number(/healthy targets (\d)\/6/.exec(l.message)![1]);
      expect(healthyHostCount(tl, l.timestamp)).toBe(stated);
      expect(healthyHostCount(tl, l.timestamp - 1)).toBe(stated + 1);
    }
  });

  it('shows eu-west-1 first and worst: only it climbs during the canary, then every region after the rollout', () => {
    const firstAbove = (series: MetricPoint[], threshold: number): number => series.find((p) => p.value > threshold)!.timestamp;
    const euw = regional('eu-west-1');
    expect(firstAbove(euw, 2)).toBe(C);
    for (const r of REGIONS.filter((x) => x !== 'eu-west-1')) {
      expect(firstAbove(regional(r), 1)).toBe(WAVE2);
      for (const m of minutes(history.from, WAVE2)) expect(valueAt(regional(r), m)).toBeLessThan(0.5);
      for (const m of minutes(WAVE2 + MIN, history.to)) {
        expect(valueAt(regional(r), m)).toBeGreaterThan(3);
        expect(valueAt(euw, m)).toBeGreaterThan(valueAt(regional(r), m));
      }
    }
    for (const m of minutes(C + MIN, history.to)) expect(valueAt(euw, m)).toBeGreaterThan(10);
    for (const m of minutes(history.from, C)) expect(valueAt(global5xx, m)).toBeLessThan(0.5);
    for (const m of minutes(C + MIN, WAVE2)) expect(valueAt(global5xx, m)).toBeGreaterThan(2);
    for (const m of minutes(WAVE2 + MIN, history.to)) expect(valueAt(global5xx, m)).toBeGreaterThan(5.5);
  });

  it('keeps Global 5xx the traffic-weighted mean of the five regions', () => {
    expect(REGIONS.reduce((s, r) => s + REGION_PROFILE[r].share, 0)).toBeCloseTo(1, 10);
    for (const p of global5xx) {
      const weighted = REGIONS.reduce((s, r) => s + REGION_PROFILE[r].share * valueAt(regional(r), p.timestamp), 0);
      expect(Math.abs(p.value - weighted)).toBeLessThan(0.03);
    }
  });

  it('moves origin p99, cache hit and ALB 5xx with the fault, with a short invalidation dip at the canary', () => {
    const p99 = seriesOf(history.points, 'OriginLatencyP99');
    const cache = seriesOf(history.points, 'CacheHitRate');
    const elb5xx = seriesOf(history.points, 'HTTPCode_ELB_5XX_Count');
    const requests = seriesOf(history.points, 'RequestCount', undefined, WEB_EDGE_DEMO.namespaces.cloudfront);
    for (const m of minutes(history.from, C)) {
      expect(valueAt(p99, m)).toBeLessThan(55);
      expect(valueAt(cache, m)).toBeGreaterThan(90);
    }
    for (const m of minutes(WAVE2 + MIN, history.to)) {
      expect(valueAt(p99, m)).toBeGreaterThan(140);
      expect(valueAt(cache, m)).toBeLessThan(80);
      // most CloudFront 5xx are origin 502/503/504 counted by the ALB
      const cf5xx = (valueAt(requests, m) * valueAt(global5xx, m)) / 100;
      expect(valueAt(elb5xx, m) / cf5xx).toBeGreaterThan(0.85);
      expect(valueAt(elb5xx, m) / cf5xx).toBeLessThan(1.1);
    }
    // invalidation: 3 paths in the canary minute only, and a cache dip that refills within minutes
    const inval = seriesOf(history.points, 'InvalidationPathCount');
    expect(inval.filter((p) => p.value > 0).map((p) => [p.timestamp, p.value])).toEqual([[C, 3]]);
    expect(sampleMinute(tl, C + MIN).cacheHit).toBeLessThan(sampleMinute(tl, C + 4 * MIN).cacheHit - 1);
  });

  it('writes the canary gate value the model actually produced', () => {
    const gate = inGroup(history.logs, G.webEdgeDeploys).find((l) => /canary gate PASSED/.test(l.message))!;
    const stated = Number(/Global 5xxErrorRate ([\d.]+)%/.exec(gate.message)![1]);
    expect(stated).toBe(canaryGateGlobal5xx(tl));
    expect(stated).toBeLessThan(5);
    const bake = minutes(C + MIN, C + 5 * MIN).map((m) => valueAt(global5xx, m));
    expect(Math.abs(bake.reduce((s, v) => s + v, 0) / bake.length - stated)).toBeLessThan(0.3);
    expect(gate.timestamp).toBeLessThan(WAVE2);
  });

  it('matches crash-loop counts to crash-loop lines, minute by minute', () => {
    const checkout = inGroup(history.logs, G.checkout);
    const dbErrors = seriesOf(history.points, 'DbPoolErrors');
    for (const m of minutes(history.from, history.to)) {
      const inMinute = checkout.filter((l) => l.timestamp >= m && l.timestamp < m + MIN);
      const errorLines = inMinute.filter((l) => /^ERROR db pool: cannot acquire connection, pool size 0/.test(l.message));
      expect(valueAt(dbErrors, m)).toBe(3 * errorLines.length);
      ORIGIN_HOSTS.forEach((h) => {
        const restarts = seriesOf(history.points, 'ProcessRestarts', ['Host', h.name]);
        const fatal = inMinute.filter((l) => l.message.startsWith('FATAL') && l.message.endsWith(`host=${h.name}`));
        expect(valueAt(restarts, m)).toBe(fatal.length);
      });
    }
    const crash = checkout.filter((l) => /pool size 0/.test(l.message));
    expect(crash.length).toBeGreaterThan(20);
    expect(Math.min(...crash.map((l) => l.timestamp))).toBeGreaterThanOrEqual(C);
    const firstCrashOf = (host: string): number => Math.min(...crash.filter((l) => l.message.endsWith(`host=${host}`)).map((l) => l.timestamp));
    expect(floorMinute(firstCrashOf('web-edge-origin-1'))).toBe(C);
    expect(floorMinute(firstCrashOf('web-edge-origin-3'))).toBe(WAVE2);
    for (const h of ['web-edge-origin-5', 'web-edge-origin-6']) expect(crash.some((l) => l.message.endsWith(`host=${h}`))).toBe(false);
  });

  it('points every edge 502 at a host that is down, and eu-west-1 502s at the canary cell', () => {
    const edge = inGroup(history.logs, G.edge);
    const byIp = new Map(ORIGIN_HOSTS.map((h, i) => [h.ip, i]));
    const bad = edge.filter((l) => / 502 /.test(l.message));
    expect(bad.length).toBeGreaterThan(20);
    for (const l of bad) {
      expect(l.timestamp).toBeGreaterThanOrEqual(C);
      const host = byIp.get(/upstream=([\d.]+):/.exec(l.message)![1])!;
      expect(hostHealth(tl, host, l.timestamp)).toBeLessThan(0.5);
      if (l.message.includes('edge=eu-west-1')) expect(ORIGIN_HOSTS[host].cell).toBe('canary');
    }
    const warn = edge.find((l) => l.message.startsWith('WARN edge=eu-west-1'))!;
    expect(warn.timestamp - C).toBeLessThan(2 * MIN);
    expect(warn.message).toContain(`${ORIGIN_HOSTS[0].ip}:8080`);
    expect(warn.message).toContain(`${ORIGIN_HOSTS[1].ip}:8080`);
  });

  it('keeps the red herring coincident but separate: marketing-site deploys in the canary minute, to its own group', () => {
    const mkt = inGroup(history.logs, G.marketingDeploys);
    expect(mkt).toHaveLength(3);
    expect(floorMinute(mkt[0].timestamp)).toBe(C);
    expect(mkt[0].message).toContain('marketing-site v5.14.0');
    expect(mkt[0].message).toContain('static assets only');
    expect(mkt[1].message).toContain('invalidation I2KX9QEXAMPLE created on distribution E123ABC');
    expect(mkt[2].timestamp - C).toBeLessThan(3 * MIN);
    expect(inGroup(history.logs, G.webEdgeDeploys).some((l) => l.message.includes('marketing'))).toBe(false);
  });

  it('never writes an em dash', () => {
    for (const l of history.logs) expect(l.message).not.toMatch(/\u2014/);
    expect(productionEnv(0)).not.toMatch(/\u2014/);
  });
});

describe('web-edge-demo live mode', () => {
  const F = history.to + 5 * MIN + 7 * SEC; // not minute-aligned on purpose
  const fixed = withTransition(tl, { at: F, to: 'fixing', poolMax: 20, source: 's3' });

  it('holds fault until switched, then fixing for 3 minutes, then healthy', () => {
    expect(stateAt(tl, history.to + 60 * MIN)).toBe('fault');
    expect(stateAt(fixed, F - 1)).toBe('fault');
    expect(stateAt(fixed, F)).toBe('fixing');
    expect(stateAt(fixed, F + 179 * SEC)).toBe('fixing');
    expect(stateAt(fixed, F + 180 * SEC)).toBe('healthy');
  });

  it('recovers stepwise: healthy hosts 2 -> 6 one at a time, 5xx and p99 decay, eu-west-1 last', () => {
    const counts: number[] = [];
    const g: number[] = [];
    for (let t = F; t <= F + 200 * SEC; t += 5 * SEC) {
      counts.push(healthyHostCount(fixed, t));
      g.push(sampleWorld(fixed, t).global5xx);
    }
    expect(counts[0]).toBe(2);
    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
      expect(counts[i] - counts[i - 1]).toBeLessThanOrEqual(1);
      expect(g[i]).toBeLessThanOrEqual(g[i - 1] + 1e-9);
    }
    expect(new Set(counts)).toEqual(new Set([2, 3, 4, 5, 6]));
    const firstSix = F + counts.indexOf(6) * 5 * SEC;
    expect(firstSix - F).toBeGreaterThanOrEqual(2 * MIN);
    expect(firstSix - F).toBeLessThan(TIMING.fixDurationMs);
    expect(g[0]).toBeGreaterThan(5.5);
    const done = sampleWorld(fixed, F + 180 * SEC);
    expect(done.global5xx).toBeLessThan(0.3);
    expect(done.originP99Ms).toBeLessThan(55);
    const recoveredAt = (r: 'eu-west-1' | 'us-east-1'): number => {
      for (let t = F; ; t += SEC) if (sampleWorld(fixed, t).regional5xx[r] < 0.5) return t;
    };
    expect(recoveredAt('us-east-1')).toBeLessThan(recoveredAt('eu-west-1'));
  });

  it('logs the fix: config change, one restart line per host with the new pool size, no pool errors after', () => {
    const logs = logEvents(fixed, F - MIN, F + 4 * MIN);
    const change = logs.find((l) => l.group === G.webEdgeDeploys && l.message.startsWith('config change detected'))!;
    expect(change.timestamp).toBe(F);
    expect(change.message).toContain('DB_POOL_MAX=20');
    const restarts = logs.filter((l) => l.message.includes('checkout restarted with DB_POOL_MAX=20'));
    expect(restarts).toHaveLength(4);
    expect(restarts[0].timestamp - F).toBeLessThanOrEqual(10 * SEC);
    expect(logs.filter((l) => l.timestamp >= F && /pool size 0/.test(l.message))).toEqual([]);
    const complete = logs.find((l) => l.message.startsWith('recovery complete'))!;
    expect(complete.timestamp).toBe(F + TIMING.fixDurationMs);
    expect(complete.message).toContain('healthy targets 6/6');
    expect(countPoints(fixed, floorMinute(F) + 2 * MIN).find((p) => p.metricName === 'DbPoolErrors')!.value).toBe(0);
  });

  it('uses the pool size the person actually uploaded', () => {
    const custom = withTransition(tl, { at: F, to: 'fixing', poolMax: 25, source: 's3' });
    const logs = logEvents(custom, F, F + 4 * MIN);
    expect(logs.filter((l) => l.message.includes('checkout restarted with DB_POOL_MAX=25'))).toHaveLength(4);
  });

  it('produces the same lines tick by tick as in one window', () => {
    const from = F - 2 * MIN;
    const to = F + 5 * MIN;
    const oneShot = logEvents(fixed, from, to);
    const ticked: LogEvent[] = [];
    for (let t = from; t < to; t += 15 * SEC) ticked.push(...logEvents(fixed, t, Math.min(to, t + 15 * SEC)));
    expect(ticked).toEqual(oneShot);
  });

  it('can be forced healthy, and broken again with a config change line', () => {
    const H = F + 20 * SEC;
    const forced = withTransition(fixed, { at: H, to: 'healthy', source: 'control-file' });
    expect(stateAt(forced, H)).toBe('healthy');
    expect(healthyHostCount(forced, H + 31 * SEC)).toBe(6);
    const R = H + 10 * MIN;
    const broken = withTransition(forced, { at: R, to: 'fault', source: 'control-file' });
    expect(stateAt(broken, R)).toBe('fault');
    expect(healthyHostCount(broken, R + 45 * SEC)).toBe(2);
    const line = logEvents(broken, R, R + MIN).find((l) => l.group === G.webEdgeDeploys)!;
    expect(line.timestamp).toBe(R);
    expect(line.message).toContain('DB_POOL_MAX=0');
    expect(() => withTransition(broken, { at: R - 1, to: 'fixing', source: 'signal' })).toThrow();
  });

  it('emits every gauge on a tick and every count once per closed minute', () => {
    const t = F + 12_345;
    const gauges = tickPoints(fixed, t);
    expect(gauges).toHaveLength(12);
    for (const p of gauges) expect(p.timestamp).toBe(t);
    const counts = countPoints(fixed, floorMinute(t));
    expect(counts.map((p) => p.metricName).sort()).toEqual(
      ['DbPoolErrors', 'HTTPCode_ELB_5XX_Count', 'InvalidationPathCount', 'RequestCount', 'RequestCount', ...ORIGIN_HOSTS.map(() => 'ProcessRestarts')].sort(),
    );
    for (const p of counts) expect(p.timestamp).toBe(floorMinute(t));
  });
});

describe('web-edge-demo config and control parsing', () => {
  it('reads DB_POOL_MAX the way the checkout process would', () => {
    expect(parsePoolMax(productionEnv(0))).toBe(0);
    expect(parsePoolMax(productionEnv(20))).toBe(20);
    expect(parsePoolMax(previousProductionEnv())).toBe(20);
    expect(parsePoolMax('export DB_POOL_MAX="25"\n')).toBe(25);
    expect(parsePoolMax('DB_POOL_MAX=0\nDB_POOL_MAX = 30   # raised\n')).toBe(30);
    expect(parsePoolMax('# DB_POOL_MAX=20\nORIGIN_POOL=x\n')).toBeUndefined();
  });

  it('parses the control file and derives the sidecar paths', () => {
    expect(parseControlState(' Fixing\n')).toBe('fixing');
    expect(parseControlState('healthy')).toBe('healthy');
    expect(parseControlState('broken')).toBeUndefined();
    expect(demoPaths({})).toEqual({
      control: '/tmp/web-edge-demo.state',
      seed: '/tmp/web-edge-demo.seed.json',
      live: '/tmp/web-edge-demo.live.json',
    });
  });
});

describe('web-edge-demo AWS pacing', () => {
  it('classifies throttling and transient failures', () => {
    expect(isThrottle({ $metadata: { httpStatusCode: 429 } })).toBe(true);
    expect(isThrottle({ name: 'ThrottlingException' })).toBe(true);
    expect(isThrottle({ message: '429 Too Many Requests' })).toBe(true);
    expect(isRetryable({ $metadata: { httpStatusCode: 503 } })).toBe(true);
    expect(isRetryable({ code: 'ECONNRESET' })).toBe(true);
    expect(isRetryable({ name: 'ValidationError', $metadata: { httpStatusCode: 400 } })).toBe(false);
  });

  it('never lets more than maxPerWindow requests into a window, and spaces them', async () => {
    let now = 0;
    const waits: number[] = [];
    const pacer = new RequestPacer({ maxPerWindow: 3, windowMs: 10_000, minGapMs: 250 }, () => now, async (ms) => {
      waits.push(ms);
      now += ms;
    });
    const sentAt: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      await pacer.acquire();
      sentAt.push(now);
    }
    for (let i = 1; i < sentAt.length; i += 1) expect(sentAt[i] - sentAt[i - 1]).toBeGreaterThanOrEqual(250);
    for (const t of sentAt) expect(sentAt.filter((x) => x > t - 10_000 && x <= t).length).toBeLessThanOrEqual(3);
  });

  it('retries a throttled call with backoff and counts every attempt', async () => {
    let now = 1_000_000;
    const slept: number[] = [];
    const aws = new DemoAws(
      { endpoint: 'http://localhost:4566', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' },
      { maxPerWindow: 8, windowMs: 10_000, minGapMs: 0, maxAttempts: 4, baseBackoffMs: 1_000, maxBackoffMs: 8_000, metricBatch: 1000 },
      () => undefined,
      async (ms) => {
        slept.push(ms);
        now += ms;
      },
      () => now,
    );
    let calls = 0;
    const value = await aws.call('PutMetricData', async () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error('Too Many Requests'), { $metadata: { httpStatusCode: 429 } });
      return 'ok';
    });
    expect(value).toBe('ok');
    expect(aws.ledger.total).toBe(3);
    expect(aws.ledger.throttled).toBe(2);
    expect(slept.filter((ms) => ms >= 1_000).length).toBeGreaterThanOrEqual(2);
    await expect(aws.call('PutMetricData', async () => Promise.reject(Object.assign(new Error('bad'), { name: 'ValidationError' })))).rejects.toThrow('bad');
    expect(aws.ledger.failed).toBe(1);
    aws.destroy();
  });

  it('refuses real AWS endpoints', () => {
    expect(() => assertSandboxEndpoint('https://monitoring.us-east-1.amazonaws.com')).toThrow(/real AWS/);
    expect(() => assertSandboxEndpoint('https://sandbox-dev.landfalls.ai')).not.toThrow();
  });

  it('chunks log events under the PutLogEvents limits', () => {
    const events = Array.from({ length: 25 }, (_, i) => ({ timestamp: i, message: 'x'.repeat(10) }));
    expect(chunkLogEvents(events, 10).map((c) => c.length)).toEqual([10, 10, 5]);
    expect(chunkLogEvents(events)).toHaveLength(1);
  });
});

// Keep the type import honest (the timeline type is part of the public surface).
const _typed: DemoTimeline = tl;
void _typed;
