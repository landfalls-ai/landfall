// widget-entity.spec.ts — 20260921-112107 (research R2): one case per ordered rule, the
// real resource strings the research collected, and the null case. Every non-null
// output is checked against the published `EntityRefSchema`.
import { EntityRefSchema } from '@landfall/contracts';
import { deriveWidgetEntity, entityFromArn } from './widget-entity';

const valid = (out: unknown) => expect(EntityRefSchema.safeParse(out).success).toBe(true);
const cw = (resource: string, params?: Record<string, unknown>) => deriveWidgetEntity({ source: 'cloudwatch', operation: 'getMetricData', resource, params });

describe('deriveWidgetEntity — the real resource strings (research R2)', () => {
  it('an ARN resource: a CloudFront distribution', () => {
    const out = cw('arn:aws:cloudfront::123456789012:distribution/E1ABC');
    expect(out).toEqual({ kind: 'cloudfront_distribution', id: 'E1ABC' });
    valid(out);
  });

  it('a catalogue metric key answers through the catalogue', () => {
    const out = cw('cloudfront/5xxErrorRate');
    expect(out).toEqual({ kind: 'cloudfront_distribution', id: 'E123ABC' });
    valid(out);
  });

  it('`cloudwatch/query` with a DistributionId dimension answers the distribution', () => {
    const out = cw('cloudwatch/query', { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', Dimensions: [{ Name: 'DistributionId', Value: 'E2XYZ' }, { Name: 'Region', Value: 'Global' }] });
    expect(out).toEqual({ kind: 'cloudfront_distribution', id: 'E2XYZ' });
    valid(out);
  });

  it('`coralogix/query` with no params is null (nothing to identify, not a fake unknown)', () => {
    expect(deriveWidgetEntity({ source: 'coralogix', operation: 'query', resource: 'coralogix/query' })).toBeNull();
    expect(deriveWidgetEntity({ source: 'coralogix', operation: 'query', resource: 'coralogix/query', params: { query: 'level:error', namespace: 'prod' } })).toBeNull();
  });

  it('a catalogue log key answers its log group', () => {
    const out = cw('cloudfront/errorlogs');
    expect(out).toEqual({ kind: 'log_group', id: '/landfall/cloudfront/E123ABC' });
    valid(out);
  });
});

describe('deriveWidgetEntity — one case per ordered rule', () => {
  it('rule 1: an ARN inside a top-level string param wins over every later rule', () => {
    const out = cw('cloudwatch/query', {
      logGroupName: '/aws/lambda/other',
      filter: 'resource arn:aws:lambda:us-east-1:123456789012:function:checkout',
    });
    expect(out).toEqual({ kind: 'function', id: 'checkout' });
    valid(out);
  });

  it('rule 1: parses every service the research lists, else unknown with the ARN', () => {
    const cases: Array<[string, { kind: string; id: string }]> = [
      ['arn:aws:cloudfront::123456789012:distribution/E1ABC', { kind: 'cloudfront_distribution', id: 'E1ABC' }],
      ['arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/web-edge-origin/50dc6c495c0c9188', { kind: 'alb_target_group', id: 'targetgroup/web-edge-origin/50dc6c495c0c9188' }],
      ['arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/web-edge/50dc6c495c0c9188', { kind: 'load_balancer', id: 'app/web-edge/50dc6c495c0c9188' }],
      ['arn:aws:logs:us-east-1:123456789012:log-group:/aws/lambda/checkout:*', { kind: 'log_group', id: '/aws/lambda/checkout' }],
      ['arn:aws:rds:us-east-1:123456789012:db:orders-primary', { kind: 'database', id: 'orders-primary' }],
      ['arn:aws:elasticache:us-east-1:123456789012:cluster:sessions', { kind: 'cache', id: 'sessions' }],
      ['arn:aws:sqs:us-east-1:123456789012:payments-dlq', { kind: 'queue', id: 'payments-dlq' }],
      ['arn:aws:dynamodb:us-east-1:123456789012:table/fraud-scores', { kind: 'table', id: 'fraud-scores' }],
      ['arn:aws:s3:::static-assets/index.html', { kind: 'bucket', id: 'static-assets' }],
      ['arn:aws:lambda:us-east-1:123456789012:function:checkout:live', { kind: 'function', id: 'checkout' }],
      ['arn:aws:ecs:us-east-1:123456789012:service/prod-cluster/payments', { kind: 'service', id: 'payments' }],
      ['arn:aws:kinesis:us-east-1:123456789012:stream/clicks', { kind: 'unknown', id: 'arn:aws:kinesis:us-east-1:123456789012:stream/clicks' }],
    ];
    for (const [arn, expected] of cases) {
      const out = entityFromArn(arn);
      expect(out).toEqual(expected);
      valid(out);
      expect(cw(arn)).toEqual(expected);
    }
    expect(entityFromArn('not-an-arn')).toBeNull();
  });

  it('rule 2: `params.logGroupName` is the log group', () => {
    const out = deriveWidgetEntity({ source: 'cloudwatch', operation: 'filterLogEvents', resource: 'cloudwatch/query', params: { logGroupName: '/landfall/services/payments', filterPattern: 'ERROR' } });
    expect(out).toEqual({ kind: 'log_group', id: '/landfall/services/payments' });
    valid(out);
  });

  it('rule 3: `Dimensions` maps every listed name, TargetGroup before LoadBalancer', () => {
    const one = (Name: string, Value: string) => cw('cloudwatch/query', { Dimensions: [{ Name, Value }] });
    expect(one('TargetGroup', 'targetgroup/web/abc')).toEqual({ kind: 'alb_target_group', id: 'targetgroup/web/abc' });
    expect(one('LoadBalancer', 'app/web/abc')).toEqual({ kind: 'load_balancer', id: 'app/web/abc' });
    expect(one('ServiceName', 'payments')).toEqual({ kind: 'service', id: 'payments' });
    expect(one('service', 'payments')).toEqual({ kind: 'service', id: 'payments' });
    expect(one('FunctionName', 'checkout')).toEqual({ kind: 'function', id: 'checkout' });
    expect(one('TableName', 'fraud-scores')).toEqual({ kind: 'table', id: 'fraud-scores' });
    expect(one('QueueName', 'payments-dlq')).toEqual({ kind: 'queue', id: 'payments-dlq' });
    expect(one('DBInstanceIdentifier', 'orders-primary')).toEqual({ kind: 'database', id: 'orders-primary' });
    expect(one('CacheClusterId', 'sessions')).toEqual({ kind: 'cache', id: 'sessions' });
    expect(one('InstanceId', 'i-0abc')).toEqual({ kind: 'host', id: 'i-0abc' });
    const both = cw('cloudwatch/query', { Dimensions: [{ Name: 'LoadBalancer', Value: 'app/web/abc' }, { Name: 'TargetGroup', Value: 'targetgroup/web/abc' }] });
    expect(both).toEqual({ kind: 'alb_target_group', id: 'targetgroup/web/abc' });
    valid(both);
  });

  it('rule 3: reads `MetricDataQueries[0].MetricStat.Metric.Dimensions` too', () => {
    const out = cw('cloudwatch/query', {
      MetricDataQueries: [{ Id: 'm0', MetricStat: { Metric: { Namespace: 'AWS/ApplicationELB', MetricName: 'HealthyHostCount', Dimensions: [{ Name: 'TargetGroup', Value: 'targetgroup/web-edge-origin/E123ABC' }] }, Period: 60, Stat: 'Average' } }],
    });
    expect(out).toEqual({ kind: 'alb_target_group', id: 'targetgroup/web-edge-origin/E123ABC' });
    valid(out);
  });

  it('rule 4: generic params name a service, host or pod; `namespace` alone is nothing', () => {
    const dd = (params: Record<string, unknown>) => deriveWidgetEntity({ source: 'datadog', operation: 'queryMetrics', resource: 'datadog/query', params });
    expect(dd({ service: 'payments' })).toEqual({ kind: 'service', id: 'payments' });
    expect(dd({ serviceName: 'payments' })).toEqual({ kind: 'service', id: 'payments' });
    expect(dd({ app: 'checkout' })).toEqual({ kind: 'service', id: 'checkout' });
    expect(dd({ host: 'web-01' })).toEqual({ kind: 'host', id: 'web-01' });
    expect(dd({ hostname: 'web-01' })).toEqual({ kind: 'host', id: 'web-01' });
    expect(dd({ pod: 'payments-7d9f' })).toEqual({ kind: 'pod', id: 'payments-7d9f' });
    expect(dd({ namespace: 'prod' })).toBeNull();
    valid(dd({ service: 'payments' }));
  });

  it('rule 5: a catalogue key answers through entityForCatalogKey', () => {
    expect(cw('alb/HealthyHostCount')).toEqual({ kind: 'alb_target_group', id: 'targetgroup/web-edge-origin/E123ABC' });
    expect(cw('payments/PaymentErrorRate')).toEqual({ kind: 'service', id: 'payments' });
    expect(cw('deploy/changes')).toEqual({ kind: 'log_group', id: '/landfall/deployments/web-edge' });
  });

  it('rule 6: a non-generic resource that matched nothing is `unknown` with the resource; `<source>/query` is null', () => {
    const out = cw('cloudfront/SomethingNew');
    expect(out).toEqual({ kind: 'unknown', id: 'cloudfront/SomethingNew' });
    valid(out);
    expect(cw('cloudwatch/query')).toBeNull();
    expect(cw('cloudwatch/query', { Namespace: 'AWS/CloudFront' })).toBeNull();
  });

  it('keeps every id inside the schema bound and never answers an empty id', () => {
    const long = 'x'.repeat(600);
    const out = cw(`cloudfront/${long}`);
    expect(out?.id.length).toBe(512);
    valid(out);
    expect(cw('cloudwatch/query', { Dimensions: [{ Name: 'DistributionId', Value: '   ' }] })).toBeNull();
    expect(cw('cloudwatch/query', { logGroupName: '' })).toBeNull();
  });
});
