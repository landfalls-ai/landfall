// Prometheus read-only source plugin (20260824-otel-collector, US2, T025).
//
// Backs its four operations with Prometheus's own documented HTTP API
// (https://prometheus.io/docs/prometheus/latest/querying/api/) — the same host the integrations
// wizard's `verify()` already calls (`prometheus-adapter.ts`), so no new credential-handling shape
// is introduced. `listMetrics` is the DISCOVER operation the agent's `discover_metrics` tool
// hardcodes the name of (`libs/diagnosis-agent/src/tools.mjs` — contracts/prometheus-signal-
// plugin.md, research.md R10): a plugin advertising any other name for it is simply unreachable
// from that tool, so this name is not cosmetic.
//
// RAW passthrough: every operation returns Prometheus's JSON response verbatim as
// `RawResult.raw` — no cross-provider normalization (contracts/prometheus-signal-plugin.md,
// mirrors every other plugin in this directory).
//
// Error direction (contracts/prometheus-signal-plugin.md, corrected during the senior design
// review): `invoke()` THROWS on an unknown operation or a provider/transport failure. It does
// NOT catch its own failures into a healthy-looking empty result — `PluginRegistry.invoke()`
// (libs/signals/src/registry/registry.ts) is what catches this into a `partial: true` envelope,
// which is the whole point of the graceful-degradation design: "degraded" must stay
// distinguishable from "fine, nothing there".

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { epochToIso, type RawSeries } from '../../model/shapes';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { MetricsCapability, MetricsSource } from '../kinds';
import { rawResult } from '../plugin';
import { asArray, finiteNumber, isRecord, promLabel, sortPoints } from '../shape-utils';

/**
 * Base URL (for this deployment, the compose-internal `http://prometheus:9090` — spec.md's
 * Assumptions section records this as a real limitation of Prometheus as a *customer-facing*
 * source: a customer's own Prometheus is typically not reachable from Landfall) plus optional
 * bearer/basic auth for a customer's protected instance.
 */
export interface PrometheusPluginConfig {
  baseUrl: string;
  /** Sent as `Authorization: Bearer <token>` when present. Mutually exclusive with basic auth in
   * practice (a caller supplying both gets the bearer token — Prometheus itself accepts only one
   * `Authorization` header), but this plugin does not enforce that; the wizard's config schema
   * (`prometheus-adapter.ts`) is where that choice is made. */
  bearerToken?: string;
  basicAuth?: { username: string; password: string };
}

/** How far back `listMetrics`/`listAlerts` default to scanning when the caller gives no bound. */
const DEFAULT_LOOKBACK_MINUTES = 60;

/**
 * Read-only plugin for the `prometheus` source. OWNS the credentialed `bearerToken`/`basicAuth`;
 * neither is ever exposed to a caller. Operations return Prometheus's JSON API response verbatim.
 */
export class PrometheusPlugin implements MetricsSource {
  readonly source = 'prometheus';

  /** 20260906-204144-data-source-sdk: per-operation time-range vocabulary (research R1),
   * static and registered at module load so `windowDescriptorFor` needs no instance. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    rangeQuery: { start: 'start', end: 'end', step: 'step', format: 'iso', stepFormat: 'duration' },
  };

  /** 20260906-204144-data-source-sdk (T030): the canonical metrics capability; every call
   * delegates to `invoke()`. `range`/`instant` take `expr` (PromQL); `step` is seconds and
   * is encoded as Prometheus's duration string. */
  readonly metrics: MetricsCapability;

  private readonly baseUrl: string;
  private readonly bearerToken?: string;
  private readonly basicAuth?: { username: string; password: string };
  private readonly fetchImpl: typeof fetch;

  constructor(config: PrometheusPluginConfig, fetchImpl: typeof fetch = fetch) {
    this.metrics = {
      window: PrometheusPlugin.WINDOWS['rangeQuery'],
      toSeries: (raw) => PrometheusPlugin.toSeries(raw),
      list: (filter, ctx) => this.invoke('listMetrics', filter.match ? { match: filter.match } : {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'rangeQuery',
          applyWindow(
            this.metrics.window,
            { promql: q.expr ?? '', ...(q.step ? { step: `${q.step}s` } : {}) },
            q.window,
          ),
          ctx,
        ),
      instant: (q, ctx) =>
        this.invoke(
          'instantQuery',
          { promql: q.expr ?? '', ...(q.atMs ? { time: new Date(q.atMs).toISOString() } : {}) },
          ctx,
        ),
    };
    // Trailing slash stripped so `${this.baseUrl}/api/v1/...` never doubles up — the same
    // defensive trim `sentryApiBase`/`coralogixApiBase` apply in tenant-credential-resolver.ts.
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.bearerToken = config.bearerToken;
    this.basicAuth = config.basicAuth;
    this.fetchImpl = fetchImpl;
  }

  operations(): OperationDescriptor[] {
    return [
      {
        // The exact name `discover_metrics` (libs/diagnosis-agent/src/tools.mjs) hardcodes —
        // DO NOT RENAME. Any other name makes this plugin invisible to that tool.
        operation: 'listMetrics',
        kind: 'metrics',
        canonical: 'list',
        description:
          "Prometheus's /api/v1/label/__name__/values — DISCOVER what metric names exist before querying.",
        params: {
          match: 'optional PromQL series-selector to filter which metric names are returned',
        },
      },
      {
        operation: 'instantQuery',
        kind: 'metrics',
        description: "Prometheus's /api/v1/query — evaluate a PromQL expression at a single point in time.",
        params: {
          promql: 'PromQL expression',
          time: 'optional RFC3339 or unix-timestamp evaluation instant (default: now)',
        },
      },
      {
        operation: 'rangeQuery',
        kind: 'metrics',
        canonical: 'range',
        window: PrometheusPlugin.WINDOWS['rangeQuery'],
        description:
          "Prometheus's /api/v1/query_range — evaluate a PromQL expression over a time range, for correlating a metric against an incident's window.",
        params: {
          promql: 'PromQL expression',
          start: 'RFC3339 or unix-timestamp range start',
          end: 'RFC3339 or unix-timestamp range end',
          step: "query resolution step width, e.g. '15s'",
        },
      },
      {
        operation: 'listAlerts',
        kind: 'metrics',
        description:
          "Prometheus's /api/v1/alerts — currently-firing alerts, independent of whether one has already triggered a Landfall incident.",
        params: {},
      },
    ];
  }

  /**
   * 20260906-204144-data-source-sdk (research R2, T040): shaped view over a Prometheus
   * API payload, `data.result[]` as a `matrix` (`values: [[epochS, "v"], ...]`) or a
   * `vector` (`value: [epochS, "v"]`), one series per result labeled `name{k=v,...}`.
   * A Loki `streams` result carries log lines in the value slot and is never a series.
   * `undefined` for any other payload. Moved here from the dashboard engine's planner.
   */
  static toSeries(raw: unknown): RawSeries[] | undefined {
    if (!isRecord(raw) || !isRecord(raw['data'])) return undefined;
    const data = raw['data'];
    if (data['resultType'] === 'streams' || !Array.isArray(data['result'])) return undefined;
    const result = asArray(data['result']);
    const known = data['resultType'] === 'matrix' || data['resultType'] === 'vector';
    if (!known && !result.some((x) => isRecord(x) && (Array.isArray(x['values']) || Array.isArray(x['value'])))) return undefined;
    return result
      .flatMap((x) => {
        if (!isRecord(x)) return [];
        const rows = Array.isArray(x['values']) ? asArray(x['values']) : Array.isArray(x['value']) ? [x['value']] : [];
        const points = rows.flatMap((p) => {
          if (!Array.isArray(p) || p.length < 2) return [];
          const t = epochToIso(p[0]);
          const v = finiteNumber(p[1]);
          return t && v !== undefined ? [{ t, v }] : [];
        });
        return [{ label: promLabel(x['metric']), points: sortPoints(points) }];
      })
      .filter((s) => s.points.length > 0);
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'listMetrics':
        return this.listMetrics(params);
      case 'instantQuery':
        return this.instantQuery(params);
      case 'rangeQuery':
        return this.rangeQuery(params);
      case 'listAlerts':
        return this.listAlerts();
      default:
        // THROWS — the registry catches this into a `partial` envelope (see header). Never
        // return a healthy-looking empty result for an unknown operation.
        throw new Error(`Unknown prometheus operation: ${operation}`);
    }
  }

  private async listMetrics(params: Record<string, unknown>): Promise<unknown> {
    const url = new URL(`${this.baseUrl}/api/v1/label/__name__/values`);
    const match = typeof params['match'] === 'string' ? params['match'] : undefined;
    if (match) url.searchParams.set('match[]', match);
    return this.get(url);
  }

  private async instantQuery(params: Record<string, unknown>): Promise<unknown> {
    const promql = typeof params['promql'] === 'string' ? params['promql'] : '';
    const url = new URL(`${this.baseUrl}/api/v1/query`);
    url.searchParams.set('query', promql);
    const time = typeof params['time'] === 'string' ? params['time'] : undefined;
    if (time) url.searchParams.set('time', time);
    return this.get(url);
  }

  private async rangeQuery(params: Record<string, unknown>): Promise<unknown> {
    const promql = typeof params['promql'] === 'string' ? params['promql'] : '';
    const now = Date.now();
    const start =
      typeof params['start'] === 'string'
        ? params['start']
        : new Date(now - DEFAULT_LOOKBACK_MINUTES * 60_000).toISOString();
    const end = typeof params['end'] === 'string' ? params['end'] : new Date(now).toISOString();
    const step = typeof params['step'] === 'string' && params['step'] ? params['step'] : '15s';

    const url = new URL(`${this.baseUrl}/api/v1/query_range`);
    url.searchParams.set('query', promql);
    url.searchParams.set('start', start);
    url.searchParams.set('end', end);
    url.searchParams.set('step', step);
    return this.get(url);
  }

  private async listAlerts(): Promise<unknown> {
    return this.get(new URL(`${this.baseUrl}/api/v1/alerts`));
  }

  private async get(url: URL): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (this.bearerToken) {
      headers['Authorization'] = `Bearer ${this.bearerToken}`;
    } else if (this.basicAuth) {
      const encoded = Buffer.from(`${this.basicAuth.username}:${this.basicAuth.password}`).toString('base64');
      headers['Authorization'] = `Basic ${encoded}`;
    }
    const res = await this.fetchImpl(url.toString(), { headers });
    if (!res.ok) {
      throw new Error(`Prometheus HTTP ${res.status}`);
    }
    return res.json();
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('prometheus', PrometheusPlugin.WINDOWS);
