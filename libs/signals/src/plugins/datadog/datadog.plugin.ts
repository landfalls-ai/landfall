// Datadog read-only source plugin (feature 002, US2).
//
// Backs read operations with `@datadog/datadog-api-client`, configured with a
// base URL so it targets the mock Datadog endpoint in the sim and real Datadog
// in prod. Read APIs only: v1 `MetricsApi.queryMetrics` and `LogsApi.listLogs`
// (FR-006/FR-007). No mutation is possible through this plugin.
//
// 20260906-204144-data-source-sdk (T029): two native DISCOVER operations join them,
// `listMetrics` (v1 `MetricsApi.listActiveMetrics`, `GET /api/v1/metrics`) and
// `listLogIndexes` (`LogsIndexesApi.listLogIndexes`, `GET /api/v1/logs/config/indexes`;
// the pinned client, 1.60.0, hosts the log-index API under `v1`), so both canonical
// `list`/`streams` calls exist. The `metrics`/`logs` capability objects delegate every
// canonical call to `invoke()` with Datadog's own operation and params.
//
// RAW passthrough: each operation returns the Datadog API response object
// **verbatim** as `RawResult.raw` — no normalization into a common shape.

import { client, v1 } from '@datadog/datadog-api-client';

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { epochToIso, type LogEntry, type RawSeries } from '../../model/shapes';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource, MetricsCapability, MetricsSource } from '../kinds';
import { rawResult } from '../plugin';
import { asArray, finiteNumber, isRecord, sortEntries, sortPoints, stringLabels } from '../shape-utils';

/** Base URL + API/app keys the Datadog client is built from. */
export interface DatadogPluginConfig {
  apiBase: string;
  apiKey: string;
  appKey: string;
  /** specs/107-url-read-time-revalidation (M3/M8): injected fetch (core-api's
   * `guardedFetch` in production; tests inject a fake). Defaults to the
   * SDK's own isomorphic-fetch transport when absent, so a caller that never
   * threads this (any pre-existing test) is unaffected. */
  fetchImpl?: typeof fetch;
}

/** How far back `listMetrics` scans for active metrics when the caller gives no `from`. */
const DEFAULT_ACTIVE_LOOKBACK_S = 60 * 60;

/** Coerce a param value to a `Date` (Datadog logs time bounds). */
function toDate(value: unknown): Date {
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return new Date(value);
  }
  return new Date(0);
}

/** Coerce a param value to a number (Datadog metrics epoch-second bounds). */
function toNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const asNumber = Number(value);
    return Number.isNaN(asNumber) ? Math.floor(Date.parse(value) / 1000) : asNumber;
  }
  return 0;
}

/**
 * Read-only plugin for the `datadog` source. OWNS the credentialed Datadog API
 * client; neither the client nor the keys are exposed to callers. Operations
 * return the Datadog response verbatim.
 */
export class DatadogPlugin implements MetricsSource, LogsSource {
  readonly source = 'datadog';

  /** 20260906-204144-data-source-sdk: per-operation time-range vocabulary (research R1),
   * static and registered at module load so `windowDescriptorFor` needs no instance. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    queryMetrics: { start: 'from', end: 'to', format: 'epoch-s' },
    listLogs: { start: 'from', end: 'to', format: 'iso' },
  };

  /** 20260906-204144-data-source-sdk (T029): the canonical capability objects; every call
   * delegates to `invoke()`. `metrics.range` takes `expr` (a Datadog metrics query). */
  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;

  private readonly metricsApi: v1.MetricsApi;
  private readonly logsApi: v1.LogsApi;
  private readonly logsIndexesApi: v1.LogsIndexesApi;

  constructor(config: DatadogPluginConfig) {
    const configuration = client.createConfiguration({
      authMethods: {
        apiKeyAuth: config.apiKey,
        appKeyAuth: config.appKey,
      },
      baseServer: new client.ServerConfiguration(config.apiBase, {}),
      // specs/107-url-read-time-revalidation (M3/M8):
      //   - `fetch`: the SDK's `ConfigurationParameters.fetch` is the correct,
      //     minimal injection point — `Configuration.httpApi` is READONLY
      //     (set once inside `createConfiguration`, never reassignable after
      //     construction), so a guard can only be installed HERE, not via a
      //     custom `HttpLibrary` assigned post-construction as an earlier
      //     draft of this story assumed.
      //   - `httpConfig.compress: false`: the SDK's isomorphic-fetch transport
      //     defaults `compress` to `true` and sets `Accept-Encoding:
      //     gzip,deflate` accordingly. `safeFetch`/`guardedFetch` performs NO
      //     content-decoding (it reads raw bytes into a UTF-8 string), so
      //     guarding this SDK without disabling compression means every
      //     Datadog response arrives as gzip bytes decoded as UTF-8 and fails
      //     to parse — a real regression the review caught (M3). Setting
      //     `compress: false` makes the SDK send `Accept-Encoding: identity`
      //     instead, so the guard sees exactly the bytes it can read.
      ...(config.fetchImpl ? { fetch: config.fetchImpl, httpConfig: { compress: false } } : {}),
    });
    this.metricsApi = new v1.MetricsApi(configuration);
    this.logsApi = new v1.LogsApi(configuration);
    this.logsIndexesApi = new v1.LogsIndexesApi(configuration);

    this.metrics = {
      window: DatadogPlugin.WINDOWS['queryMetrics'],
      toSeries: (raw) => DatadogPlugin.toSeries(raw),
      // Datadog's active-metrics listing filters by tag, not by name; `match` is passed
      // as that tag filter (its closest native filter). `namespace` has no Datadog
      // counterpart and is not sent.
      list: (filter, ctx) => this.invoke('listMetrics', filter.match ? { tagFilter: filter.match } : {}, ctx),
      range: (q, ctx) =>
        this.invoke('queryMetrics', applyWindow(this.metrics.window, { query: q.expr ?? '' }, q.window), ctx),
    };
    this.logs = {
      window: DatadogPlugin.WINDOWS['listLogs'],
      toEntries: (raw) => DatadogPlugin.toEntries(raw),
      streams: (_filter, ctx) => this.invoke('listLogIndexes', {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'listLogs',
          applyWindow(this.logs.window, { query: q.query, ...(q.limit ? { limit: q.limit } : {}) }, q.window),
          ctx,
        ),
    };
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'queryMetrics',
        kind: 'metrics',
        canonical: 'range',
        window: DatadogPlugin.WINDOWS['queryMetrics'],
        description: 'Datadog v1 query timeseries points — MetricsQueryResponse.',
        params: {
          from: 'epoch seconds (start)',
          to: 'epoch seconds (end)',
          query: 'e.g. avg:aws.cloudfront.5xx_error_rate{*}',
        },
      },
      {
        operation: 'listLogs',
        kind: 'logs',
        canonical: 'range',
        window: DatadogPlugin.WINDOWS['listLogs'],
        description: 'Datadog v1 logs search — LogsListResponse.',
        params: {
          query: 'log search query',
          from: 'RFC3339 or epoch (start)',
          to: 'RFC3339 or epoch (end)',
          limit: 'optional max logs',
        },
      },
      {
        operation: 'listMetrics',
        kind: 'metrics',
        canonical: 'list',
        description: 'Datadog v1 GET /api/v1/metrics: DISCOVER the metric names active since `from` (MetricsListResponse).',
        params: {
          from: 'optional epoch seconds; metrics active since then (default: one hour ago)',
          host: 'optional hostname filter',
          tagFilter: 'optional tag filter, e.g. env:prod',
        },
      },
      {
        operation: 'listLogIndexes',
        kind: 'logs',
        canonical: 'streams',
        description: 'Datadog GET /api/v1/logs/config/indexes: DISCOVER the log indexes that exist (LogsIndexListResponse).',
        params: {},
      },
    ];
  }

  /**
   * 20260906-204144-data-source-sdk (research R2, T040): shaped view over a v1
   * `queryMetrics` payload (`series[].pointlist` of `[epochMs, value]`, null gaps skipped).
   * `undefined` for any other payload. Moved here from the dashboard engine's planner.
   */
  static toSeries(raw: unknown): RawSeries[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['series'])) return undefined;
    const series = asArray(raw['series']);
    if (!series.some((s) => isRecord(s) && Array.isArray(s['pointlist']))) return undefined;
    return series.flatMap((s) => {
      if (!isRecord(s)) return [];
      const points = asArray(s['pointlist']).flatMap((p) => {
        if (!Array.isArray(p) || p.length < 2) return [];
        const t = epochToIso(p[0]);
        const v = finiteNumber(p[1]);
        return t && v !== undefined ? [{ t, v }] : [];
      });
      const label = String(s['scope'] ?? s['metric'] ?? s['expression'] ?? 'series');
      const unit = datadogUnit(s['unit']);
      return [{ label, ...(unit ? { unit } : {}), points: sortPoints(points) }];
    });
  }

  /**
   * 20260906-204144-data-source-sdk (T040): shaped view over a log search payload, in the
   * v1 client shape (`logs[].content.{timestamp,message}`) or the v2 wire shape
   * (`data[].attributes.{timestamp,message}`); `undefined` for anything else.
   */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    if (!isRecord(raw)) return undefined;
    const list = Array.isArray(raw['logs']) ? asArray(raw['logs']) : Array.isArray(raw['data']) ? asArray(raw['data']) : undefined;
    if (!list) return undefined;
    const entries: LogEntry[] = [];
    for (const item of list) {
      if (!isRecord(item)) continue;
      const body = isRecord(item['content']) ? item['content'] : isRecord(item['attributes']) ? item['attributes'] : undefined;
      if (!body) continue;
      const t = epochToIso(body['timestamp']);
      if (!t || typeof body['message'] !== 'string') continue;
      const labels = stringLabels({ service: body['service'], status: body['status'], host: body['host'] });
      entries.push({ t, line: body['message'], ...(labels ? { labels } : {}), ...(typeof body['service'] === 'string' ? { stream: body['service'] } : {}) });
    }
    return sortEntries(entries);
  }

  async invoke(
    operation: string,
    params: Record<string, unknown>,
    _ctx: TenantContext,
  ): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  /** Route to the Datadog read API and return its response verbatim. */
  private async dispatch(
    operation: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (operation) {
      case 'queryMetrics':
        return this.metricsApi.queryMetrics({
          from: toNumber(params['from']),
          to: toNumber(params['to']),
          query: String(params['query'] ?? ''),
        });
      case 'listLogs':
        return this.logsApi.listLogs({
          body: {
            query: String(params['query'] ?? '*'),
            time: {
              from: toDate(params['from']),
              to: toDate(params['to']),
            },
            ...(params['limit'] != null
              ? { limit: Number(params['limit']) }
              : {}),
          },
        });
      case 'listMetrics':
        return this.metricsApi.listActiveMetrics({
          from: params['from'] != null ? toNumber(params['from']) : Math.floor(Date.now() / 1000) - DEFAULT_ACTIVE_LOOKBACK_S,
          ...(typeof params['host'] === 'string' ? { host: params['host'] } : {}),
          ...(typeof params['tagFilter'] === 'string' ? { tagFilter: params['tagFilter'] } : {}),
        });
      case 'listLogIndexes':
        return this.logsIndexesApi.listLogIndexes();
      default:
        throw new Error(`Unknown datadog operation: ${operation}`);
    }
  }
}

/** A Datadog series unit: a plain string, or the client's `[{ name, shortName }]` list. */
function datadogUnit(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined;
  const first = asArray(value)[0];
  if (!isRecord(first)) return undefined;
  const name = first['shortName'] ?? first['short_name'] ?? first['name'];
  return typeof name === 'string' && name ? name : undefined;
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('datadog', DatadogPlugin.WINDOWS);
