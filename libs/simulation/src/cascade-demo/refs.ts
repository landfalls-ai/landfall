// cascade-demo refs: every name the demo writes, in one place.
//
// The world is the web-edge-demo store (CloudFront E123ABC, the web-edge ALB, six
// checkout origin hosts) with its dependencies added: three availability zones,
// one NAT gateway and one private route table per zone, a payments service that
// reaches a card acquirer over the internet, an inventory service and an orders
// worker that share checkout's database, and an orders queue with a dead-letter
// queue. demos/live-session/SCENARIO.md is the story these names tell.

import type { MetricDimension } from '../model';
import { cloudfront5xxRefs, EDGE_REGIONS } from '../scenarios/cloudfront-5xx';
import { CTF_BUCKET, CTF_ENV_KEY, CHECKOUT_LOG_GROUP } from '../ctf/constants';
import { ORIGIN_HOSTS } from '../web-edge-demo/refs';

export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export type EdgeRegion = (typeof EDGE_REGIONS)[number];
export const REGIONS: readonly EdgeRegion[] = EDGE_REGIONS;

const cf = cloudfront5xxRefs();

// ── Zones, network ───────────────────────────────────────────────────────────

export const ZONES = ['us-east-1a', 'us-east-1b', 'us-east-1c'] as const;
export const ZONE_COUNT = ZONES.length;
/** What LocalStack answers for DescribeAvailabilityZones; used when EC2 is not available. */
export const DEFAULT_ZONE_IDS: readonly string[] = ['use1-az6', 'use1-az1', 'use1-az2'];

export const NETWORK = {
  vpcName: 'web-edge-vpc',
  vpcCidr: '10.20.0.0/16',
  igwName: 'igw-web-edge',
  publicRtbName: 'rtb-public',
  natNames: ['nat-web-edge-1a', 'nat-web-edge-1b', 'nat-web-edge-1c'] as readonly string[],
  rtbNames: ['rtb-private-1a', 'rtb-private-1b', 'rtb-private-1c'] as readonly string[],
  privateSubnetNames: ['private-1a', 'private-1b', 'private-1c'] as readonly string[],
  publicSubnetNames: ['public-1a', 'public-1b', 'public-1c'] as readonly string[],
  /** The origin hosts already live in 10.20.1.x, 10.20.2.x and 10.20.3.x. */
  privateCidrs: ['10.20.1.0/24', '10.20.2.0/24', '10.20.3.0/24'] as readonly string[],
  publicCidrs: ['10.20.101.0/24', '10.20.102.0/24', '10.20.103.0/24'] as readonly string[],
  /** Where the routes live when the sandbox has no EC2 service. */
  routesKey: 'network/private-routes.json',
} as const;

export const ACQUIRER = { host: 'acquirer.cardnet.example', ip: '203.0.113.40', port: 443 } as const;

// ── Hosts and tasks ──────────────────────────────────────────────────────────

export interface CheckoutHost {
  name: string;
  ip: string;
  /** Index into ZONES. */
  zone: number;
}

export const HOSTS: readonly CheckoutHost[] = ORIGIN_HOSTS.map((h) => ({
  name: h.name,
  ip: h.ip,
  zone: Math.max(0, (ZONES as readonly string[]).indexOf(h.az)),
}));
export const HOST_COUNT = HOSTS.length;

const zoneSuffix = (zone: number): string => ZONES[zone].slice(-2);
export const paymentsTask = (zone: number): string => `payments-${zoneSuffix(zone)}`;
export const inventoryTask = (zone: number): string => `inventory-${zoneSuffix(zone)}`;
export const workerTask = (zone: number): string => `orders-worker-${zoneSuffix(zone)}`;
export const taskIp = (zone: number, last: number): string => `10.20.${zone + 1}.${last}`;

// ── Releases and changes ─────────────────────────────────────────────────────

export const CHANGES = {
  webEdge: { service: 'web-edge', version: 'v2.4.0', previous: 'v2.3.2', change: 'CHG-4871', previousChange: 'CHG-4840', agoMs: 9 * DAY + 2 * HOUR + 13 * MIN, previousAgoMs: 41 * DAY + 6 * HOUR },
  network: { change: 'CHG-4907', pipeline: 'infra-main #2291', ticket: 'NET-312', agoMs: 3 * DAY + 5 * HOUR + 41 * MIN },
  inventory: { service: 'inventory', version: 'v3.9.2', previous: 'v3.9.1', change: 'CHG-4912' },
  drift: { pipeline: 'infra-nightly' },
} as const;

export const DB = { id: 'checkout-db', maxConnections: 400, reserved: 4 } as const;
export const QUEUE = { main: 'orders-events', dlq: 'orders-events-dlq', maxReceives: 3 } as const;

// ── The application config (fix B) ───────────────────────────────────────────

export interface AppConfig {
  timeoutMs: number;
  retries: number;
  /** LOAD_SHED_MAX_INFLIGHT: 0 means load shedding is off. */
  shed: number;
  poolMax: number;
}

/** What web-edge v2.4.0 shipped nine days ago (CHG-4871). */
export const BAD_CONFIG: AppConfig = { timeoutMs: 10_000, retries: 3, shed: 0, poolMax: 60 };
/** What v2.3.2 ran with before that. */
export const PREVIOUS_CONFIG: AppConfig = { timeoutMs: 2_000, retries: 1, shed: 0, poolMax: 60 };

/** Does this config stop the overload from sustaining itself? */
export function guardOf(c: AppConfig): boolean {
  return c.shed > 0 || (c.timeoutMs <= 3_000 && c.retries <= 1);
}

export function sameConfig(a: AppConfig, b: AppConfig): boolean {
  return a.timeoutMs === b.timeoutMs && a.retries === b.retries && a.shed === b.shed && a.poolMax === b.poolMax;
}

export function describeConfig(c: AppConfig): string {
  return `PAYMENTS_TIMEOUT_MS=${c.timeoutMs} PAYMENTS_MAX_RETRIES=${c.retries} LOAD_SHED_MAX_INFLIGHT=${c.shed} DB_POOL_MAX=${c.poolMax}`;
}

/**
 * The env file checkout reads. `deployedAt` dates the release in the file itself:
 * S3 cannot backdate an object version, so both seeded versions carry the seed
 * time as LastModified and the header is where their real age shows.
 */
export function productionEnv(c: AppConfig, release: { version: string; change: string } = CHANGES.webEdge, deployedAt?: number): string {
  const lines = [
    '# web-edge production environment',
    `# release: web-edge ${release.version} (${release.change})`,
    ...(deployedAt !== undefined ? [`# deployed: ${new Date(deployedAt).toISOString().slice(0, 16)}Z by release-bot`] : []),
    'ORIGIN_POOL=web-edge-origin',
    'CHECKOUT_DB_HOST=checkout-db.internal:5432',
    'CHECKOUT_DB_NAME=checkout',
    `DB_POOL_MAX=${c.poolMax}`,
    'DB_POOL_ACQUIRE_TIMEOUT_MS=5000',
    'PAYMENTS_URL=https://payments.internal:8443',
    `PAYMENTS_TIMEOUT_MS=${c.timeoutMs}`,
    `PAYMENTS_MAX_RETRIES=${c.retries}`,
    `LOAD_SHED_MAX_INFLIGHT=${c.shed}${c.shed === 0 ? '            # 0 = load shedding off' : ''}`,
    'HEALTHCHECK_MODE=deep                 # /healthz pings the database',
    'FEATURE_NEW_CHECKOUT_PATH=true',
  ];
  return `${lines.join('\n')}\n`;
}

function envNumber(text: string, key: string): number | undefined {
  let found: number | undefined;
  const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*["']?(-?\\d+)["']?\\s*(?:#.*)?$`);
  for (const raw of text.split(/\r?\n/)) {
    const m = re.exec(raw);
    if (m) found = Number(m[1]);
  }
  return found;
}

/**
 * The config the checkout process would read from an env file: the last assignment
 * of each key wins; `export`, quotes and trailing comments are tolerated. A key
 * that is absent or not a number keeps the value from `fallback` (the config the
 * hosts are running), and a pool size below 1 is ignored the same way.
 */
export function parseAppConfig(envText: string, fallback: AppConfig = BAD_CONFIG): AppConfig {
  const timeoutMs = envNumber(envText, 'PAYMENTS_TIMEOUT_MS');
  const retries = envNumber(envText, 'PAYMENTS_MAX_RETRIES');
  const shed = envNumber(envText, 'LOAD_SHED_MAX_INFLIGHT');
  const poolMax = envNumber(envText, 'DB_POOL_MAX');
  return {
    timeoutMs: timeoutMs !== undefined && timeoutMs > 0 ? timeoutMs : fallback.timeoutMs,
    retries: retries !== undefined && retries >= 0 ? retries : fallback.retries,
    shed: shed !== undefined && shed >= 0 ? shed : fallback.shed,
    poolMax: poolMax !== undefined && poolMax >= 1 ? poolMax : fallback.poolMax,
  };
}

// ── Telemetry handles ────────────────────────────────────────────────────────

export const CASCADE = {
  key: 'cascade-demo',
  distributionId: cf.distributionId,
  namespaces: {
    cloudfront: cf.cloudfrontNamespace, // AWS/CloudFront
    alb: cf.albNamespace, // AWS/ApplicationELB
    nat: 'AWS/NATGateway',
    rds: 'AWS/RDS',
    sqs: 'AWS/SQS',
    checkout: 'Landfall/Checkout',
    services: 'Landfall/Services',
  },
  dimensions: {
    cloudfrontGlobal: cf.cloudfrontDimensions,
    alb: cf.albDimensions,
    rds: [{ Name: 'DBInstanceIdentifier', Value: DB.id }] as MetricDimension[],
    checkout: [{ Name: 'Service', Value: 'checkout' }] as MetricDimension[],
  },
  logGroups: {
    edge: cf.cloudfrontLogGroup, // /landfall/cloudfront/E123ABC
    alb: '/landfall/alb/web-edge',
    checkout: CHECKOUT_LOG_GROUP, // /landfall/services/checkout
    payments: '/landfall/services/payments',
    inventory: '/landfall/services/inventory',
    worker: '/landfall/services/orders-worker',
    rds: '/landfall/rds/checkout-db',
    webEdgeDeploys: cf.deployLogGroup, // /landfall/deployments/web-edge
    inventoryDeploys: '/landfall/deployments/inventory',
    network: '/landfall/changes/network',
    health: '/landfall/aws/health',
  },
  logStreams: {
    edge: 'edge-errors',
    alb: 'target-health',
    checkout: 'app',
    payments: 'app',
    inventory: 'app',
    worker: 'app',
    rds: 'postgresql',
    webEdgeDeploys: 'deploys',
    inventoryDeploys: 'deploys',
    network: 'changes',
    health: 'events',
  },
  s3: { configBucket: CTF_BUCKET, envKey: CTF_ENV_KEY },
} as const;

export type CascadeLogStream = keyof typeof CASCADE.logGroups;

export function logTarget(which: CascadeLogStream): { group: string; stream: string } {
  return { group: CASCADE.logGroups[which], stream: CASCADE.logStreams[which] };
}

export const ENV_S3_URI = `s3://${CTF_BUCKET}/${CTF_ENV_KEY}`;
export const ROUTES_S3_URI = `s3://${CTF_BUCKET}/${NETWORK.routesKey}`;

/** The config bucket a run uses: its own when it has one, the shared demo bucket otherwise. */
export function configBucketOf(infra: { bucket?: string }): string {
  return infra.bucket ?? CTF_BUCKET;
}

/** `s3://<bucket>/web-edge/production.env` for a run. */
export function envUriOf(infra: { bucket?: string }): string {
  return `s3://${configBucketOf(infra)}/${CTF_ENV_KEY}`;
}

export function regionDimensions(region: EdgeRegion | 'Global'): MetricDimension[] {
  return [
    { Name: 'DistributionId', Value: CASCADE.distributionId },
    { Name: 'Region', Value: region },
  ];
}

export function hostDimensions(host: number): MetricDimension[] {
  return [
    { Name: 'Service', Value: 'checkout' },
    { Name: 'Host', Value: HOSTS[host].name },
  ];
}

export function serviceDimensions(service: string, zone?: number): MetricDimension[] {
  const dims: MetricDimension[] = [{ Name: 'Service', Value: service }];
  if (zone !== undefined) dims.push({ Name: 'AvailabilityZone', Value: ZONES[zone] });
  return dims;
}

export function queueDimensions(queue: string): MetricDimension[] {
  return [{ Name: 'QueueName', Value: queue }];
}

export function natDimensions(natId: string): MetricDimension[] {
  return [{ Name: 'NatGatewayId', Value: natId }];
}

/** Edge regions: traffic share (sums to 1), the PoP shown in edge logs, and a small per-region tilt. */
export const REGION_PROFILE: Record<EdgeRegion, { share: number; pop: string; tilt: number }> = {
  'eu-west-1': { share: 0.22, pop: 'DUB56-P2', tilt: 1.02 },
  'eu-central-1': { share: 0.14, pop: 'FRA56-P5', tilt: 0.98 },
  'us-east-1': { share: 0.3, pop: 'IAD89-P1', tilt: 1.01 },
  'us-west-2': { share: 0.2, pop: 'SEA19-C1', tilt: 0.99 },
  'ap-southeast-1': { share: 0.14, pop: 'SIN2-P1', tilt: 1.0 },
};

/** Ground truth, stated once, for anyone checking an investigation of this demo. */
export function rootCause(zone: number, zoneId: string, envUri: string = ENV_S3_URI): string {
  return (
    `Three layered causes. (1) Latent: ${CHANGES.network.change} (NAT consolidation, three days before) pointed the default route of ` +
    `every private route table at ${NETWORK.natNames[zone]} in ${ZONES[zone]}, leaving the other two NAT gateways idle. ` +
    `(2) Trigger: a cloud network event in ${ZONES[zone]} (${zoneId}) makes that NAT gateway drop most new connections, so payments ` +
    'cannot reach the card acquirer from any zone. (3) Amplifier: ' +
    `${CHANGES.webEdge.change} (web-edge ${CHANGES.webEdge.version}, nine days before) raised the payments client timeout from 2000 to 10000 ms ` +
    'and retries from 1 to 3 with load shedding off; checkout holds a database connection while it waits on payments, so the pools ' +
    `and ${DB.id} fill, inventory and the orders worker are starved, and the deep health check fails hosts that are only waiting. ` +
    'The overload sustains itself: restoring the routes alone leaves checkout saturated. Fix A: give each private route table a healthy ' +
    `NAT gateway (aws ec2 replace-route). Fix B: upload a ${envUri} that enables load shedding or restores the short timeout and single retry.`
  );
}
