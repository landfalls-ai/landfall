// CloudWatch / AWS read-only source plugin (feature 002, US2).
//
// Backs read operations with AWS SDK v3 **read** clients built entirely from an
// injected endpoint/region/credentials, so they target LocalStack in dev/CI and
// real AWS in prod (SC-006). Only read commands are imported — there is no
// Put/Update/Delete/Create anywhere in this file (FR-006/FR-007/FR-009/FR-022).
//
// RAW passthrough: every operation calls the SDK and returns the SDK response
// object **verbatim** as `RawResult.raw`. Nothing is mapped into a normalized
// shape; the caller (feature 003's agent) adapts to the provider's raw shape.

import {
  CloudWatchClient,
  GetMetricStatisticsCommand,
  GetMetricDataCommand,
  ListMetricsCommand,
  type GetMetricStatisticsCommandInput,
  type GetMetricDataCommandInput,
  type ListMetricsCommandInput,
} from '@aws-sdk/client-cloudwatch';
import {
  CloudWatchLogsClient,
  FilterLogEventsCommand,
  DescribeLogGroupsCommand,
  DescribeLogStreamsCommand,
  type FilterLogEventsCommandInput,
  type DescribeLogGroupsCommandInput,
  type DescribeLogStreamsCommandInput,
} from '@aws-sdk/client-cloudwatch-logs';
import {
  CloudTrailClient,
  LookupEventsCommand,
  type LookupEventsCommandInput,
} from '@aws-sdk/client-cloudtrail';
import {
  ElasticLoadBalancingV2Client,
  DescribeTargetHealthCommand,
  DescribeLoadBalancersCommand,
  DescribeTargetGroupsCommand,
  type DescribeTargetHealthCommandInput,
  type DescribeLoadBalancersCommandInput,
  type DescribeTargetGroupsCommandInput,
} from '@aws-sdk/client-elastic-load-balancing-v2';
import {
  ECSClient,
  DescribeServicesCommand,
  ListClustersCommand,
  ListServicesCommand,
  type DescribeServicesCommandInput,
  type ListClustersCommandInput,
  type ListServicesCommandInput,
} from '@aws-sdk/client-ecs';
// specs/334-aws-endpoint-guard: the DNS-pinned SSRF guard for a tenant-supplied `endpoint`.
import { awsEndpointGuard } from '@landfall/net-policy';

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { epochToIso, type LogEntry, type RawSeries } from '../../model/shapes';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource, MetricsCapability, MetricsSource } from '../kinds';
import { rawResult } from '../plugin';
import { asArray, finiteNumber, isRecord, sortEntries, sortPoints } from '../shape-utils';

/**
 * Endpoint + region + credentials the AWS read clients are built from.
 *
 * Feature 046: `endpoint` is optional (blank/absent means real AWS — before this
 * feature every deployment pointed at LocalStack, so an override was always
 * present), and `sessionToken` carries the third component of the temporary
 * credentials an assumed IAM role yields (FR-026b). A connection configured as a
 * role is resolved to short-lived credentials by the caller and arrives here in
 * exactly this shape, so the plugin itself needs no notion of role assumption.
 */
export interface AwsPluginConfig {
  endpoint?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /**
   * specs/334-aws-endpoint-guard: whether a plaintext/loopback/private
   * `endpoint` override is permitted (LocalStack in dev/CI) — the SAME
   * "outside production only" gate `FactoryDeps.remoteInsecureAllowed`
   * already uses for the remote-source connection, threaded here by each
   * AWS-backed factory (`cloudwatch`/`wafv2`/`guardduty`/`securityhub`).
   * Governs ONLY the endpoint guard's dev/CI carve-out — real AWS credential
   * resolution is completely unaffected. Default `false` (fail closed): an
   * unset value never widens anything.
   */
  allowInsecureEndpoint?: boolean;
}

/** Coerce a param value to a `Date` (AWS SDK timestamp fields). */
function toDate(value: unknown): Date | undefined {
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return new Date(value);
  }
  return undefined;
}

/** Coerce a param value to epoch-ms number (CloudWatch Logs time fields). */
function toEpochMs(value: unknown): number | undefined {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const asNumber = Number(value);
    return Number.isNaN(asNumber) ? Date.parse(value) : asNumber;
  }
  return undefined;
}

/**
 * Read-only plugin for the `cloudwatch` source. OWNS its AWS SDK clients (built
 * from the injected credentials) and never exposes them or the credentials to
 * callers. Operations map 1:1 onto AWS read commands and return the SDK response
 * verbatim.
 */
export class CloudWatchPlugin implements MetricsSource, LogsSource {
  readonly source = 'cloudwatch';

  /**
   * 20260906-204144-data-source-sdk: how each windowed operation names its time-range
   * params (moved here from the central `OPERATION_WINDOWS` table, research R1). Static
   * so the dashboard engine's render-time `windowDescriptorFor` never touches a
   * credentialed instance; registered at module load below.
   */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    getMetricStatistics: { start: 'StartTime', end: 'EndTime', step: 'Period', format: 'date', stepFormat: 'seconds', minStepSeconds: 60 },
    getMetricData: { start: 'StartTime', end: 'EndTime', format: 'date' },
    filterLogEvents: { start: 'startTime', end: 'endTime', format: 'epoch-ms' },
    lookupEvents: { start: 'StartTime', end: 'EndTime', format: 'date' },
  };

  /**
   * 20260906-204144-data-source-sdk (T028): the canonical capability objects. Each call
   * delegates to `invoke()` with CloudWatch's own operation and params, so audit, scope and
   * provenance are identical whichever door a caller used. `metrics.range` takes a
   * `selector` (Namespace, MetricName, Dimensions, optional Statistics/Period), never an
   * `expr`: CloudWatch has no query language. `logs.range` reads `query` as
   * `<logGroupName>[ <filterPattern>]` (first whitespace-separated token is the group).
   */
  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;

  private readonly cloudWatch: CloudWatchClient;
  private readonly logsClient: CloudWatchLogsClient;
  private readonly cloudTrail: CloudTrailClient;
  private readonly elbv2: ElasticLoadBalancingV2Client;
  private readonly ecs: ECSClient;

  constructor(config: AwsPluginConfig) {
    const clientConfig = {
      // Omitted entirely when blank, so the SDK resolves the real regional
      // endpoint. Passing `endpoint: ''` would produce an unusable client.
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      region: config.region,
      // Credentials are ALWAYS explicit. Never fall back to the SDK's default
      // provider chain: that chain reads AWS_ACCESS_KEY_ID / instance metadata,
      // i.e. the PLATFORM's own identity, and a process-wide credential cannot be
      // correct for more than one organization (FR-028). An absent credential
      // must fail this read, not quietly serve it from the platform's account.
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        ...(config.sessionToken ? { sessionToken: config.sessionToken } : {}),
      },
      // specs/334-aws-endpoint-guard (M9/M10): re-validates `endpoint`'s
      // address on EVERY request and PINS the connection to it — see
      // `@landfall/net-policy`'s `guarded-node-http-handler.ts` header for
      // why a naive "classify then let the SDK's own handler reconnect by
      // hostname" design is a real, exploitable DNS-rebinding TOCTOU, not a
      // simplification.
      requestHandler: awsEndpointGuard(config.allowInsecureEndpoint ?? false),
    };
    this.cloudWatch = new CloudWatchClient(clientConfig);
    this.logsClient = new CloudWatchLogsClient(clientConfig);
    this.cloudTrail = new CloudTrailClient(clientConfig);
    this.elbv2 = new ElasticLoadBalancingV2Client(clientConfig);
    this.ecs = new ECSClient(clientConfig);

    this.metrics = {
      window: CloudWatchPlugin.WINDOWS['getMetricStatistics'],
      toSeries: (raw) => CloudWatchPlugin.toSeries(raw),
      list: (filter, ctx) =>
        this.invoke(
          'listMetrics',
          {
            ...(filter.namespace ? { Namespace: filter.namespace } : {}),
            ...(filter.match ? { MetricName: filter.match } : {}),
          },
          ctx,
        ),
      range: (q, ctx) =>
        this.invoke(
          'getMetricStatistics',
          applyWindow(
            this.metrics.window,
            {
              Statistics: ['Average'],
              ...(q.selector ?? {}),
              ...(q.step ? { Period: q.step } : {}),
            },
            q.window,
          ),
          ctx,
        ),
    };
    this.logs = {
      window: CloudWatchPlugin.WINDOWS['filterLogEvents'],
      toEntries: (raw) => CloudWatchPlugin.toEntries(raw),
      streams: (filter, ctx) =>
        this.invoke('describeLogGroups', filter.prefix ? { logGroupNamePrefix: filter.prefix } : {}, ctx),
      range: (q, ctx) => {
        const [logGroupName, ...rest] = q.query.trim().split(/\s+/);
        const filterPattern = rest.join(' ');
        return this.invoke(
          'filterLogEvents',
          applyWindow(
            this.logs.window,
            {
              logGroupName,
              ...(filterPattern ? { filterPattern } : {}),
              ...(q.limit ? { limit: q.limit } : {}),
            },
            q.window,
          ),
          ctx,
        );
      },
    };
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'getMetricStatistics',
        kind: 'metrics',
        canonical: 'range',
        window: CloudWatchPlugin.WINDOWS['getMetricStatistics'],
        description: 'CloudWatch GetMetricStatistics — a metric statistic series.',
        params: {
          Namespace: 'e.g. AWS/CloudFront',
          MetricName: 'e.g. 5xxErrorRate',
          StartTime: 'RFC3339 or epoch',
          EndTime: 'RFC3339 or epoch',
          Period: 'seconds (e.g. 60)',
          Statistics: 'e.g. ["Average"]',
          Dimensions: '[{ Name, Value }]',
        },
        // 604-aws-iam-onboarding (research.md R5): the exact IAM footprint of this
        // operation, next to the vendor knowledge this descriptor already owns —
        // the permission-policy generator's drift test (apps/core-api) reads this.
        iamActions: ['cloudwatch:GetMetricStatistics'],
        permissionTier: 'core',
      },
      {
        operation: 'getMetricData',
        kind: 'metrics',
        window: CloudWatchPlugin.WINDOWS['getMetricData'],
        description: 'CloudWatch GetMetricData — one or more metric-data queries.',
        params: {
          MetricDataQueries: '[{ Id, MetricStat|Expression, ... }]',
          StartTime: 'RFC3339 or epoch',
          EndTime: 'RFC3339 or epoch',
        },
        iamActions: ['cloudwatch:GetMetricData'],
        permissionTier: 'core',
      },
      {
        operation: 'filterLogEvents',
        kind: 'logs',
        canonical: 'range',
        window: CloudWatchPlugin.WINDOWS['filterLogEvents'],
        description: 'CloudWatch Logs FilterLogEvents — log events in a group/window.',
        params: {
          logGroupName: 'the log group to read',
          startTime: 'epoch ms or RFC3339',
          endTime: 'epoch ms or RFC3339',
          filterPattern: 'optional CloudWatch filter pattern',
          limit: 'optional max events',
        },
        iamActions: ['logs:FilterLogEvents'],
        permissionTier: 'core',
      },
      {
        operation: 'describeTargetHealth',
        kind: 'metrics',
        description: 'ELBv2 DescribeTargetHealth — target-group health (Pro-gated on LocalStack).',
        params: { TargetGroupArn: 'the target group ARN' },
        iamActions: ['elasticloadbalancing:DescribeTargetHealth'],
        permissionTier: 'architecture-map',
      },
      {
        operation: 'describeServices',
        kind: 'metrics',
        description: 'ECS DescribeServices — service task counts/deployments (Pro-gated on LocalStack).',
        params: { services: '[serviceName|ARN]', cluster: 'optional cluster' },
        iamActions: ['ecs:DescribeServices'],
        permissionTier: 'optional',
      },
      // ---- 20260825-architecture-auto-mapping: read-only inventory/discovery operations.
      // `kind: 'changes'` reuses SourceKind's existing closed-vocabulary bucket for an
      // infra-state read (the same one CloudTrail's lookupEvents above uses) rather than
      // inventing a new value — see contracts/aws-inventory-read-operations.md (senior design
      // review M1). All four are Pro-gated on LocalStack Community exactly like
      // describeTargetHealth/describeServices above (research R19) — tested against a stubbed
      // SDK client, never a real LocalStack container.
      {
        operation: 'listEcsClusters',
        kind: 'changes',
        description: 'ECS ListClusters — enumerate clusters as a starting point for listEcsServices (Pro-gated on LocalStack).',
        params: {},
        iamActions: ['ecs:ListClusters'],
        permissionTier: 'architecture-map',
      },
      {
        operation: 'listEcsServices',
        kind: 'changes',
        description: 'ECS ListServices — enumerate running services in a cluster, one Architecture Element candidate per service (Pro-gated on LocalStack).',
        params: { cluster: 'the cluster to enumerate services in' },
        iamActions: ['ecs:ListServices'],
        permissionTier: 'architecture-map',
      },
      {
        operation: 'listLoadBalancers',
        kind: 'changes',
        description: 'ELBv2 DescribeLoadBalancers — discover load balancers, feeding listTargetGroups (Pro-gated on LocalStack).',
        params: {},
        iamActions: ['elasticloadbalancing:DescribeLoadBalancers'],
        permissionTier: 'architecture-map',
      },
      {
        operation: 'listTargetGroups',
        kind: 'changes',
        description: 'ELBv2 DescribeTargetGroups — discover target groups, feeding describeTargetHealth and the target-group routing-relationship inference (Pro-gated on LocalStack).',
        params: { loadBalancerArn: 'optional, scopes to one load balancer' },
        iamActions: ['elasticloadbalancing:DescribeTargetGroups'],
        permissionTier: 'architecture-map',
      },
      {
        operation: 'lookupEvents',
        kind: 'changes',
        window: CloudWatchPlugin.WINDOWS['lookupEvents'],
        description: 'CloudTrail LookupEvents — management events (Pro-gated on LocalStack).',
        params: {
          StartTime: 'RFC3339 or epoch',
          EndTime: 'RFC3339 or epoch',
          LookupAttributes: 'optional [{ AttributeKey, AttributeValue }]',
        },
        iamActions: ['cloudtrail:LookupEvents'],
        permissionTier: 'optional',
      },
      // ---- discovery operations (feature 013): let the agent MAP what exists,
      // then query the one it wants. RAW passthrough like every other op.
      {
        operation: 'listMetrics',
        kind: 'metrics',
        canonical: 'list',
        description: 'CloudWatch ListMetrics — DISCOVER available metrics (namespace/name/dimensions).',
        params: {
          Namespace: 'optional filter, e.g. AWS/CloudFront',
          MetricName: 'optional filter',
          Dimensions: 'optional [{ Name, Value? }]',
        },
        iamActions: ['cloudwatch:ListMetrics'],
        permissionTier: 'core',
      },
      {
        operation: 'describeLogGroups',
        kind: 'logs',
        canonical: 'streams',
        description: 'CloudWatch Logs DescribeLogGroups — DISCOVER available log groups.',
        params: {
          logGroupNamePrefix: 'optional prefix filter',
          limit: 'optional max groups',
        },
        iamActions: ['logs:DescribeLogGroups'],
        permissionTier: 'core',
      },
      {
        operation: 'describeLogStreams',
        kind: 'logs',
        description: 'CloudWatch Logs DescribeLogStreams — DISCOVER streams within a log group.',
        params: {
          logGroupName: 'the log group to enumerate streams for',
          logStreamNamePrefix: 'optional prefix filter',
          limit: 'optional max streams',
        },
        iamActions: ['logs:DescribeLogStreams'],
        permissionTier: 'core',
      },
    ];
  }

  /**
   * 20260906-204144-data-source-sdk (research R2, T040): shaped view over a
   * `GetMetricStatistics` (`Datapoints`) or `GetMetricData` (`MetricDataResults`) payload.
   * One series per result, points ascending, finite values only; `undefined` for any
   * other payload so the consumer falls back to the raw path. Moved here from the
   * dashboard engine's widget planner, where it was one branch of a per-vendor switch.
   */
  static toSeries(raw: unknown): RawSeries[] | undefined {
    if (!isRecord(raw)) return undefined;
    if (Array.isArray(raw['Datapoints'])) {
      const points = asArray(raw['Datapoints']).flatMap((d) => {
        if (!isRecord(d)) return [];
        const t = epochToIso(d['Timestamp']);
        const v = finiteNumber(d['Value'] ?? d['Average'] ?? d['Sum'] ?? d['Maximum'] ?? d['Minimum']);
        return t && v !== undefined ? [{ t, v }] : [];
      });
      const label = typeof raw['Label'] === 'string' && raw['Label'] ? raw['Label'] : 'series';
      return [{ label, points: sortPoints(points) }];
    }
    if (Array.isArray(raw['MetricDataResults'])) {
      return asArray(raw['MetricDataResults']).flatMap((m) => {
        if (!isRecord(m)) return [];
        const ts = asArray(m['Timestamps']);
        const vs = asArray(m['Values']);
        const points = ts.flatMap((t, i) => {
          const at = epochToIso(t);
          const v = i < vs.length ? finiteNumber(vs[i]) : undefined;
          return at && v !== undefined ? [{ t: at, v }] : [];
        });
        return [{ label: String(m['Label'] ?? m['Id'] ?? 'series'), points: sortPoints(points) }];
      });
    }
    return undefined;
  }

  /**
   * 20260906-204144-data-source-sdk (T040): shaped view over a `FilterLogEvents` payload
   * (`events[].{timestamp,message,logStreamName}`); `undefined` for anything else.
   */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['events'])) return undefined;
    const entries: LogEntry[] = [];
    for (const e of asArray(raw['events'])) {
      if (!isRecord(e)) continue;
      const t = epochToIso(e['timestamp']);
      if (!t || typeof e['message'] !== 'string') continue;
      entries.push({ t, line: e['message'], ...(typeof e['logStreamName'] === 'string' ? { stream: e['logStreamName'] } : {}) });
    }
    return sortEntries(entries);
  }

  /** Discovery operations enumerate what exists (no specific resource required). */
  static readonly DISCOVERY_OPERATIONS: ReadonlySet<string> = new Set([
    'listMetrics',
    'describeLogGroups',
    'describeLogStreams',
    'lookupEvents',
  ]);

  async invoke(
    operation: string,
    params: Record<string, unknown>,
    _ctx: TenantContext,
  ): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  /** Route to the SDK read command and return its response verbatim. */
  private async dispatch(
    operation: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (operation) {
      case 'getMetricStatistics':
        return this.cloudWatch.send(
          new GetMetricStatisticsCommand({
            ...params,
            StartTime: toDate(params['StartTime']),
            EndTime: toDate(params['EndTime']),
          } as unknown as GetMetricStatisticsCommandInput),
        );
      case 'getMetricData':
        return this.cloudWatch.send(
          new GetMetricDataCommand({
            ...params,
            StartTime: toDate(params['StartTime']),
            EndTime: toDate(params['EndTime']),
          } as unknown as GetMetricDataCommandInput),
        );
      case 'filterLogEvents':
        return this.logsClient.send(
          new FilterLogEventsCommand({
            ...params,
            startTime: toEpochMs(params['startTime']),
            endTime: toEpochMs(params['endTime']),
          } as unknown as FilterLogEventsCommandInput),
        );
      case 'describeTargetHealth':
        return this.elbv2.send(
          new DescribeTargetHealthCommand(
            params as unknown as DescribeTargetHealthCommandInput,
          ),
        );
      case 'describeServices':
        return this.ecs.send(
          new DescribeServicesCommand(
            params as unknown as DescribeServicesCommandInput,
          ),
        );
      case 'listEcsClusters':
        return this.ecs.send(
          new ListClustersCommand({ ...params } as unknown as ListClustersCommandInput),
        );
      case 'listEcsServices':
        return this.ecs.send(
          new ListServicesCommand({ ...params } as unknown as ListServicesCommandInput),
        );
      case 'listLoadBalancers':
        return this.elbv2.send(
          new DescribeLoadBalancersCommand({ ...params } as unknown as DescribeLoadBalancersCommandInput),
        );
      case 'listTargetGroups':
        return this.elbv2.send(
          new DescribeTargetGroupsCommand({ ...params } as unknown as DescribeTargetGroupsCommandInput),
        );
      case 'lookupEvents':
        return this.cloudTrail.send(
          new LookupEventsCommand({
            ...params,
            StartTime: toDate(params['StartTime']),
            EndTime: toDate(params['EndTime']),
          } as unknown as LookupEventsCommandInput),
        );
      case 'listMetrics':
        return this.cloudWatch.send(
          new ListMetricsCommand({ ...params } as unknown as ListMetricsCommandInput),
        );
      case 'describeLogGroups':
        return this.logsClient.send(
          new DescribeLogGroupsCommand({ ...params } as unknown as DescribeLogGroupsCommandInput),
        );
      case 'describeLogStreams':
        return this.logsClient.send(
          new DescribeLogStreamsCommand({ ...params } as unknown as DescribeLogStreamsCommandInput),
        );
      default:
        throw new Error(`Unknown cloudwatch operation: ${operation}`);
    }
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load, so the static
// `windowDescriptorFor` lookup works before any credentialed instance exists.
registerWindows('cloudwatch', CloudWatchPlugin.WINDOWS);
