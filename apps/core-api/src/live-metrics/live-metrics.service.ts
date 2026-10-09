// live-metrics.service.ts — feature 022. Serves LIVE, widget-ready telemetry read
// straight from LocalStack through the credential-proxied signals plugin
// (CloudWatch GetMetricStatistics over a trailing window). The web canvas polls
// this on an interval, so the widgets move as the traffic simulator feeds fresh
// datapoints. Read-only; no writes; the plugin owns the AWS creds.
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { seriesOf, shapeAdaptersFor, type ShapeAdapters } from '../signals/shape-adapters';
import { SignalsService } from '../signals/signals.service';

const ACTOR = 'live-metrics';
/** The one source the demo definitions below read from. */
const SOURCE = 'cloudwatch';
/** Trailing window the widgets show (ms). */
const WINDOW_MS = 15 * 60 * 1000;

// The telemetry handles (mirror @landfall/simulation refs) — the exact
// namespaces/metrics/dimensions the CTF traffic simulator writes into LocalStack,
// so this reads back what it feeds. Two profiles: cloudfront-5xx + payments.
const DIST = 'E123ABC';
const cfDims = [
  { Name: 'DistributionId', Value: DIST },
  { Name: 'Region', Value: 'Global' },
];
const albDims = [
  { Name: 'LoadBalancer', Value: `app/web-edge/${DIST}` },
  { Name: 'TargetGroup', Value: `targetgroup/web-edge-origin/${DIST}` },
];
const payDims = [{ Name: 'Service', Value: 'payments' }];
const ddbDims = [{ Name: 'TableName', Value: 'fraud-scores' }];

interface Point { t: string; v: number }
export interface LiveWidget {
  id: string;
  type: 'chart' | 'stat';
  title: string;
  status: 'rendered' | 'no-data';
  data: Record<string, unknown>;
  resource: string;
  unit?: string;
}

/** One metric series definition to fetch + how to render it. */
interface MetricDef {
  id: string;
  title: string;
  render: 'chart' | 'stat';
  namespace: string;
  metricName: string;
  dimensions: Array<{ Name: string; Value: string }>;
  unit?: string;
  /** stat trend direction that counts as "bad" (for tone). */
  higherIsWorse?: boolean;
}

@Injectable()
export class LiveMetricsService {
  constructor(
    private readonly signals: SignalsService,
    private readonly prisma: PrismaService,
  ) {}

  private defs(profile: string): MetricDef[] {
    if (profile === 'payments') {
      return [
        { id: 'live-payerr', title: 'Payment error %', render: 'chart', namespace: 'Landfall/Payments', metricName: 'PaymentErrorRate', dimensions: payDims, unit: '%', higherIsWorse: true },
        { id: 'live-paylat', title: 'Payment latency p99 (ms)', render: 'chart', namespace: 'Landfall/Payments', metricName: 'PaymentLatencyP99', dimensions: payDims, unit: 'ms', higherIsWorse: true },
        { id: 'live-throttle', title: 'DynamoDB read throttles', render: 'chart', namespace: 'AWS/DynamoDB', metricName: 'ReadThrottleEvents', dimensions: ddbDims, unit: '' },
        { id: 'live-timeouts', title: 'Payment timeouts', render: 'stat', namespace: 'Landfall/Payments', metricName: 'PaymentTimeoutCount', dimensions: payDims, unit: '', higherIsWorse: true },
      ];
    }
    return [
      { id: 'live-5xx', title: 'CloudFront 5xx %', render: 'chart', namespace: 'AWS/CloudFront', metricName: '5xxErrorRate', dimensions: cfDims, unit: '%', higherIsWorse: true },
      { id: 'live-p99', title: 'Origin latency p99 (ms)', render: 'chart', namespace: 'AWS/CloudFront', metricName: 'OriginLatencyP99', dimensions: cfDims, unit: 'ms', higherIsWorse: true },
      { id: 'live-rps', title: 'Requests / min', render: 'chart', namespace: 'AWS/CloudFront', metricName: 'RequestCount', dimensions: cfDims, unit: '' },
      { id: 'live-cache', title: 'Cache hit rate', render: 'stat', namespace: 'AWS/CloudFront', metricName: 'CacheHitRate', dimensions: cfDims, unit: '%' },
      { id: 'live-healthy', title: 'Healthy origins', render: 'stat', namespace: 'AWS/ApplicationELB', metricName: 'HealthyHostCount', dimensions: albDims, unit: '/6', higherIsWorse: false },
    ];
  }

  async getWidgets(slug: string, incidentId: string, profile = 'cloudfront'): Promise<{ widgets: LiveWidget[]; fetchedAt: string }> {
    const tenantId = await this.resolveTenantId(slug);
    const now = Date.now();
    // 20260906-204144-data-source-sdk (T047): the source's own `toSeries` shapes every
    // answer; resolved once per call, not once per widget.
    const adapters = await shapeAdaptersFor(this.signals, { tenantId, actorId: ACTOR, incidentId }, SOURCE);
    const widgets = await Promise.all(
      this.defs(profile).map((d) => this.buildWidget(d, tenantId, incidentId, now, adapters)),
    );
    return { widgets, fetchedAt: new Date(now).toISOString() };
  }

  private async buildWidget(d: MetricDef, tenantId: string, incidentId: string, now: number, adapters: ShapeAdapters): Promise<LiveWidget> {
    const result = await this.signals.invoke(
      SOURCE,
      'getMetricStatistics',
      {
        Namespace: d.namespace,
        MetricName: d.metricName,
        Dimensions: d.dimensions,
        StartTime: new Date(now - WINDOW_MS),
        EndTime: new Date(now),
        Period: 60,
        Statistics: ['Average'],
      },
      { tenantId, actorId: ACTOR },
      incidentId,
    );

    const series = seriesOf(adapters, result.raw);
    const points: Point[] = series ? series[0].points.map((p) => ({ t: p.t, v: p.v })) : fallbackPoints(result.raw, now);

    if (points.length === 0) {
      return { id: d.id, type: d.render, title: d.title, status: 'no-data', data: {}, resource: `live · cloudwatch/${d.metricName}`, unit: d.unit };
    }

    const resource = `live · cloudwatch/${d.metricName}`;
    if (d.render === 'stat') {
      const value = round2(points[points.length - 1].v);
      const prev = points.length > 1 ? points[points.length - 2].v : value;
      const delta = round2(value - prev);
      const trend = delta > 0.01 ? 'up' : delta < -0.01 ? 'down' : 'flat';
      return {
        id: d.id, type: 'stat', title: d.title, status: 'rendered',
        data: { value, unit: d.unit, decimals: d.unit === '/6' ? 0 : 1, delta: Math.abs(delta), trend },
        resource, unit: d.unit,
      };
    }
    return {
      id: d.id, type: 'chart', title: d.title, status: 'rendered',
      data: { series: [{ label: d.metricName, points: points.map((p) => ({ t: p.t, v: round2(p.v) })) }] },
      resource, unit: d.unit,
    };
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Structural fallback when the source offered no `toSeries`: the raw CloudWatch statistics answer, ascending. */
function fallbackPoints(raw: unknown, now: number): Point[] {
  const datapoints = (raw as { Datapoints?: Array<{ Timestamp?: string | Date; Average?: number }> } | undefined)?.Datapoints ?? []; // vendor-fallback: only reached when the source has no shape adapter.
  return datapoints
    .map((p) => ({ t: new Date(p.Timestamp ?? now).toISOString(), v: Number(p.Average ?? 0) }))
    .sort((a, b) => a.t.localeCompare(b.t));
}
