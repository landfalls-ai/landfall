// Demo scenario "Everything is red at once": the egress cascade (cascade-demo's
// model, played by a team).
//
// The run starts already broken: the network event began seven minutes before the
// room opens, so the alert has fired, the database is at its ceiling, and AWS
// Health speaks about two minutes in. Two real fixes, in any order: the private
// route tables (EC2, or a JSON object in S3 on a sandbox without EC2) and the
// checkout config file. See demos/live-session/SCENARIO.md for the full story.

import { FRESH_COUNTERS, stepAlerts, type AlertCounters } from '../../cascade-demo/alerts';
import { NetworkActuator } from '../../cascade-demo/infra';
import { buildHistory, logEvents } from '../../cascade-demo/lines';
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
  withEvent,
  zoneForSeed,
  type CascadeEvent,
  type CascadeTimeline,
  type Infra,
} from '../../cascade-demo/model';
import {
  BAD_CONFIG,
  CASCADE,
  CHANGES,
  DB,
  HOST_COUNT,
  MIN,
  NETWORK,
  PREVIOUS_CONFIG,
  ZONES,
  ZONE_COUNT,
  describeConfig,
  envUriOf,
  guardOf,
  parseAppConfig,
  productionEnv,
  sameConfig,
  type AppConfig,
} from '../../cascade-demo/refs';
import { runCleanup, type CleanupStep } from '../cleanup';
import type {
  AccessGuide,
  Debrief,
  IncidentSeed,
  PracticeIo,
  PracticeScenario,
  PracticeState,
  PrepareOptions,
  RunSnapshot,
  SandboxAccess,
  ScenarioAlert,
  ScenarioMilestone,
  Tone,
} from '../types';

export interface CascadeState extends PracticeState {
  scenario: 'everything-is-red';
  seed: number;
  zone: number;
  anchorMs: number;
  infra: Infra;
  events: CascadeEvent[];
  lastLogMs: number;
  lastCountedMinute: number;
  alertCounters: AlertCounters;
  firing: string[];
}

/** The network event starts this long before the room opens; the unrelated deploy a little earlier. */
const FAULT_BEFORE_START_MS = 7 * MIN;
const DEPLOY_BEFORE_START_MS = 13 * MIN;
/** A job that was paused for longer than this resumes from now instead of writing the whole gap. */
const MAX_GAP_FILL_MS = 30 * MIN;

const hhmm = (t: number): string => new Date(t).toISOString().slice(11, 16);
const sameRoutes = (a: number[], b: number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

function timelineOf(state: CascadeState): CascadeTimeline {
  let tl = createTimeline(state.anchorMs, state.seed, state.infra, state.zone);
  for (const e of state.events) tl = withEvent(tl, e);
  return tl;
}

function routesAt(state: CascadeState): number[] {
  let routes = consolidatedRoutes(state.zone);
  for (const e of state.events) if (e.kind === 'routes') routes = e.routes;
  return routes;
}

function configAt(state: CascadeState): AppConfig {
  let config = BAD_CONFIG;
  for (const e of state.events) if (e.kind === 'config') config = e.config;
  return config;
}

function healthyRouteCount(state: CascadeState, routes: number[]): number {
  return routes.filter((r) => r >= 0 && r !== state.zone).length;
}

function network(io: PracticeIo, infra: { mode: 'ec2' | 's3'; bucket?: string }): NetworkActuator {
  // The actuator only builds its own EC2 client when none is given; a run on a
  // sandbox without EC2 never asks it for one.
  const none = { query: async () => undefined };
  return new NetworkActuator(io, { endpoint: 'http://sandbox', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' }, infra.mode, io.ec2 ?? none, infra.bucket);
}

function incidentOf(state: CascadeState): IncidentSeed {
  const since = hhmm((faultAt(timelineOf(state)) ?? state.anchorMs) + 1 * MIN);
  return {
    title: 'Checkout and catalog 5xx on E123ABC, every edge region',
    severity: 'sev2',
    entityHint: CASCADE.distributionId,
    summary: `Alert: Global 5xxErrorRate on CloudFront ${CASCADE.distributionId} above 5% for 2 minutes, every edge region, climbing since about ${since} UTC. Checkout and catalog pages are failing.`,
  };
}

const tone5xx = (pct: number): Tone => (pct > 15 ? 'critical' : pct > 1 ? 'warning' : 'good');

export const egressCascade: PracticeScenario<CascadeState> = {
  card: {
    key: 'everything-is-red',
    title: 'Everything is red at once',
    premise:
      'Checkout and the catalog are failing in every region, the database log is full of refusals, and hosts keep dropping out of the load balancer. Five services are unhappy and each one blames another.',
    level: 'hard',
    kind: 'Network',
    alertSource: 'CloudWatch alarm',
    minutes: 45,
    people: '2 or more',
    needs: 'A terminal with the AWS CLI.',
    exercises: ['Splitting an investigation between two people', 'Contesting a plausible first conclusion', 'Finding facts outside the shared telemetry', 'Deciding what to do when the first fix is not enough'],
    guided: false,
    available: true,
  },

  briefing: [
    'You are on call for the Landfall Demo Store. The pager went off a few minutes ago: errors at the edge in every region.',
    'This is a demo incident on a sandbox that belongs to your team. Nothing real can break, and the system reacts truthfully to whatever you change.',
    'It is built for two people. A good first move is to split: one person takes the network and the cloud account, the other the application and its data.',
    'Landfall will not fix it for you. Agents can suggest a change; a person applies it from their own terminal and records it in the room.',
  ],

  guidedSteps: [],

  hints: [
    'Which service started failing first? Put the error rates of checkout, payments and inventory on one time axis.',
    'If the database were the cause, what would its CPU and its latency look like right now?',
    'What sits between the payments service and the card acquirer?',
    'AWS names one zone. Why are payments failing from all three? Look at how each private subnet reaches the internet: aws ec2 describe-route-tables.',
    'Two gateways carry nothing. Since when, and who decided that? The network change log goes back further than an hour.',
    'After the network is repaired, payments are healthy. What is checkout still waiting for, and what keeps sending it work?',
    'What were the payments timeout and retry settings before the last release? The config bucket keeps versions.',
  ],

  usesEc2: true,

  async prepare(io: PracticeIo, opts: PrepareOptions): Promise<CascadeState> {
    const zone = zoneForSeed(opts.seed);
    const anchorMs = floorMinute(opts.now);
    await io.ensureBucket(opts.bucket);
    await io.enableVersioning(opts.bucket);
    const infra = await network(io, { mode: io.ec2 ? 'ec2' : 's3', bucket: opts.bucket }).ensure(consolidatedRoutes(zone));
    const W = CHANGES.webEdge;
    await io.putObject(opts.bucket, CASCADE.s3.envKey, productionEnv(PREVIOUS_CONFIG, { version: W.previous, change: W.previousChange }, anchorMs - W.previousAgoMs), 'text/plain', {
      release: `web-edge ${W.previous}`,
      change: W.previousChange,
    });
    await io.putObject(opts.bucket, CASCADE.s3.envKey, productionEnv(BAD_CONFIG, W, anchorMs - W.agoMs), 'text/plain', {
      release: `web-edge ${W.version}`,
      change: W.change,
    });
    for (const which of Object.keys(CASCADE.logGroups) as Array<keyof typeof CASCADE.logGroups>) {
      await io.ensureLogStream(CASCADE.logGroups[which], CASCADE.logStreams[which]);
    }
    const events: CascadeEvent[] = [
      { at: anchorMs - DEPLOY_BEFORE_START_MS, kind: 'deploy', source: 'seed' },
      { at: anchorMs - FAULT_BEFORE_START_MS, kind: 'fault', on: true, source: 'seed' },
    ];
    const state: CascadeState = {
      v: 1,
      scenario: 'everything-is-red',
      bucket: opts.bucket,
      startedAt: opts.now,
      seed: opts.seed,
      zone,
      anchorMs,
      infra,
      events,
      lastLogMs: anchorMs,
      lastCountedMinute: anchorMs - MIN,
      alertCounters: FRESH_COUNTERS,
      firing: [],
    };
    const tl = timelineOf(state);
    const history = buildHistory(tl);
    await io.putMetricPoints(history.points);
    await io.putLogEvents(history.logs);
    // The alert that opened the room fired inside the seeded history: fold those minutes.
    let counters = FRESH_COUNTERS;
    const firing = new Set<string>();
    for (let m = tl.startAt; m + MIN <= anchorMs; m += MIN) counters = stepAlerts(counters, firing, sampleMinute(tl, m)).counters;
    return { ...state, alertCounters: counters, firing: [...firing] };
  },

  async tick(io: PracticeIo, state: CascadeState, now: number): Promise<CascadeState> {
    const events = [...state.events];
    const next: CascadeState = { ...state, events };

    // 1. What people changed: the route tables and the config file.
    const routes = await network(io, state.infra).readRoutes(state.infra, state.zone);
    if (!sameRoutes(routes, routesAt(next))) events.push({ at: now, kind: 'routes', routes, source: state.infra.mode });
    const obj = await io.getObjectText(state.bucket, CASCADE.s3.envKey);
    const running = configAt(next);
    const wanted = obj ? parseAppConfig(obj.text, running) : running;
    if (!sameConfig(wanted, running)) events.push({ at: now, kind: 'config', config: wanted, source: 's3' });

    // 2. What happened since the last tick.
    const tl = timelineOf(next);
    const gapFrom = Math.max(state.lastCountedMinute + MIN, floorMinute(now) - MAX_GAP_FILL_MS);
    const points = tickPoints(tl, now);
    let counted = state.lastCountedMinute;
    if (gapFrom > state.lastCountedMinute + MIN) {
      // The job was paused for a long time: skip what cannot be usefully backfilled.
      counted = gapFrom - MIN;
    }
    const catchUpTo = floorMinute(now) - MIN;
    if (catchUpTo - counted > 2 * MIN) {
      // More than a couple of closed minutes behind: write them as full minutes (gauges and counts).
      points.push(...historyPoints(tl, counted + MIN, catchUpTo + MIN));
      counted = catchUpTo;
    } else {
      for (let m = counted + MIN; m + MIN <= now; m += MIN) {
        points.push(...countPoints(tl, m));
        counted = m;
      }
    }
    await io.putMetricPoints(points);
    const logsFrom = Math.max(state.lastLogMs, now - MAX_GAP_FILL_MS);
    await io.putLogEvents(logEvents(tl, logsFrom, now));

    // 3. Alerts (kept so the state says what is firing) and whether it is solved.
    let counters = state.alertCounters;
    const firing = new Set(state.firing);
    for (let m = state.lastCountedMinute + MIN; m <= counted; m += MIN) counters = stepAlerts(counters, firing, sampleMinute(tl, m)).counters;
    const solvedAt = state.solvedAt ?? (stageAt(tl, now) === 'recovered' ? now : undefined);

    return { ...next, lastLogMs: now, lastCountedMinute: counted, alertCounters: counters, firing: [...firing], ...(solvedAt !== undefined ? { solvedAt } : {}) };
  },

  snapshot(state: CascadeState, now: number): RunSnapshot {
    const tl = timelineOf(state);
    const s = sampleAt(tl, now);
    const stage = stageAt(tl, now);
    const routesFixedAt = [...state.events].reverse().find((e) => e.kind === 'routes');
    const routesHealthy = healthyRouteCount(state, routesAt(state)) === ZONE_COUNT;
    const config = [...state.events].reverse().find((e) => e.kind === 'config');
    const guarded = guardOf(configAt(state));
    const milestones: ScenarioMilestone[] = [
      { key: 'egress', teaser: 'A fix takes effect', label: 'Every zone has a healthy way out again', ...(routesHealthy && routesFixedAt ? { doneAt: routesFixedAt.at } : {}) },
      { key: 'overload', teaser: 'A fix takes effect', label: 'Checkout stopped feeding its own overload', ...(guarded && config ? { doneAt: config.at } : {}) },
      { key: 'recovered', teaser: 'The system recovers', label: 'The system recovered', ...(state.solvedAt !== undefined ? { doneAt: state.solvedAt } : {}) },
    ];
    return {
      stage: stage === 'healthy' || stage === 'armed' ? 'recovered' : stage,
      ...(state.solvedAt !== undefined ? { solvedAt: state.solvedAt } : {}),
      vitals: [
        { label: 'Global 5xx', value: `${s.global5xx.toFixed(1)}%`, tone: tone5xx(s.global5xx) },
        { label: 'Healthy hosts', value: `${s.healthyHosts} of ${HOST_COUNT}`, tone: s.healthyHosts >= HOST_COUNT ? 'good' : s.healthyHosts >= 4 ? 'warning' : 'critical' },
        { label: 'Orders waiting', value: `${Math.round(s.backlog)}`, tone: s.backlog > 50 ? 'critical' : s.backlog > 10 ? 'warning' : 'good' },
      ],
      milestones,
    };
  },

  changes(state: CascadeState): number {
    return state.events.filter((e) => e.kind === 'routes' || e.kind === 'config').length;
  },

  incident(state: CascadeState): IncidentSeed {
    return incidentOf(state);
  },

  alert(state: CascadeState, access: SandboxAccess): ScenarioAlert {
    const seed = incidentOf(state);
    const firedAt = (faultAt(timelineOf(state)) ?? state.anchorMs) + 3 * MIN;
    const alarm = `web-edge-global-5xx-${CASCADE.distributionId}`;
    return {
      source: 'cloudwatch',
      payload: {
        AlarmName: seed.title,
        AlarmDescription: `Global 5xxErrorRate on CloudFront ${CASCADE.distributionId} above 5% for 2 minutes.`,
        AWSAccountId: access.accessKeyId,
        // The run's own account id is part of the ARN: no real alarm can share it.
        AlarmArn: `arn:aws:cloudwatch:${access.region}:${access.accessKeyId}:alarm:${alarm}`,
        Region: access.region,
        OldStateValue: 'OK',
        NewStateValue: 'ALARM',
        NewStateReason: seed.summary,
        StateChangeTime: new Date(firedAt).toISOString(),
        Trigger: {
          MetricName: '5xxErrorRate',
          Namespace: 'AWS/CloudFront',
          Statistic: 'AVERAGE',
          Dimensions: [
            { name: 'DistributionId', value: CASCADE.distributionId },
            { name: 'Region', value: 'Global' },
          ],
          Period: 60,
          EvaluationPeriods: 2,
          ComparisonOperator: 'GreaterThanThreshold',
          Threshold: 5,
        },
      },
    };
  },

  runbook(state: CascadeState, access: SandboxAccess): { name: string; markdown: string } {
    const bucket = state.bucket;
    const lines = [
      '# Runbook: web-edge and checkout',
      '',
      'Service: the Landfall Demo Store storefront and checkout, behind CloudFront distribution E123ABC.',
      'Owners: checkout team. Region: us-east-1.',
      '',
      '## The system in one minute',
      '',
      '- **Edge.** CloudFront E123ABC, then the load balancer `app/web-edge`, target group `web-edge-origin`.',
      '- **Checkout.** Six hosts, `web-edge-origin-1` to `-6`, two in each of us-east-1a, 1b and 1c. Checkout calls payments, inventory and the database, and puts each paid order on a queue.',
      '- **Payments.** Three tasks, one per zone. The only service that talks to the outside world: it calls the card acquirer over the internet.',
      '- **Inventory.** Three tasks. Shares the checkout database.',
      '- **Orders.** The `orders-events` queue, the `orders-worker` that confirms orders, and `orders-events-dlq` for messages that fail three times.',
      `- **Database.** \`${DB.id}\` (RDS PostgreSQL), ${DB.maxConnections} connections at most. Checkout, inventory and the orders worker all use it.`,
      '- **Network.** One VPC, a private subnet and a private route table per zone, and NAT gateways for outbound traffic.',
      `- **Config.** Checkout reads \`s3://${bucket}/web-edge/production.env\` at start. The bucket is versioned. A changed file is rolled out host by host.`,
      '',
      '## Where to look',
      '',
      '| Question | Metrics | Logs |',
      '| --- | --- | --- |',
      '| How bad, and where | `AWS/CloudFront` `5xxErrorRate` (Global and per region) | `/landfall/cloudfront/E123ABC` |',
      '| Are the hosts healthy | `AWS/ApplicationELB` `HealthyHostCount`, `RequestCount`, `TargetResponseTime` | `/landfall/alb/web-edge` |',
      '| What is checkout doing | `Landfall/Checkout` | `/landfall/services/checkout` |',
      '| Payments, inventory, orders worker | `Landfall/Services` by `Service` | `/landfall/services/payments`, `/inventory`, `/orders-worker` |',
      '| The database | `AWS/RDS` | `/landfall/rds/checkout-db` |',
      '| The queue | `AWS/SQS`, `orders-events` and `orders-events-dlq` | |',
      '| Outbound network | `AWS/NATGateway`, by `NatGatewayId` | NAT gateways do not log |',
      '| What changed | | `/landfall/deployments/web-edge`, `/landfall/deployments/inventory`, `/landfall/changes/network` |',
      '| Is it AWS | | `/landfall/aws/health` |',
      '',
      'Not visible in Landfall, use your own terminal: VPC resources (`aws ec2 describe-route-tables`, `describe-nat-gateways`, `describe-availability-zones`) and the config file and its versions (`aws s3 cp`, `aws s3api list-object-versions`). Share what you find to the room.',
      '',
      '## First five minutes',
      '',
      '1. Size it: 5xx on E123ABC, Global and per region. One region first usually means one cell; every region at once means something shared.',
      '2. Find what broke first. The loudest log is rarely the first failure.',
      '3. What changed: deploys and infrastructure changes. Look further back than the last hour.',
      '',
      '## Notes from previous incidents',
      '',
      '- An error at the database is not always a database problem. Compare connections with CPU and latency.',
      '- A host that fails its health check is not always a broken host. `/healthz` checks the database.',
      '- AWS Health names zones by zone id, which differs per account. Map it before you conclude anything.',
      '',
      '## Changing things',
      '',
      '- Landfall suggests; a person applies. Record what you applied and when.',
      '- Prefer the smallest reversible change. State the blast radius and the undo before you run it.',
      '- A route change takes effect in seconds. A config change rolls across the six hosts in about 3 minutes.',
      '',
      '## Before calling it fixed',
      '',
      '- 5xx under 0.5% in every region, six of six targets healthy, database connections back near 140.',
      '- Payment authorizations above 98%.',
      '- `orders-events` draining, and a count of what is in `orders-events-dlq`: those are customers who paid.',
      '',
      `Sandbox: endpoint ${access.endpoint}, region ${access.region}.`,
    ];
    return { name: 'web-edge-runbook.md', markdown: `${lines.join('\n')}\n` };
  },

  access(state: CascadeState): AccessGuide {
    return {
      starters: [
        { label: 'What log groups exist', command: "aws logs describe-log-groups --query 'logGroups[].logGroupName'" },
        { label: 'What metric namespaces exist', command: "aws cloudwatch list-metrics --query 'Metrics[].Namespace' --output text | tr '\\t' '\\n' | sort -u" },
        { label: 'What is in the config bucket', command: `aws s3 ls s3://${state.bucket} --recursive` },
      ],
      notes: [
        state.infra.mode === 'ec2'
          ? 'Network resources are real EC2 objects in this sandbox: the aws ec2 describe commands work.'
          : `This sandbox has no EC2 service. The private route tables live in s3://${state.bucket}/${NETWORK.routesKey}; reading and uploading that file is how routes are inspected and changed.`,
      ],
    };
  },

  debrief(state: CascadeState, now: number): Debrief {
    const zoneName = ZONES[state.zone];
    const zoneId = state.infra.zoneIds[state.zone];
    const nat = NETWORK.natNames[state.zone];
    const envUri = envUriOf(state.infra);
    const fault = faultAt(timelineOf(state)) ?? state.anchorMs;
    const timeline: Array<{ at: number; text: string }> = [
      { at: fault, text: `The network event began: ${nat} in ${zoneName} started dropping most new connections.` },
      { at: fault + 3 * MIN, text: 'The alert fired: Global 5xx above 5% for two minutes.' },
    ];
    let config = BAD_CONFIG;
    for (const e of state.events) {
      if (e.kind === 'routes') {
        const healthy = healthyRouteCount(state, e.routes);
        timeline.push({ at: e.at, text: `Route tables changed: ${healthy} of ${ZONE_COUNT} private subnets now have a healthy way out.` });
      } else if (e.kind === 'config') {
        const guard = guardOf(e.config);
        timeline.push({ at: e.at, text: `Config uploaded (${describeConfig(e.config)}): ${guard ? 'this stops the overload feeding itself' : sameConfig(e.config, config) ? 'no effective change' : 'this does not stop the overload'}.` });
        config = e.config;
      }
    }
    if (state.solvedAt !== undefined) timeline.push({ at: state.solvedAt, text: 'The system recovered.' });
    timeline.sort((a, b) => a.at - b.at);
    const solved = state.solvedAt !== undefined;
    return {
      headline: solved
        ? `Solved in ${Math.max(1, Math.round((state.solvedAt! - state.startedAt) / MIN))} minutes. Three things were wrong, layered; each alone would have been survivable.`
        : `Not solved after ${Math.max(1, Math.round((now - state.startedAt) / MIN))} minutes. Three things were wrong, layered; each alone would have been survivable.`,
      causes: [
        {
          title: 'Latent, three days old: one way out for every zone',
          detail: `${CHANGES.network.change} "NAT consolidation" pointed the default route of every private route table at ${nat} in ${zoneName}, to save cost. The other two NAT gateways were left running and idle. All outbound traffic depended on one zone.`,
        },
        {
          title: 'Trigger: a cloud network event in that one zone',
          detail: `${nat} dropped 88% of new connections. Payments could not reach the card acquirer from any zone. AWS Health said nothing for nine minutes, then named a single zone by its id (${zoneId}).`,
        },
        {
          title: 'Amplifier, nine days old: a long timeout, three retries, no load shedding',
          detail: `${CHANGES.webEdge.change} raised the payments client timeout from 2000 to 10000 ms and retries from 1 to 3. Checkout holds a database connection while it waits on payments, so slow payments became a full database, inventory and the orders worker starved, and the deep health check failed hosts that were only waiting. Retries then kept it failing: an overload that sustains itself.`,
        },
      ],
      fixes: [
        {
          title: 'Fix A: give each zone a healthy way out',
          detail:
            state.infra.mode === 'ec2'
              ? 'aws ec2 replace-route on each private route table, pointing its default route at a NAT gateway outside the impaired zone. Each table brings back a third of payments. On its own this leaves 5xx stuck near 33%.'
              : `Upload a corrected s3://${state.bucket}/${NETWORK.routesKey}, pointing each table at a NAT gateway outside the impaired zone. On its own this leaves 5xx stuck near 33%.`,
        },
        {
          title: 'Fix B: stop the overload feeding itself',
          detail: `Upload a ${envUri} that sets LOAD_SHED_MAX_INFLIGHT above zero, or PAYMENTS_TIMEOUT_MS at 3000 or less with PAYMENTS_MAX_RETRIES at 1 or less. Checkout rolls onto it one host every 30 seconds. On its own this brings 5xx to about 9%: checkout serves, payments still fail.`,
        },
      ],
      falseLeads: [
        { title: 'The database is down', detail: 'It was at its connection ceiling, but its CPU fell and its latency was flat. Hundreds of sessions were idle in transaction, all from checkout. It was the victim.' },
        { title: 'The inventory deploy did it', detail: 'It finished minutes before the event, its rollout was clean, and inventory started failing after checkout did.' },
        { title: 'A traffic spike exhausted the pool', detail: 'Requests did double, but that was clients and services retrying what failed. A larger pool would have pushed a database that was already full.' },
        { title: 'Bad hosts', detail: 'Hosts flapped unhealthy because the health check itself needs a database connection. Checkout had not deployed in nine days.' },
      ],
      timeline,
      followUps: [
        'Redrive the dead-letter queue: every message there is a customer who paid and has no confirmation.',
        `Revert ${CHANGES.network.change} in code. A manual route change is undone by the next infrastructure run.`,
        'Make the load balancer health check shallow, so a waiting host is not treated as a broken one.',
        'Do not hold a database connection across a call to another service.',
      ],
    };
  },

  cleanup(io: PracticeIo, state: CascadeState): Promise<void> {
    return runCleanup([
      ...storageSteps(io, state.bucket),
      { what: 'the network', run: () => network(io, state.infra).destroy(state.infra) },
    ]);
  },

  cleanupPartial(io: PracticeIo, opts: { bucket: string }): Promise<void> {
    // No state says which network was built, or how far: it is found by its name
    // tags in the run's own account. A sandbox without EC2 kept its routes in the
    // bucket, which goes with the bucket.
    return runCleanup([
      ...storageSteps(io, opts.bucket),
      { what: 'the network', run: () => network(io, { mode: io.ec2 ? 'ec2' : 's3', bucket: opts.bucket }).destroyDiscovered() },
    ]);
  },
};

function storageSteps(io: PracticeIo, bucket: string): CleanupStep[] {
  return [
    ...Object.values(CASCADE.logGroups).map((group) => ({ what: `log group ${group}`, run: () => io.deleteLogGroup(group) })),
    { what: `bucket ${bucket}`, run: () => io.deleteBucket(bucket) },
  ];
}
