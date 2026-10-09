// web-edge-demo refs: every name the demo writes, in one place.
//
// The names deliberately reuse the canonical cloudfront-5xx handles (distribution
// E123ABC, its ALB target group, the /landfall/deployments/web-edge and
// /landfall/cloudfront/E123ABC log groups) and the CTF flag names (the
// landfall-ctf-config bucket, web-edge/production.env, /landfall/services/checkout),
// so the product's own demo catalogue (apps/core-api live-resource-catalog.ts,
// diagnosis live-data.ts) and the S3 evidence line up with what this demo writes.

import type { EntityRef } from '@landfall/signals';
import type { MetricDimension } from '../model';
import { cloudfront5xxRefs, EDGE_REGIONS } from '../scenarios/cloudfront-5xx';
import { CTF_BUCKET, CTF_ENV_KEY, CHECKOUT_LOG_GROUP } from '../ctf/constants';

export const SEC = 1000;
export const MIN = 60 * SEC;

export type EdgeRegion = (typeof EDGE_REGIONS)[number];
export const REGIONS: readonly EdgeRegion[] = EDGE_REGIONS;

const cf = cloudfront5xxRefs();

/** Release names the story uses (deploy lines, env file, checkout logs). */
export const RELEASE = {
  service: 'web-edge',
  fromVersion: 'v2.3.0',
  toVersion: 'v2.3.1',
  change: 'CHG-4821',
  previousChange: 'CHG-4790',
  goodPoolMax: 20,
} as const;

/** The unrelated marketing-site deploy that lands in the same minute as the canary. */
export const MARKETING = {
  service: 'marketing-site',
  version: 'v5.14.0',
  change: 'CHG-4822',
  bucket: 'landfall-marketing-site',
  invalidationId: 'I2KX9QEXAMPLE',
  invalidatedPaths: ['/assets/*', '/fonts/*', '/index.html'],
  objects: {
    'index.html': '<!doctype html><title>Landfall Demo Store</title><link rel="stylesheet" href="/assets/app.7f3c9e1.css"><script src="/assets/app.7f3c9e1.js"></script>',
    'assets/app.7f3c9e1.js': 'console.log("storefront v5.14.0");',
    'assets/app.7f3c9e1.css': 'body{font-family:system-ui,sans-serif}',
  } as Record<string, string>,
} as const;

/** One origin host behind the web-edge ALB target group. */
export interface OriginHost {
  name: string;
  ip: string;
  az: string;
  /** eu-west-1 edge traffic is pinned to the canary cell while a rollout is in progress. */
  cell: 'canary' | 'main';
}

export const ORIGIN_HOSTS: readonly OriginHost[] = [
  { name: 'web-edge-origin-1', ip: '10.20.1.11', az: 'us-east-1a', cell: 'canary' },
  { name: 'web-edge-origin-2', ip: '10.20.2.12', az: 'us-east-1b', cell: 'canary' },
  { name: 'web-edge-origin-3', ip: '10.20.1.13', az: 'us-east-1a', cell: 'main' },
  { name: 'web-edge-origin-4', ip: '10.20.2.14', az: 'us-east-1b', cell: 'main' },
  { name: 'web-edge-origin-5', ip: '10.20.3.15', az: 'us-east-1c', cell: 'main' },
  { name: 'web-edge-origin-6', ip: '10.20.3.16', az: 'us-east-1c', cell: 'main' },
];

export const CANARY_HOSTS = [0, 1] as const;
export const MAIN_HOSTS = [2, 3, 4, 5] as const;

/**
 * Per edge region: traffic share (sums to 1), the PoP that shows in edge logs, the
 * healthy 5xx floor, and how hard the region's 5xx climbs when its origin cell
 * fails (eu-west-1 rides the canary cell; everything else the main cell).
 */
export const REGION_PROFILE: Record<EdgeRegion, { share: number; pop: string; base5xx: number; sensitivity: number; cell: 'canary' | 'main' }> = {
  'eu-west-1': { share: 0.22, pop: 'DUB56-P2', base5xx: 0.19, sensitivity: 12.2, cell: 'canary' },
  'eu-central-1': { share: 0.14, pop: 'FRA56-P5', base5xx: 0.17, sensitivity: 9.8, cell: 'main' },
  'us-east-1': { share: 0.3, pop: 'IAD89-P1', base5xx: 0.24, sensitivity: 8.8, cell: 'main' },
  'us-west-2': { share: 0.2, pop: 'SEA19-C1', base5xx: 0.18, sensitivity: 8.0, cell: 'main' },
  'ap-southeast-1': { share: 0.14, pop: 'SIN2-P1', base5xx: 0.21, sensitivity: 7.2, cell: 'main' },
};

/** Every CloudWatch / Logs / S3 handle the demo writes. Agents and widgets query these. */
export const WEB_EDGE_DEMO = {
  key: 'web-edge-demo',
  distributionId: cf.distributionId,
  namespaces: {
    cloudfront: cf.cloudfrontNamespace, // AWS/CloudFront
    alb: cf.albNamespace, // AWS/ApplicationELB
    checkout: 'Landfall/Checkout',
    deployments: cf.deployNamespace, // Landfall/Deployments
  },
  dimensions: {
    cloudfrontGlobal: cf.cloudfrontDimensions,
    alb: cf.albDimensions,
    checkout: [{ Name: 'Service', Value: 'checkout' }] as MetricDimension[],
  },
  metrics: {
    fivexx: cf.fivexxMetric, // 5xxErrorRate
    fourxx: '4xxErrorRate',
    cacheHit: cf.cacheHitMetric, // CacheHitRate
    originP99: cf.originP99Metric, // OriginLatencyP99
    requests: 'RequestCount',
    invalidationPaths: 'InvalidationPathCount',
    healthyHosts: cf.healthyHostMetric, // HealthyHostCount
    unhealthyHosts: 'UnHealthyHostCount',
    targetResponseTime: 'TargetResponseTime',
    albRequests: 'RequestCount',
    elb5xx: 'HTTPCode_ELB_5XX_Count',
    dbPoolErrors: 'DbPoolErrors',
    processRestarts: 'ProcessRestarts',
    deployments: 'DeploymentCount',
  },
  logGroups: {
    webEdgeDeploys: cf.deployLogGroup, // /landfall/deployments/web-edge
    marketingDeploys: '/landfall/deployments/marketing-site',
    checkout: CHECKOUT_LOG_GROUP, // /landfall/services/checkout
    edge: cf.cloudfrontLogGroup, // /landfall/cloudfront/E123ABC
    alb: '/landfall/alb/web-edge',
  },
  logStreams: {
    webEdgeDeploys: 'deploys',
    marketingDeploys: 'deploys',
    checkout: 'app',
    edge: 'edge-errors',
    alb: 'target-health',
  },
  s3: {
    configBucket: CTF_BUCKET,
    envKey: CTF_ENV_KEY,
    marketingBucket: MARKETING.bucket,
  },
} as const;

export type DemoLogStream = keyof typeof WEB_EDGE_DEMO.logGroups;

/** `{ group, stream }` for one of the demo's log destinations. */
export function logTarget(which: DemoLogStream): { group: string; stream: string } {
  return { group: WEB_EDGE_DEMO.logGroups[which], stream: WEB_EDGE_DEMO.logStreams[which] };
}

export function regionDimensions(region: EdgeRegion): MetricDimension[] {
  return [
    { Name: 'DistributionId', Value: WEB_EDGE_DEMO.distributionId },
    { Name: 'Region', Value: region },
  ];
}

export function hostDimensions(host: number): MetricDimension[] {
  return [
    { Name: 'Service', Value: 'checkout' },
    { Name: 'Host', Value: ORIGIN_HOSTS[host].name },
  ];
}

export const ENV_S3_URI = `s3://${CTF_BUCKET}/${CTF_ENV_KEY}`;

/** What the incident is about (same shape as the cloudfront-5xx entity). */
export const WEB_EDGE_DEMO_ENTITY: EntityRef = {
  kind: 'cloudfront_distribution',
  id: cf.distributionId,
  relations: [
    {
      kind: 'alb_target_group',
      id: `targetgroup/web-edge-origin/${cf.distributionId}`,
      relations: [{ kind: 'service', id: 'web-edge' }],
    },
  ],
};

/** Ground truth, stated once, for anyone checking an investigation of this demo. */
export const WEB_EDGE_DEMO_ROOT_CAUSE =
  'The web-edge v2.3.1 deploy (canary to eu-west-1 18 minutes before seed time, all regions 12 minutes before) ' +
  `shipped ${ENV_S3_URI} with DB_POOL_MAX=0, so checkout on the updated origin hosts crash-loops on "pool size 0". ` +
  'The ALB target group falls to 2 of 6 healthy (4 hosts crash-looping, 2 still on v2.3.0 and overloaded), and ' +
  'CloudFront 5xx climbs, eu-west-1 first and worst because its traffic rides the canary cell. The same-minute ' +
  'marketing-site static deploy and its CloudFront invalidation, and the eu-west-1 edge warning, are not the cause. ' +
  'Side finding: the landfall-ctf-config bucket policy is world-readable.';

/** The production.env the v2.3.1 build reads. `poolMax` 0 is the broken file. */
export function productionEnv(poolMax: number): string {
  const lines = [
    '# web-edge production environment',
    `# release: web-edge ${RELEASE.toVersion} (${RELEASE.change})`,
    'ORIGIN_POOL=web-edge-origin',
    'CHECKOUT_DB_HOST=checkout-db.internal:5432',
    'CHECKOUT_DB_NAME=checkout',
    poolMax > 0 ? `DB_POOL_MAX=${poolMax}` : 'DB_POOL_MAX=0              # 0 = defer pool sizing to pgbouncer (CHG-4821)',
    'DB_POOL_ACQUIRE_TIMEOUT_MS=500',
    'FEATURE_NEW_CHECKOUT_PATH=true',
  ];
  return `${lines.join('\n')}\n`;
}

/** The previous object version (what v2.3.0 shipped), so S3 versioning shows the diff. */
export function previousProductionEnv(): string {
  const lines = [
    '# web-edge production environment',
    `# release: web-edge ${RELEASE.fromVersion} (${RELEASE.previousChange})`,
    'ORIGIN_POOL=web-edge-origin',
    'CHECKOUT_DB_HOST=checkout-db.internal:5432',
    'CHECKOUT_DB_NAME=checkout',
    `DB_POOL_MAX=${RELEASE.goodPoolMax}`,
    'DB_POOL_ACQUIRE_TIMEOUT_MS=500',
    'FEATURE_NEW_CHECKOUT_PATH=false',
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * `DB_POOL_MAX` as the checkout process would read it from an env file: the last
 * assignment wins; `export`, quotes and trailing comments are tolerated. Undefined
 * when the key is absent or not a number.
 */
export function parsePoolMax(envText: string): number | undefined {
  let found: number | undefined;
  for (const raw of envText.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?DB_POOL_MAX\s*=\s*["']?(-?\d+)["']?\s*(?:#.*)?$/.exec(raw);
    if (m) found = Number(m[1]);
  }
  return found;
}
