// widget-entity.ts — 20260921-112107 (resource identity on every widget, research R2).
//
// The ONE place a widget's entity is derived: from the read it was built on, at
// build time, once. `resource` is `<source>/query` for almost every real org and
// the identity lives in `params`, so the rules below look at the ARN, the log
// group, the CloudWatch dimensions and the generic provider params before falling
// back to the catalogue key or the raw resource string. Nothing re-derives on
// read (spec Assumption); `WidgetBuildService` stamps the result on
// `agent.widget.validated` and the render provenance.
//
// The rules are ORDERED: the first that matches answers. Every value returned
// satisfies `EntityRefSchema` (lower-case kind token, id 1–512 chars).
import type { EntityRef } from '@landfall/contracts';
import { entityForCatalogKey } from './live-resource-catalog';

export interface WidgetEntityInput {
  source: string;
  operation: string;
  resource: string;
  params?: Record<string, unknown>;
}

const MAX_ID = 512;

/** An ARN anywhere in a string: `arn:<partition>:<service>:<region>:<account>:<resource>`. */
const ARN_RE = /arn:[a-z][a-z0-9-]*:[a-z0-9-]+:[a-z0-9-]*:[0-9]*:[^\s"'`<>]+/;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function ref(kind: string, id: string): EntityRef | null {
  const trimmed = id.trim().slice(0, MAX_ID);
  return trimmed ? { kind, id: trimmed } : null;
}

/**
 * Rule 1: parse an ARN by service. The id is the identifier CloudWatch and the
 * other read paths use for the same thing, so an ARN read and a dimension read of
 * one target group land on one key (`targetgroup/<name>/<id>` is both the ARN's
 * resource part and the `TargetGroup` dimension value; a load balancer's dimension
 * value is its ARN resource part minus the `loadbalancer/` prefix).
 */
export function entityFromArn(arn: string): EntityRef | null {
  const parts = arn.split(':');
  if (parts.length < 6 || parts[0] !== 'arn') return null;
  const service = parts[2];
  const resource = parts.slice(5).join(':');
  if (!resource) return null;
  const afterPrefix = (prefix: string): string | undefined =>
    resource.startsWith(prefix) ? resource.slice(prefix.length) : undefined;
  const firstSegment = (s: string): string => s.split('/')[0] ?? s;

  switch (service) {
    case 'cloudfront': {
      const id = afterPrefix('distribution/');
      return id ? ref('cloudfront_distribution', firstSegment(id)) : ref('unknown', arn);
    }
    case 'elasticloadbalancing': {
      if (resource.startsWith('targetgroup/')) return ref('alb_target_group', resource);
      const lb = afterPrefix('loadbalancer/');
      return lb ? ref('load_balancer', lb) : ref('unknown', arn);
    }
    case 'logs': {
      const lg = afterPrefix('log-group:');
      if (!lg) return ref('unknown', arn);
      return ref('log_group', lg.replace(/:\*$/, '').replace(/:log-stream:.*$/, ''));
    }
    case 'rds': {
      const db = afterPrefix('db:') ?? afterPrefix('cluster:');
      return db ? ref('database', db) : ref('unknown', arn);
    }
    case 'elasticache': {
      const cache = afterPrefix('cluster:') ?? afterPrefix('replicationgroup:') ?? afterPrefix('serverlesscache:');
      return cache ? ref('cache', cache) : ref('unknown', arn);
    }
    case 'sqs':
      return ref('queue', resource);
    case 'dynamodb': {
      const table = afterPrefix('table/');
      return table ? ref('table', firstSegment(table)) : ref('unknown', arn);
    }
    case 's3':
      return ref('bucket', firstSegment(resource));
    case 'lambda': {
      const fn = afterPrefix('function:');
      return fn ? ref('function', fn.split(':')[0] ?? fn) : ref('unknown', arn);
    }
    case 'ecs': {
      const svc = afterPrefix('service/');
      if (!svc) return ref('unknown', arn);
      const segments = svc.split('/');
      return ref('service', segments[segments.length - 1] ?? svc);
    }
    default:
      return ref('unknown', arn);
  }
}

function findArn(input: WidgetEntityInput): string | undefined {
  const inResource = ARN_RE.exec(input.resource)?.[0];
  if (inResource) return inResource;
  if (!input.params) return undefined;
  for (const value of Object.values(input.params)) {
    if (typeof value !== 'string') continue;
    const m = ARN_RE.exec(value)?.[0];
    if (m) return m;
  }
  return undefined;
}

/** Rule 3: CloudWatch dimension name → kind, in priority order (TargetGroup beats LoadBalancer). */
const DIMENSION_KINDS: ReadonlyArray<readonly [string, string]> = [
  ['distributionid', 'cloudfront_distribution'],
  ['targetgroup', 'alb_target_group'],
  ['loadbalancer', 'load_balancer'],
  ['servicename', 'service'],
  ['service', 'service'],
  ['functionname', 'function'],
  ['tablename', 'table'],
  ['queuename', 'queue'],
  ['dbinstanceidentifier', 'database'],
  ['cacheclusterid', 'cache'],
  ['instanceid', 'host'],
];

function readDimensions(v: unknown): Array<{ name: string; value: string }> {
  if (!Array.isArray(v)) return [];
  const out: Array<{ name: string; value: string }> = [];
  for (const d of v) {
    if (!isRec(d)) continue;
    if (typeof d.Name === 'string' && typeof d.Value === 'string') out.push({ name: d.Name.toLowerCase(), value: d.Value });
  }
  return out;
}

function dimensionsOf(params: Rec): Array<{ name: string; value: string }> {
  const direct = readDimensions(params.Dimensions);
  if (direct.length) return direct;
  const queries = params.MetricDataQueries;
  if (!Array.isArray(queries) || !isRec(queries[0])) return [];
  const stat = queries[0].MetricStat;
  if (!isRec(stat) || !isRec(stat.Metric)) return [];
  return readDimensions(stat.Metric.Dimensions);
}

function entityFromDimensions(params: Rec): EntityRef | null {
  const dims = dimensionsOf(params);
  if (!dims.length) return null;
  for (const [name, kind] of DIMENSION_KINDS) {
    const hit = dims.find((d) => d.name === name);
    if (hit) {
      const r = ref(kind, hit.value);
      if (r) return r;
    }
  }
  return null;
}

/** Rule 4: generic provider params (Datadog, Coralogix, k8s, …). `namespace` alone is not an entity. */
const GENERIC_KINDS: ReadonlyArray<readonly [string, string]> = [
  ['service', 'service'],
  ['serviceName', 'service'],
  ['app', 'service'],
  ['host', 'host'],
  ['hostname', 'host'],
  ['pod', 'pod'],
];

function entityFromGenericParams(params: Rec): EntityRef | null {
  for (const [key, kind] of GENERIC_KINDS) {
    const v = params[key];
    if (typeof v === 'string') {
      const r = ref(kind, v);
      if (r) return r;
    }
  }
  return null;
}

function isGenericQueryResource(input: WidgetEntityInput): boolean {
  return input.resource === `${input.source}/query`;
}

/**
 * Derive the entity a widget's read is about. Ordered rules (research R2):
 *  1. an ARN in `resource` or a top-level string param, parsed by service;
 *  2. `params.logGroupName`;
 *  3. CloudWatch dimensions (`Dimensions` or `MetricDataQueries[0].MetricStat.Metric.Dimensions`);
 *  4. generic params (`service`/`serviceName`/`app`, `host`/`hostname`, `pod`);
 *  5. a catalogue key (`live-resource-catalog.ts`);
 *  6. a resource that is not `<source>/query` → `{ kind: 'unknown', id: resource }`;
 *     `<source>/query` with nothing → null.
 */
export function deriveWidgetEntity(input: WidgetEntityInput): EntityRef | null {
  const params = isRec(input.params) ? input.params : undefined;

  const arn = findArn(input);
  if (arn) {
    const fromArn = entityFromArn(arn);
    if (fromArn) return fromArn;
  }

  if (params) {
    if (typeof params.logGroupName === 'string') {
      const lg = ref('log_group', params.logGroupName);
      if (lg) return lg;
    }
    const fromDims = entityFromDimensions(params);
    if (fromDims) return fromDims;
    const generic = entityFromGenericParams(params);
    if (generic) return generic;
  }

  const catalogue = entityForCatalogKey(input.resource);
  if (catalogue) return catalogue;

  if (!isGenericQueryResource(input)) return ref('unknown', input.resource);
  return null;
}
