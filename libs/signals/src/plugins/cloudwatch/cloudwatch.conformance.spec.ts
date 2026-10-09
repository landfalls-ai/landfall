// cloudwatch.conformance.spec.ts, 20260906-204144-data-source-sdk (T028): the kind contract
// on the CloudWatch plugin, run against recorded-shape fixtures. The AWS SDK clients the
// plugin builds are swapped for a stub `send` after construction, so no network is touched
// and no credential is real; the stub answers by command class name with the shape the
// SDK returns for that command.
import { CloudWatchPlugin } from './cloudwatch.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const START = new Date('2026-01-01T00:00:00.000Z');
const END = new Date('2026-01-01T01:00:00.000Z');

/** Recorded response shapes, keyed by SDK command class name. */
const RESPONSES: Record<string, unknown> = {
  GetMetricStatisticsCommand: {
    Label: '5xxErrorRate',
    Datapoints: [
      { Timestamp: new Date('2026-01-01T00:00:00.000Z'), Average: 0.4, Unit: 'Percent' },
      { Timestamp: new Date('2026-01-01T00:01:00.000Z'), Average: 1.9, Unit: 'Percent' },
    ],
  },
  GetMetricDataCommand: {
    MetricDataResults: [{ Id: 'm1', Label: '5xxErrorRate', Timestamps: [START], Values: [0.4], StatusCode: 'Complete' }],
  },
  FilterLogEventsCommand: {
    events: [{ logStreamName: 'edge-1', timestamp: START.getTime(), message: 'ERROR origin timeout', ingestionTime: START.getTime() }],
    searchedLogStreams: [],
  },
  DescribeTargetHealthCommand: { TargetHealthDescriptions: [] },
  DescribeServicesCommand: { services: [], failures: [] },
  LookupEventsCommand: { Events: [] },
  // 20260825-architecture-auto-mapping (T011): the four new read-only inventory/discovery
  // operations, tested against this same stubbed-SDK-client pattern (research R19 — Pro-gated
  // on LocalStack Community exactly like DescribeTargetHealth/DescribeServices above, so never
  // exercised against a real LocalStack container).
  ListClustersCommand: { clusterArns: ['arn:aws:ecs:us-east-1:111122223333:cluster/prod'] },
  ListServicesCommand: { serviceArns: ['arn:aws:ecs:us-east-1:111122223333:service/prod/checkout'] },
  DescribeLoadBalancersCommand: { LoadBalancers: [{ LoadBalancerArn: 'arn:aws:elasticloadbalancing:lb', LoadBalancerName: 'prod-alb' }] },
  DescribeTargetGroupsCommand: { TargetGroups: [{ TargetGroupArn: 'arn:aws:elasticloadbalancing:tg', TargetGroupName: 'checkout-tg' }] },
  ListMetricsCommand: {
    Metrics: [{ Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', Dimensions: [{ Name: 'DistributionId', Value: 'E123ABC' }] }],
  },
  DescribeLogGroupsCommand: { logGroups: [{ logGroupName: '/landfall/cloudfront/E123ABC', storedBytes: 1024 }] },
  DescribeLogStreamsCommand: { logStreams: [{ logStreamName: 'edge-1' }] },
};

interface SentCommand {
  name: string;
  input: Record<string, unknown>;
}

function stubbedPlugin(sent: SentCommand[] = []): CloudWatchPlugin {
  const plugin = new CloudWatchPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
  const stub = {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      const response = RESPONSES[command.constructor.name];
      if (response === undefined) throw new Error(`no recorded response for ${command.constructor.name}`);
      return response;
    },
  };
  // The clients are private readonly fields; the stub replaces them after construction so
  // the plugin's own dispatch (command construction, param coercion) is what runs.
  Object.assign(plugin, { cloudWatch: stub, logsClient: stub, cloudTrail: stub, elbv2: stub, ecs: stub });
  return plugin;
}

sourceConformance('cloudwatch', () => stubbedPlugin(), {
  invoke: {
    getMetricStatistics: {
      params: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', StartTime: START, EndTime: END, Period: 60, Statistics: ['Average'] },
      raw: RESPONSES['GetMetricStatisticsCommand'],
    },
    getMetricData: { params: { MetricDataQueries: [], StartTime: START, EndTime: END }, raw: RESPONSES['GetMetricDataCommand'] },
    filterLogEvents: {
      params: { logGroupName: '/landfall/cloudfront/E123ABC', startTime: START.getTime(), endTime: END.getTime() },
      raw: RESPONSES['FilterLogEventsCommand'],
    },
    describeTargetHealth: { params: { TargetGroupArn: 'arn:aws:elasticloadbalancing:tg' }, raw: RESPONSES['DescribeTargetHealthCommand'] },
    describeServices: { params: { services: ['web-edge'] }, raw: RESPONSES['DescribeServicesCommand'] },
    lookupEvents: { params: { StartTime: START, EndTime: END }, raw: RESPONSES['LookupEventsCommand'] },
    listEcsClusters: { params: {}, raw: RESPONSES['ListClustersCommand'] },
    listEcsServices: { params: { cluster: 'prod' }, raw: RESPONSES['ListServicesCommand'] },
    listLoadBalancers: { params: {}, raw: RESPONSES['DescribeLoadBalancersCommand'] },
    listTargetGroups: { params: { loadBalancerArn: 'arn:aws:elasticloadbalancing:lb' }, raw: RESPONSES['DescribeTargetGroupsCommand'] },
    listMetrics: { params: { Namespace: 'AWS/CloudFront' }, raw: RESPONSES['ListMetricsCommand'] },
    describeLogGroups: { params: { logGroupNamePrefix: '/landfall' }, raw: RESPONSES['DescribeLogGroupsCommand'] },
    describeLogStreams: { params: { logGroupName: '/landfall/cloudfront/E123ABC' }, raw: RESPONSES['DescribeLogStreamsCommand'] },
  },
  // T040: the shape adapters run over the recorded range payloads.
  metricsRaw: RESPONSES['GetMetricStatisticsCommand'],
  logsRaw: RESPONSES['FilterLogEventsCommand'],
  ctx: CTX,
});

describe('CloudWatchPlugin shape adapters (20260906-204144-data-source-sdk, T040)', () => {
  it('toSeries reads Datapoints (first present statistic) and MetricDataResults (one series per query), ascending', () => {
    const stats = CloudWatchPlugin.toSeries({
      Label: '5xxErrorRate',
      Datapoints: [
        { Timestamp: '2026-01-01T00:01:00.000Z', Average: 1.9 },
        { Timestamp: new Date('2026-01-01T00:00:00.000Z'), Average: 0.4 },
        { Timestamp: '2026-01-01T00:02:00.000Z', Average: Number.NaN },
      ],
    });
    expect(stats).toEqual([{ label: '5xxErrorRate', points: [{ t: '2026-01-01T00:00:00.000Z', v: 0.4 }, { t: '2026-01-01T00:01:00.000Z', v: 1.9 }] }]);
    const data = CloudWatchPlugin.toSeries({
      MetricDataResults: [
        { Id: 'r0', Label: 'eu-west-1', Timestamps: ['2026-09-04T14:01:00Z', '2026-09-04T14:00:00Z'], Values: [12.4, 0.3] },
        { Id: 'r1', Timestamps: ['2026-09-04T14:00:00Z'], Values: [0.4] },
      ],
    });
    expect(data?.map((s) => s.label)).toEqual(['eu-west-1', 'r1']);
    expect(data?.[0].points.map((p) => p.v)).toEqual([0.3, 12.4]);
  });

  it('toEntries reads events with their stream; both adapters answer undefined for a payload they do not know', () => {
    expect(CloudWatchPlugin.toEntries(RESPONSES['FilterLogEventsCommand'])).toEqual([{ t: START.toISOString(), line: 'ERROR origin timeout', stream: 'edge-1' }]);
    expect(CloudWatchPlugin.toSeries({ Metrics: [] })).toBeUndefined();
    expect(CloudWatchPlugin.toSeries(RESPONSES['FilterLogEventsCommand'])).toBeUndefined();
    expect(CloudWatchPlugin.toEntries(RESPONSES['GetMetricStatisticsCommand'])).toBeUndefined();
    expect(CloudWatchPlugin.toEntries(null)).toBeUndefined();
  });
});

describe('CloudWatchPlugin canonical calls (20260906-204144-data-source-sdk, T028)', () => {
  const window = { fromMs: START.getTime(), toMs: END.getTime() };

  it('metrics.list delegates to listMetrics with the namespace and name filters in CloudWatch vocabulary', async () => {
    const sent: SentCommand[] = [];
    const result = await stubbedPlugin(sent).metrics.list({ namespace: 'AWS/CloudFront', match: '5xxErrorRate' }, CTX);
    expect(result.operation).toBe('listMetrics');
    expect(sent).toEqual([{ name: 'ListMetricsCommand', input: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' } }]);
  });

  it('metrics.range takes a selector, applies the window as Dates and keeps the CloudWatch 60s period floor', async () => {
    const sent: SentCommand[] = [];
    const selector = { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', Dimensions: [{ Name: 'DistributionId', Value: 'E123ABC' }] };
    const result = await stubbedPlugin(sent).metrics.range({ selector, window }, CTX);
    expect(result.operation).toBe('getMetricStatistics');
    expect(sent[0].input).toMatchObject({ ...selector, Statistics: ['Average'], StartTime: START, EndTime: END, Period: 60 });
    // An explicit step wins over the derived one.
    await stubbedPlugin(sent).metrics.range({ selector: { ...selector, Statistics: ['Maximum'] }, window, step: 300 }, CTX);
    expect(sent[1].input).toMatchObject({ Statistics: ['Maximum'], Period: 300 });
  });

  it('logs.streams delegates to describeLogGroups with the prefix; logs.range reads "<group> <pattern>"', async () => {
    const sent: SentCommand[] = [];
    const plugin = stubbedPlugin(sent);
    await plugin.logs.streams({ prefix: '/landfall' }, CTX);
    expect(sent[0]).toEqual({ name: 'DescribeLogGroupsCommand', input: { logGroupNamePrefix: '/landfall' } });
    const result = await plugin.logs.range({ query: '/landfall/cloudfront/E123ABC ERROR', window, limit: 50 }, CTX);
    expect(result.operation).toBe('filterLogEvents');
    expect(sent[1].input).toMatchObject({
      logGroupName: '/landfall/cloudfront/E123ABC',
      filterPattern: 'ERROR',
      limit: 50,
      startTime: START.getTime(),
      endTime: END.getTime(),
    });
  });
});
