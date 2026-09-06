// Datadog read-only source plugin (feature 002, US2).
//
// Backs read operations with `@datadog/datadog-api-client`, configured with a
// base URL so it targets the mock Datadog endpoint in the sim and real Datadog
// in prod. Read APIs only: v1 `MetricsApi.queryMetrics` and `LogsApi.listLogs`
// (FR-006/FR-007). No mutation is possible through this plugin.
//
// RAW passthrough: each operation returns the Datadog API response object
// **verbatim** as `RawResult.raw` — no normalization into a common shape.

import { client, v1 } from '@datadog/datadog-api-client';

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { registerWindows, type WindowSpec } from '../../model/window';
import { rawResult, type SourcePlugin } from '../plugin';

/** Base URL + API/app keys the Datadog client is built from. */
export interface DatadogPluginConfig {
  apiBase: string;
  apiKey: string;
  appKey: string;
}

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
export class DatadogPlugin implements SourcePlugin {
  readonly source = 'datadog';

  /** 20260906-204144-data-source-sdk: per-operation time-range vocabulary (research R1),
   * static and registered at module load so `windowDescriptorFor` needs no instance. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    queryMetrics: { start: 'from', end: 'to', format: 'epoch-s' },
    listLogs: { start: 'from', end: 'to', format: 'iso' },
  };

  private readonly metricsApi: v1.MetricsApi;
  private readonly logsApi: v1.LogsApi;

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
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'queryMetrics',
        kind: 'metrics',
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
        window: DatadogPlugin.WINDOWS['listLogs'],
        description: 'Datadog v1 logs search — LogsListResponse.',
        params: {
          query: 'log search query',
          from: 'RFC3339 or epoch (start)',
          to: 'RFC3339 or epoch (end)',
          limit: 'optional max logs',
        },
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
      default:
        throw new Error(`Unknown datadog operation: ${operation}`);
    }
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('datadog', DatadogPlugin.WINDOWS);
