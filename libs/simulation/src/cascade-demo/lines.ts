// cascade-demo log lines: every line is derived from the same simulation the
// metrics come from, so a log timestamp and a chart step cannot disagree.
//
// Three kinds of line:
//   story     dated changes and announcements (the nine-day-old release, the
//             three-day-old NAT consolidation, the inventory deploy, AWS Health,
//             config rollouts, the drift run)
//   derived   host restarts and ALB target flips the simulation performed
//   sampled   a few lines per 20 s slot per service, whose content follows the
//             sample at that instant
//
// The NAT gateway itself has no log anywhere. That is deliberate: it is how the
// real thing behaves, and it is why the network half of the story is found in
// metrics and in the route tables.

import {
  ACQUIRER,
  CHANGES,
  DB,
  envUriOf,
  HOSTS,
  HOST_COUNT,
  MIN,
  NETWORK,
  QUEUE,
  REGIONS,
  REGION_PROFILE,
  SEC,
  DAY,
  HOUR,
  ZONES,
  ZONE_COUNT,
  BAD_CONFIG,
  PREVIOUS_CONFIG,
  describeConfig,
  inventoryTask,
  logTarget,
  paymentsTask,
  taskIp,
  workerTask,
  type AppConfig,
  type CascadeLogStream,
} from './refs';
import {
  TIMING,
  flipsUntil,
  floorMinute,
  historyPoints,
  restartsUntil,
  sampleAt,
  unitHash,
  type CascadeTimeline,
  type MetricPoint,
  type Sample,
} from './model';

export interface LogEvent {
  group: string;
  stream: string;
  timestamp: number;
  message: string;
}

function ev(which: CascadeLogStream, timestamp: number, message: string): LogEvent {
  return { ...logTarget(which), timestamp, message };
}

const byTime = (a: LogEvent, b: LogEvent): number => a.timestamp - b.timestamp;
const hex = (seed: number, ...parts: Array<string | number>): string => Math.floor(unitHash(seed, 'hex', ...parts) * 0xffffffff).toString(16).padStart(8, '0');
const orderId = (seed: number, ...parts: Array<string | number>): string => `ord-${48_000 + Math.floor(unitHash(seed, 'order', ...parts) * 9_000)}`;
const pick = <T>(xs: readonly T[], u: number): T => xs[Math.min(xs.length - 1, Math.floor(u * xs.length))];

function natLabel(tl: CascadeTimeline, nat: number): string {
  if (nat < 0) return 'none';
  const id = tl.infra.natIds[nat];
  const name = NETWORK.natNames[nat];
  return id === name ? name : `${id} (${name})`;
}

function rtbLabel(tl: CascadeTimeline, zone: number): string {
  const id = tl.infra.rtbIds[zone];
  const name = NETWORK.rtbNames[zone];
  return id === name ? name : `${id} (${name})`;
}

// ── Story lines ──────────────────────────────────────────────────────────────

/** Lines dated before the seeded hour: the two old changes the incident is built on. */
function oldLines(tl: CascadeTimeline): LogEvent[] {
  const out: LogEvent[] = [];
  const W = CHANGES.webEdge;
  const release = tl.anchorMs - W.agoMs;
  out.push(
    ev(
      'webEdgeDeploys',
      release,
      `deploy started service=web-edge version=${W.version} previous=${W.previous} change=${W.change} strategy=rolling title="resilience tuning for month-end acquirer slowness" by=release-bot`,
    ),
    ev(
      'webEdgeDeploys',
      release + 4 * SEC,
      `config ${envUriOf(tl.infra)} updated by ${W.change}: PAYMENTS_TIMEOUT_MS ${PREVIOUS_CONFIG.timeoutMs} -> ${BAD_CONFIG.timeoutMs}, PAYMENTS_MAX_RETRIES ${PREVIOUS_CONFIG.retries} -> ${BAD_CONFIG.retries}`,
    ),
  );
  HOSTS.forEach((h, i) => {
    const at = release + 30 * SEC + i * 40 * SEC;
    out.push(
      ev('checkout', at, `INFO checkout ${W.version} starting host=${h.name} az=${ZONES[h.zone]} pid=${4000 + Math.floor(unitHash(tl.seed, 'pid', i) * 5000)} config=${envUriOf(tl.infra)} ${describeConfig(BAD_CONFIG)}`),
    );
  });
  out.push(ev('webEdgeDeploys', release + 5 * MIN, `deploy complete service=web-edge version=${W.version} change=${W.change} hosts=${HOST_COUNT}/${HOST_COUNT} healthy`));

  const N = CHANGES.network;
  const consolidated = tl.anchorMs - N.agoMs;
  const target = natLabel(tl, tl.zone);
  out.push(ev('network', consolidated, `${N.change} "NAT consolidation (cost)" terraform apply started pipeline="${N.pipeline}" approved_by=platform-lead`));
  let k = 1;
  for (let z = 0; z < ZONE_COUNT; z += 1) {
    if (z === tl.zone) continue;
    out.push(ev('network', consolidated + k * 6 * SEC, `${N.change} aws_route.private_default: ${rtbLabel(tl, z)} 0.0.0.0/0 ${natLabel(tl, z)} -> ${target}`));
    k += 1;
  }
  const idle = Array.from({ length: ZONE_COUNT }, (_, z) => z)
    .filter((z) => z !== tl.zone)
    .map((z) => natLabel(tl, z))
    .join(' and ');
  out.push(
    ev(
      'network',
      consolidated + 30 * SEC,
      `${N.change} apply complete: 2 changed. All private subnets now route 0.0.0.0/0 through ${target} in ${ZONES[tl.zone]}. ${idle} are kept running and idle, pending decommission in 14 days (${N.ticket}); their elastic IPs stay on the card acquirer's allowlist until then.`,
    ),
  );
  // The nightly drift check has found nothing since.
  for (let d = 2; d >= 0; d -= 1) {
    const at = tl.anchorMs - d * DAY - 7 * HOUR - 12 * MIN;
    if (at <= consolidated) continue;
    out.push(ev('network', at, `${CHANGES.drift.pipeline} #${481 - d} drift check: no changes. Infrastructure matches the configuration.`));
  }
  return out;
}

function deployLines(at: number): LogEvent[] {
  const I = CHANGES.inventory;
  const D = TIMING.deploy;
  const out: LogEvent[] = [
    ev('inventoryDeploys', at + D.start, `deploy started service=inventory version=${I.version} previous=${I.previous} change=${I.change} strategy=rolling title="stock reservation: batch size 50 -> 200" by=release-bot`),
  ];
  D.wave.forEach((offset, z) => {
    out.push(ev('inventoryDeploys', at + offset, `rollout ${z + 1}/${ZONE_COUNT} service=inventory version=${I.version} task=${inventoryTask(z)} healthy`));
    out.push(ev('inventory', at + offset - 3 * SEC, `INFO inventory ${I.version} starting task=${inventoryTask(z)} az=${ZONES[z]} db=${DB.id} pool=10`));
  });
  out.push(ev('inventoryDeploys', at + D.done, `deploy complete service=inventory version=${I.version} change=${I.change} tasks=${ZONE_COUNT}/${ZONE_COUNT} healthy error_rate=0.3%`));
  return out;
}

function healthLines(tl: CascadeTimeline, on: number, off: number | undefined): LogEvent[] {
  const zoneId = tl.infra.zoneIds[tl.zone];
  const id = `AWS_VPC_OPERATIONAL_ISSUE_${hex(tl.seed, 'health').toUpperCase()}`;
  const out: LogEvent[] = [];
  const open = on + TIMING.healthOpenMs;
  if (off === undefined || open < off) {
    out.push(
      ev(
        'health',
        open,
        `AWS Health event=${id} service=VPC region=us-east-1 status=open category=issue: We are investigating increased packet loss and connection errors for NAT Gateways in a single Availability Zone (${zoneId}) in the US-EAST-1 Region.`,
      ),
    );
  }
  const update = on + TIMING.healthUpdateMs;
  if (off === undefined || update < off) {
    out.push(
      ev(
        'health',
        update,
        `AWS Health event=${id} service=VPC region=us-east-1 status=open category=issue: We continue to work toward mitigation of the NAT Gateway connectivity issue in ${zoneId}. Other Availability Zones are not affected. Customers who can shift traffic away from the affected Availability Zone may do so.`,
      ),
    );
  }
  if (off !== undefined) {
    out.push(
      ev(
        'health',
        off + TIMING.healthResolvedMs,
        `AWS Health event=${id} service=VPC region=us-east-1 status=closed category=issue: The NAT Gateway connectivity issue in ${zoneId} has been resolved and the service is operating normally.`,
      ),
    );
  }
  return out;
}

function configLines(tl: CascadeTimeline, at: number, from: AppConfig, to: AppConfig): LogEvent[] {
  const changes: string[] = [];
  if (from.timeoutMs !== to.timeoutMs) changes.push(`PAYMENTS_TIMEOUT_MS ${from.timeoutMs} -> ${to.timeoutMs}`);
  if (from.retries !== to.retries) changes.push(`PAYMENTS_MAX_RETRIES ${from.retries} -> ${to.retries}`);
  if (from.shed !== to.shed) changes.push(`LOAD_SHED_MAX_INFLIGHT ${from.shed} -> ${to.shed}`);
  if (from.poolMax !== to.poolMax) changes.push(`DB_POOL_MAX ${from.poolMax} -> ${to.poolMax}`);
  return [
    ev('webEdgeDeploys', at + 2 * SEC, `config watcher: ${envUriOf(tl.infra)} changed (${changes.join(', ') || 'no tracked key changed'}) etag=${hex(tl.seed, 'etag', at)}`),
    ev('webEdgeDeploys', at + 5 * SEC, `rolling restart started service=web-edge version=${CHANGES.webEdge.version} reason=config-change hosts=${HOST_COUNT} one host every ${TIMING.restartGapMs / SEC}s`),
  ];
}

function driftLines(tl: CascadeTimeline, at: number, run: number): LogEvent[] {
  const target = natLabel(tl, tl.zone);
  const out: LogEvent[] = [
    ev('network', at, `${CHANGES.drift.pipeline} #${run} drift check: 3 resources differ from the configuration (changed outside terraform). Applying scheduled drift correction.`),
  ];
  for (let z = 0; z < ZONE_COUNT; z += 1) {
    out.push(ev('network', at + (z + 1) * 3 * SEC, `${CHANGES.drift.pipeline} #${run} aws_route.private_default: ${rtbLabel(tl, z)} 0.0.0.0/0 -> ${target} (as configured by ${CHANGES.network.change})`));
  }
  out.push(ev('network', at + 14 * SEC, `${CHANGES.drift.pipeline} #${run} apply complete: 3 changed. Infrastructure matches the configuration.`));
  return out;
}

const storyCache = new WeakMap<CascadeTimeline, LogEvent[]>();

/** The dated lines every event implies. Independent of the simulation. */
export function storyLines(tl: CascadeTimeline): LogEvent[] {
  const cached = storyCache.get(tl);
  if (cached) return cached;
  const out: LogEvent[] = [...oldLines(tl)];
  let config: AppConfig = BAD_CONFIG;
  let faultOn: number | undefined;
  for (const e of tl.events) {
    if (e.kind === 'deploy') out.push(...deployLines(e.at));
    else if (e.kind === 'drift') out.push(...driftLines(tl, e.at, e.run));
    else if (e.kind === 'config') {
      out.push(...configLines(tl, e.at, config, e.config));
      config = e.config;
    } else if (e.kind === 'fault') {
      if (e.on && faultOn === undefined) faultOn = e.at;
      else if (!e.on && faultOn !== undefined) {
        out.push(...healthLines(tl, faultOn, e.at));
        faultOn = undefined;
      }
    }
  }
  if (faultOn !== undefined) out.push(...healthLines(tl, faultOn, undefined));
  out.sort(byTime);
  storyCache.set(tl, out);
  return out;
}

// ── Derived lines: restarts and target flips ─────────────────────────────────

function derivedLines(tl: CascadeTimeline, to: number): LogEvent[] {
  const out: LogEvent[] = [];
  const restarts = restartsUntil(tl, to);
  for (const r of restarts) {
    const h = HOSTS[r.host];
    out.push(ev('checkout', r.at - 1 * SEC, `INFO checkout ${CHANGES.webEdge.version} host=${h.name} shutting down for config reload (draining in-flight requests)`));
    out.push(
      ev(
        'checkout',
        r.at + 8 * SEC,
        `INFO checkout ${CHANGES.webEdge.version} starting host=${h.name} az=${ZONES[h.zone]} pid=${4000 + Math.floor(unitHash(tl.seed, 'pid', r.host, r.at) * 5000)} config=${envUriOf(tl.infra)} ${describeConfig(r.config)}`,
      ),
    );
    out.push(ev('webEdgeDeploys', r.at + 14 * SEC, `rolling restart host=${h.name} restarted with ${describeConfig(r.config)}`));
  }
  // A rollout is complete when the last host of a run of restarts is back.
  for (let i = 0; i < restarts.length; i += 1) {
    const next = restarts[i + 1];
    if (restarts[i].host === HOST_COUNT - 1 && (!next || next.at - restarts[i].at > TIMING.restartGapMs)) {
      out.push(ev('webEdgeDeploys', restarts[i].at + 25 * SEC, `rolling restart complete service=web-edge hosts=${HOST_COUNT}/${HOST_COUNT} on the new config`));
    }
  }
  for (const f of flipsUntil(tl, to)) {
    const h = HOSTS[f.host];
    const target = `target=${h.ip}:8080 (${h.name}, ${ZONES[h.zone]}) targetgroup=web-edge-origin`;
    if (f.healthy) out.push(ev('alb', f.at, `target healthy: ${target} health check /healthz 200 (2 consecutive)`));
    else if (f.reason === 'restart') out.push(ev('alb', f.at, `target draining: ${target} connection refused on /healthz (process restarting)`));
    else out.push(ev('alb', f.at, `target unhealthy: ${target} health check /healthz timed out after 2s (2 consecutive)`));
  }
  return out;
}

// ── Sampled lines ────────────────────────────────────────────────────────────

const SLOTS_MS = [5 * SEC, 25 * SEC, 45 * SEC] as const;

function checkoutSlot(tl: CascadeTimeline, s: Sample, t: number, slot: number): LogEvent[] {
  const out: LogEvent[] = [];
  const version = CHANGES.webEdge.version;
  for (let k = 0; k < 2; k += 1) {
    const i = Math.floor(unitHash(tl.seed, 'co-host', t, k) * HOST_COUNT) % HOST_COUNT;
    if (s.hostDown[i]) continue;
    const h = HOSTS[i];
    const at = t + k * 700 + Math.floor(unitHash(tl.seed, 'co-ms', t, k) * 400);
    const who = `checkout ${version} host=${h.name} az=${ZONES[h.zone]}`;
    const trace = `trace=${hex(tl.seed, 'co', t, k)}`;
    const guarded = s.hostGuard[i] > 0.5;
    const poolMax = Math.round(s.poolMax[i]);
    if (!guarded && s.hostS[i] > 0.5) {
      if (k === 0) {
        const waiting = 120 + Math.floor(unitHash(tl.seed, 'waiting', t) * 160);
        out.push(ev('checkout', at, `ERROR ${who} POST /api/checkout 503 db pool: timeout acquiring connection after 5000ms (in_use=${poolMax} idle=0 waiting=${waiting}) ${trace}`));
      } else if (s.payFail > 0.05) {
        const attempt = 1 + Math.floor(unitHash(tl.seed, 'attempt', t) * 3);
        out.push(
          ev('checkout', at, `WARN ${who} payments call timed out after ${BAD_CONFIG.timeoutMs}ms (attempt ${attempt}/${BAD_CONFIG.retries}) order=${orderId(tl.seed, t, k)} upstream=payments.internal:8443 db_connection=held ${trace}`),
        );
      } else {
        const queued = 3_000 + Math.floor(unitHash(tl.seed, 'queued', t) * 6_000);
        out.push(ev('checkout', at, `WARN ${who} POST /api/checkout queued ${queued}ms for a worker thread (busy=200/200); client retry storm: ${s.retryMult.toFixed(1)}x normal request rate ${trace}`));
      }
    } else if (guarded && s.payFail > 0.05 && k === 0) {
      const cfg = tl.events.filter((e) => e.kind === 'config' && e.at <= t).slice(-1)[0];
      const c = cfg && cfg.kind === 'config' ? cfg.config : BAD_CONFIG;
      const how = c.shed > 0 && !(c.timeoutMs <= 3_000 && c.retries <= 1) ? `shed: inflight ${c.shed}/${c.shed}, returned 503 retry-after=2` : `payments call failed after ${c.timeoutMs}ms (attempt 1/${Math.max(1, c.retries)}); returned 502 payment_unavailable`;
      out.push(ev('checkout', at, `WARN ${who} POST /api/checkout/pay ${how} order=${orderId(tl.seed, t, k)} ${trace}`));
    }
  }
  if (slot === 2) {
    const sick = s.hostHealthy.map((ok, i) => (ok < 0.5 && !s.hostDown[i] ? i : -1)).filter((i) => i >= 0);
    if (sick.length > 0) {
      const i = pick(sick, unitHash(tl.seed, 'hz', t));
      const h = HOSTS[i];
      out.push(ev('checkout', t + 1_900, `WARN checkout ${version} host=${h.name} az=${ZONES[h.zone]} GET /healthz 503 db ping timed out after 2000ms (pool in_use=${Math.round(s.poolMax[i])}/${Math.round(s.poolMax[i])})`));
    }
  }
  return out;
}

function paymentsSlot(tl: CascadeTimeline, s: Sample, t: number): LogEvent[] {
  const out: LogEvent[] = [];
  const anyFailing = s.egressFail.some((x) => x > 0.1);
  for (let z = 0; z < ZONE_COUNT; z += 1) {
    const u = unitHash(tl.seed, 'pay', t, z);
    const at = t + 300 + z * 450;
    const who = `payments task=${paymentsTask(z)} az=${ZONES[z]}`;
    if (s.egressFail[z] > 0.1) {
      if (u < 0.75) {
        out.push(
          ev('payments', at, `ERROR ${who} authorize order=${orderId(tl.seed, t, z)} failed: connect ETIMEDOUT ${ACQUIRER.ip}:${ACQUIRER.port} (${ACQUIRER.host}) after 10000ms attempt=3/3 src=${taskIp(z, 41)}`),
        );
      }
    } else if (anyFailing && u < 0.35) {
      out.push(ev('payments', at, `INFO ${who} authorize order=${orderId(tl.seed, t, z)} approved in ${170 + Math.floor(u * 200)}ms src=${taskIp(z, 41)}`));
    }
  }
  return out;
}

function inventorySlot(tl: CascadeTimeline, s: Sample, t: number): LogEvent[] {
  if (s.starve <= 0.3) return [];
  const out: LogEvent[] = [];
  const n = s.starve > 0.8 ? 2 : 1;
  for (let k = 0; k < n; k += 1) {
    const z = Math.floor(unitHash(tl.seed, 'inv-z', t, k) * ZONE_COUNT) % ZONE_COUNT;
    const sku = 40_000 + Math.floor(unitHash(tl.seed, 'sku', t, k) * 9_000);
    const what = k === 0 ? 'pg: sorry, too many clients already' : 'could not obtain a database connection within 3000ms';
    out.push(ev('inventory', t + 900 + k * 800, `ERROR inventory ${CHANGES.inventory.version} task=${inventoryTask(z)} az=${ZONES[z]} GET /api/stock/sku-${sku} 500 ${what} trace=${hex(tl.seed, 'inv', t, k)}`));
  }
  return out;
}

function workerSlot(tl: CascadeTimeline, s: Sample, t: number): LogEvent[] {
  if (s.starve <= 0.5) return [];
  const z = Math.floor(unitHash(tl.seed, 'wk-z', t) * ZONE_COUNT) % ZONE_COUNT;
  const who = `orders-worker task=${workerTask(z)} az=${ZONES[z]}`;
  const out: LogEvent[] = [
    ev(
      'worker',
      t + 1_200,
      `ERROR ${who} order=${orderId(tl.seed, 'w', t)} could not obtain a database connection within 5000ms; message returned to ${QUEUE.main} (receive ${1 + Math.floor(unitHash(tl.seed, 'rc', t) * 2)}/${QUEUE.maxReceives})`,
    ),
  ];
  if (s.dlqPerMin > 0) {
    out.push(ev('worker', t + 2_100, `WARN ${who} order=${orderId(tl.seed, 'dlq', t)} moved to ${QUEUE.dlq} after ${QUEUE.maxReceives} receives; customer was charged, order is not confirmed`));
  }
  return out;
}

function rdsSlot(tl: CascadeTimeline, s: Sample, t: number): LogEvent[] {
  if (s.starve <= 0.3) return [];
  const stamp = new Date(t + 600).toISOString().replace('T', ' ').slice(0, 19);
  const z = Math.floor(unitHash(tl.seed, 'rds-z', t) * ZONE_COUNT) % ZONE_COUNT;
  const inventory = unitHash(tl.seed, 'rds-who', t) < 0.6;
  const user = inventory ? 'inventory' : 'orders_worker';
  const ip = taskIp(z, inventory ? 52 : 63);
  const msg = unitHash(tl.seed, 'rds-msg', t) < 0.5 ? 'sorry, too many clients already' : 'remaining connection slots are reserved for non-replication superuser connections';
  return [ev('rds', t + 600, `${stamp} UTC:${ip}(${40_000 + Math.floor(unitHash(tl.seed, 'port', t) * 20_000)}):${user}@checkout:[${2_000 + Math.floor(unitHash(tl.seed, 'rpid', t) * 30_000)}]:FATAL:  ${msg}`)];
}

function edgeSlot(tl: CascadeTimeline, s: Sample, t: number): LogEvent[] {
  const out: LogEvent[] = [];
  REGIONS.forEach((r, ri) => {
    if (unitHash(tl.seed, 'edge', t, r) >= s.regional5xx[ri] / 130) return;
    const profile = REGION_PROFILE[r];
    const host = pick(HOSTS, unitHash(tl.seed, 'edge-host', t, r));
    const u = unitHash(tl.seed, 'edge-kind', t, r);
    const where = `edge=${r} pop=${profile.pop} upstream=${host.ip}:8080`;
    let msg: string;
    if (s.pressure > 0.4) {
      msg =
        u < 0.6 || s.starve < 0.3
          ? `CloudFront origin 504 Gateway Timeout method=POST path=/api/checkout ${where} time_taken=${(10 + u * 0.01).toFixed(3)}s detail=OriginReadTimeout region=${r}`
          : `CloudFront origin 503 Service Unavailable method=GET path=/api/stock ${where} time_taken=${(3 + u * 0.2).toFixed(3)}s detail=OriginError region=${r}`;
    } else {
      msg = `CloudFront origin 502 Bad Gateway method=POST path=/api/checkout/pay ${where} time_taken=${(2 + u * 0.05).toFixed(3)}s detail=OriginError region=${r}`;
    }
    out.push(ev('edge', t + 150 + ri * 90, msg));
  });
  return out;
}

/** Once a minute: the database monitor's session summary (every 5 minutes while healthy). */
function monitorLines(tl: CascadeTimeline, minute: number): LogEvent[] {
  const t = minute + 30 * SEC;
  const s = sampleAt(tl, t);
  const out: LogEvent[] = [];
  const quiet = s.pressure < 0.2 && s.starve < 0.1;
  const fifth = (minute / MIN) % 5 === 0;
  if (!quiet || fifth) {
    const total = Math.round(s.dbConnections);
    const idle = Math.round(s.idleInTransaction);
    const active = Math.max(3, Math.round(14 * s.load * (1 - 0.6 * s.pressure)));
    const oldest = s.pressure > 0.4 ? (BAD_CONFIG.timeoutMs / 1000 - 0.3 + unitHash(tl.seed, 'oldest', minute)).toFixed(1) : (0.1 + 0.3 * unitHash(tl.seed, 'oldest', minute)).toFixed(1);
    out.push(
      ev(
        'rds',
        t,
        `db-monitor instance=${DB.id} sessions total=${total} max=${DB.maxConnections} active=${active} idle_in_transaction=${idle} (application=checkout) oldest_transaction_age=${oldest}s cpu=${s.rdsCpu.toFixed(0)}% write_latency=4ms`,
      ),
    );
  }
  if (quiet && fifth) {
    const i = Math.floor(minute / (5 * MIN)) % HOST_COUNT;
    const h = HOSTS[i];
    const z = Math.floor(minute / (5 * MIN)) % ZONE_COUNT;
    out.push(ev('checkout', t + 2 * SEC, `INFO checkout ${CHANGES.webEdge.version} host=${h.name} az=${ZONES[h.zone]} status ok p99=${Math.round(140 * Math.sqrt(s.load))}ms db_pool in_use=${Math.round(s.poolInUse[i])}/${Math.round(s.poolMax[i])} payments_p99=${Math.round(s.paymentsCallP99Ms)}ms`));
    if (s.egressFail[z] < 0.1) {
      out.push(ev('payments', t + 4 * SEC, `INFO payments task=${paymentsTask(z)} az=${ZONES[z]} window=5m authorized=${Math.round(100 * s.load)} acquirer_p99=${Math.round(s.acquirerP99Ms[z])}ms errors=0`));
    }
    out.push(ev('inventory', t + 6 * SEC, `INFO inventory task=${inventoryTask(z)} az=${ZONES[z]} status ok p99=${Math.round(s.inventoryP99Ms)}ms db_pool in_use=4/10`));
  }
  if (s.starve < 0.2 && (s.backlog > 20 || fifth)) {
    const z = Math.floor(minute / MIN) % ZONE_COUNT;
    out.push(ev('worker', t + 8 * SEC, `INFO orders-worker task=${workerTask(z)} az=${ZONES[z]} processed=${Math.round(s.processedPerMin)} in the last 60s backlog=${Math.round(s.backlog)} dead_lettered=${Math.round(s.dlq)}`));
  }
  return out;
}

function sampledLines(tl: CascadeTimeline, minute: number): LogEvent[] {
  const out: LogEvent[] = [...monitorLines(tl, minute)];
  SLOTS_MS.forEach((offset, slot) => {
    const t = minute + offset;
    const s = sampleAt(tl, t);
    out.push(...checkoutSlot(tl, s, t, slot), ...paymentsSlot(tl, s, t), ...inventorySlot(tl, s, t), ...workerSlot(tl, s, t), ...rdsSlot(tl, s, t), ...edgeSlot(tl, s, t));
  });
  return out;
}

/** Every log line with a timestamp in [from, to), sorted. Windows compose: [a,b) + [b,c) = [a,c). */
export function logEvents(tl: CascadeTimeline, from: number, to: number): LogEvent[] {
  if (to <= from) return [];
  const inWindow = (e: LogEvent): boolean => e.timestamp >= from && e.timestamp < to;
  const out: LogEvent[] = storyLines(tl).filter(inWindow);
  if (to > tl.startAt) {
    // Derived and sampled lines can be stamped a few seconds after the step that
    // caused them, so look a little past each edge and filter on the timestamp.
    out.push(...derivedLines(tl, to).filter(inWindow));
    for (let m = Math.max(tl.startAt, floorMinute(from)); m < to; m += MIN) out.push(...sampledLines(tl, m).filter(inWindow));
  }
  return out.sort(byTime);
}

// ── Seeded history ───────────────────────────────────────────────────────────

export interface CascadeHistory {
  from: number;
  to: number;
  points: MetricPoint[];
  /** The hour of history plus the two old changes, dated days before it. */
  logs: LogEvent[];
}

/** What `seed` writes for a fresh timeline: 60 per-minute points per series and every line so far. */
export function buildHistory(tl: CascadeTimeline): CascadeHistory {
  const oldest = tl.anchorMs - CHANGES.webEdge.agoMs - HOUR;
  return { from: tl.startAt, to: tl.anchorMs, points: historyPoints(tl, tl.startAt, tl.anchorMs), logs: logEvents(tl, oldest, tl.anchorMs) };
}

/** The routes a healthy, unconsolidated network would have: each zone through its own NAT gateway. */
export function independentRoutes(): number[] {
  return Array.from({ length: ZONE_COUNT }, (_, z) => z);
}

