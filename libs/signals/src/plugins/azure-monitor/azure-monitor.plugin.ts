// Azure Monitor read-only source plugin (story #278, epic #275).
//
// Backs read operations against Azure Resource Manager (`management.azure.com`) via direct
// `fetch`, matching `AzureIntegrationAdapter.verify()`'s existing precedent — no Azure SDK
// dependency (Principle I, research.md R1).
//
// senior design review M1 (2026-09-11): Log Analytics is queried through ARM's own
// proxied `api/query` route, NOT `api.loganalytics.io` — that host requires a
// DIFFERENT token audience than the ARM-scoped token every other operation here uses,
// and no role assignment can fix an audience mismatch. One token, one host, for all
// four operations (research.md R3).
//
// RAW passthrough: every operation returns Azure's JSON response verbatim as
// `RawResult.raw` — no normalization into a common shape (feature 013 FR-005).

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { type LogEntry, type RawSeries } from '../../model/shapes';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource, MetricsCapability, MetricsSource } from '../kinds';
import { rawResult } from '../plugin';
import { asArray, finiteNumber, isRecord, sortEntries, sortPoints } from '../shape-utils';

/** Base URL + the already-exchanged ARM-scoped bearer token. No secret (client secret)
 * reaches this type — only the token, held for the plugin's lifetime (FR-014). */
export interface AzureMonitorPluginConfig {
  accessToken: string;
  /** Override for `https://management.azure.com` — test-only. */
  armBase?: string;
}

const DEFAULT_ARM_BASE = 'https://management.azure.com';

function workspaceResourceId(params: Record<string, unknown>): string {
  const subscriptionId = String(params['subscriptionId'] ?? '');
  const resourceGroup = String(params['resourceGroup'] ?? '');
  const workspaceName = String(params['workspaceName'] ?? '');
  return `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}/providers/Microsoft.OperationalInsights/workspaces/${workspaceName}`;
}

/**
 * Read-only plugin for the `azure-monitor` source (research.md R0/S1 — distinct from
 * `AzureIntegrationAdapter.id`/`AzureMonitorSourceFactory.integrationId`/`.proxyKey`, which
 * all stay `'azure'`). OWNS the credentialed bearer token; never exposed to callers.
 */
export class AzureMonitorPlugin implements MetricsSource, LogsSource {
  readonly source = 'azure-monitor';

  /** 20260906-204144-data-source-sdk: per-operation time-range vocabulary. `queryMetrics`/
   * `queryLogs` declare SYNTHETIC `timespanStart`/`timespanEnd` params (senior design review
   * M4) — Azure's real APIs take one combined `timespan=<start>/<end>` string, which this
   * codebase's `WindowSpec`/`applyWindow` cannot represent directly; `dispatch()` composes
   * them into the real param immediately before the HTTP call. `discover`/`discoverLogs`
   * carry no key at all (pure listing calls) — omitted, never written as `undefined`. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    queryMetrics: { start: 'timespanStart', end: 'timespanEnd', format: 'iso' },
    queryLogs: { start: 'timespanStart', end: 'timespanEnd', format: 'iso' },
  };

  /** 20260906-204144-data-source-sdk: the canonical capability objects; every call delegates
   * to `invoke()`. `discoverLogs`/`queryLogs` share the SAME `subscriptionId`/`resourceGroup`/
   * `workspaceName` addressing (senior design review S3 — fixed for free by the M1 ARM-only
   * design). */
  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;

  private readonly armBase: string;
  private readonly accessToken: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: AzureMonitorPluginConfig, fetchImpl: typeof fetch = fetch) {
    this.armBase = config.armBase ?? DEFAULT_ARM_BASE;
    this.accessToken = config.accessToken;
    this.fetchImpl = fetchImpl;

    this.metrics = {
      window: AzureMonitorPlugin.WINDOWS['queryMetrics'],
      toSeries: (raw) => AzureMonitorPlugin.toSeries(raw),
      list: (filter, ctx) => this.invoke('discover', filter.match ? { resourceUri: filter.match } : {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'queryMetrics',
          applyWindow(this.metrics.window, { ...(q.selector ?? {}), expr: q.expr }, q.window),
          ctx,
        ),
    };
    this.logs = {
      window: AzureMonitorPlugin.WINDOWS['queryLogs'],
      toEntries: (raw) => AzureMonitorPlugin.toEntries(raw),
      streams: (filter, ctx) => this.invoke('discoverLogs', { ...filter }, ctx),
      range: (q, ctx) => this.invoke('queryLogs', applyWindow(this.logs.window, { query: q.query }, q.window), ctx),
    };
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'discover',
        kind: 'metrics',
        canonical: 'list',
        description: 'Azure Monitor metricDefinitions — DISCOVER available metrics for a resource.',
        params: { resourceUri: 'the ARM resource URI to list metric definitions for' },
      },
      {
        operation: 'queryMetrics',
        kind: 'metrics',
        canonical: 'range',
        window: AzureMonitorPlugin.WINDOWS['queryMetrics'],
        description: 'Azure Monitor metrics — a metric time-series for a resource.',
        params: {
          resourceUri: 'the ARM resource URI to query metrics for',
          metricnames: 'comma-separated Azure Monitor metric names',
          interval: 'optional ISO 8601 duration (resolution)',
          timespanStart: 'synthetic — window start, composed into the real Azure `timespan` param',
          timespanEnd: 'synthetic — window end, composed into the real Azure `timespan` param',
        },
      },
      {
        operation: 'discoverLogs',
        kind: 'logs',
        canonical: 'streams',
        description: "Log Analytics 'Tables - List' — DISCOVER tables with recent data in a workspace.",
        params: {
          subscriptionId: 'the workspace subscription',
          resourceGroup: 'the workspace resource group',
          workspaceName: 'the Log Analytics workspace name',
        },
      },
      {
        operation: 'queryLogs',
        kind: 'logs',
        canonical: 'range',
        window: AzureMonitorPlugin.WINDOWS['queryLogs'],
        description:
          'Log Analytics KQL query, via the Azure Resource Manager query proxy (same ARM token as every other operation — senior design review M1).',
        params: {
          subscriptionId: 'the workspace subscription (same triple discoverLogs takes)',
          resourceGroup: 'the workspace resource group',
          workspaceName: 'the Log Analytics workspace name',
          query: 'KQL query string',
          timespanStart: 'synthetic — window start, composed into the real Azure `timespan` param',
          timespanEnd: 'synthetic — window end, composed into the real Azure `timespan` param',
        },
      },
    ];
  }

  /**
   * 20260906-204144-data-source-sdk (research R2, T040): shaped view over an Azure Monitor
   * metrics response (`value[].timeseries[].data[]`). `undefined` for any other payload.
   */
  static toSeries(raw: unknown): RawSeries[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['value'])) return undefined;
    const series: RawSeries[] = [];
    for (const entry of asArray(raw['value'])) {
      if (!isRecord(entry) || !Array.isArray(entry['timeseries'])) continue;
      const label = isRecord(entry['name']) && typeof entry['name']['value'] === 'string' ? entry['name']['value'] : 'series';
      const points = asArray(entry['timeseries']).flatMap((ts) => {
        if (!isRecord(ts) || !Array.isArray(ts['data'])) return [];
        return asArray(ts['data']).flatMap((d) => {
          if (!isRecord(d)) return [];
          const t = typeof d['timeStamp'] === 'string' ? d['timeStamp'] : undefined;
          const v = finiteNumber(d['average'] ?? d['total'] ?? d['count'] ?? d['minimum'] ?? d['maximum']);
          return t && v !== undefined ? [{ t, v }] : [];
        });
      });
      series.push({ label, points: sortPoints(points) });
    }
    return series.length ? series : undefined;
  }

  /**
   * Shaped view over a Log Analytics query response (`tables[0].rows`, field names from
   * `tables[0].columns`). Locates a `TimeGenerated`-named column for `t`; joins the
   * remaining columns into `line`. `undefined` for any other payload.
   */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['tables']) || !raw['tables'].length) return undefined;
    const table = raw['tables'][0];
    if (!isRecord(table) || !Array.isArray(table['columns']) || !Array.isArray(table['rows'])) return undefined;
    const columnNames = asArray(table['columns']).map((c) => (isRecord(c) && typeof c['name'] === 'string' ? c['name'] : ''));
    const timeIdx = columnNames.findIndex((n) => n === 'TimeGenerated');
    if (timeIdx < 0) return undefined;
    const entries: LogEntry[] = [];
    for (const row of asArray(table['rows'])) {
      if (!Array.isArray(row)) continue;
      const t = typeof row[timeIdx] === 'string' ? row[timeIdx] : undefined;
      if (!t) continue;
      const line = columnNames
        .map((name, i) => (i === timeIdx ? undefined : `${name}=${String(row[i])}`))
        .filter((v): v is string => v !== undefined)
        .join(' ');
      entries.push({ t, line });
    }
    return sortEntries(entries);
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  private authHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${this.accessToken}` };
  }

  /** Compose the two synthetic window params into Azure's real combined `timespan` string
   * (senior design review M4). Returns `undefined` when neither bound is present. */
  private timespanOf(params: Record<string, unknown>): string | undefined {
    const start = params['timespanStart'];
    const end = params['timespanEnd'];
    if (start === undefined && end === undefined) return undefined;
    return `${String(start ?? '')}/${String(end ?? '')}`;
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'discover':
        return this.get(`${this.armBase}${this.resourceUriOf(params)}/providers/Microsoft.Insights/metricDefinitions?api-version=2018-01-01`);
      case 'queryMetrics': {
        const query = new URLSearchParams({ 'api-version': '2018-01-01' });
        if (typeof params['metricnames'] === 'string') query.set('metricnames', params['metricnames']);
        const timespan = this.timespanOf(params);
        if (timespan) query.set('timespan', timespan);
        if (typeof params['interval'] === 'string') query.set('interval', params['interval']);
        return this.get(`${this.armBase}${this.resourceUriOf(params)}/providers/Microsoft.Insights/metrics?${query.toString()}`);
      }
      case 'discoverLogs':
        return this.get(`${this.armBase}${workspaceResourceId(params)}/tables?api-version=2022-10-01`);
      case 'queryLogs': {
        const body: Record<string, unknown> = { query: String(params['query'] ?? '') };
        const timespan = this.timespanOf(params);
        if (timespan) body['timespan'] = timespan;
        return this.sendJson(`${this.armBase}${workspaceResourceId(params)}/api/query?api-version=2017-10-01`, body);
      }
      default:
        throw new Error(`Unknown azure-monitor operation: ${operation}`);
    }
  }

  private resourceUriOf(params: Record<string, unknown>): string {
    const uri = String(params['resourceUri'] ?? '');
    return uri.startsWith('/') ? uri : `/${uri}`;
  }

  private async get(url: string): Promise<unknown> {
    const res = await this.fetchImpl(url, { headers: this.authHeaders() });
    if (!res.ok) throw new Error(`Azure Monitor HTTP ${res.status}`);
    return res.json();
  }

  private async sendJson(url: string, body: unknown): Promise<unknown> {
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Azure Monitor HTTP ${res.status}`);
    return res.json();
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('azure-monitor', AzureMonitorPlugin.WINDOWS);
