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
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource, MetricsCapability, MetricsSource } from '../kinds';
import { rawResult } from '../plugin';

/** Base URL + API/app keys the Datadog client is built from. */
export interface DatadogPluginConfig {
  apiBase: string;
  apiKey: string;
  appKey: string;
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
    });
    this.metricsApi = new v1.MetricsApi(configuration);
    this.logsApi = new v1.LogsApi(configuration);
    this.logsIndexesApi = new v1.LogsIndexesApi(configuration);

    this.metrics = {
      window: DatadogPlugin.WINDOWS['queryMetrics'],
      // Datadog's active-metrics listing filters by tag, not by name; `match` is passed
      // as that tag filter (its closest native filter). `namespace` has no Datadog
      // counterpart and is not sent.
      list: (filter, ctx) => this.invoke('listMetrics', filter.match ? { tagFilter: filter.match } : {}, ctx),
      range: (q, ctx) =>
        this.invoke('queryMetrics', applyWindow(this.metrics.window, { query: q.expr ?? '' }, q.window), ctx),
    };
    this.logs = {
      window: DatadogPlugin.WINDOWS['listLogs'],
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

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('datadog', DatadogPlugin.WINDOWS);
