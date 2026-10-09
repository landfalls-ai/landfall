// GCP Cloud Monitoring / Cloud Logging read-only source plugin (story #279, epic #275).
//
// Backs read operations against Cloud Monitoring and Cloud Logging via direct `fetch`,
// matching `GcpIntegrationAdapter.verify()`'s existing precedent — no Google Cloud SDK
// dependency (Principle I, research.md R1).
//
// RAW passthrough: every operation returns Google's JSON response verbatim as
// `RawResult.raw` — no normalization into a common shape (feature 013 FR-005).

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { type LogEntry, type RawSeries } from '../../model/shapes';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource, MetricsCapability, MetricsSource } from '../kinds';
import { rawResult } from '../plugin';
import { asArray, finiteNumber, isRecord, sortEntries, sortPoints } from '../shape-utils';

/** Base URLs + the already-exchanged bearer token + the project to query. No secret
 * (service-account private key) reaches this type (FR-014). */
export interface GcpMonitoringPluginConfig {
  accessToken: string;
  projectId: string;
  /** Override for `https://monitoring.googleapis.com` — test-only. */
  monitoringBase?: string;
  /** Override for `https://logging.googleapis.com` — test-only. */
  loggingBase?: string;
}

const DEFAULT_MONITORING_BASE = 'https://monitoring.googleapis.com';
const DEFAULT_LOGGING_BASE = 'https://logging.googleapis.com';

/**
 * Read-only plugin for the `gcp-monitoring` source (research.md R0/S1 — distinct from
 * `GcpIntegrationAdapter.id`/`GcpMonitoringSourceFactory.integrationId`/`.proxyKey`, which all
 * stay `'gcp'`). OWNS the credentialed bearer token; never exposed to callers.
 */
export class GcpMonitoringPlugin implements MetricsSource, LogsSource {
  readonly source = 'gcp-monitoring';

  /** `queryMetrics` uses GCP's OWN real, literal param names (`interval.startTime`/
   * `interval.endTime` — Cloud Monitoring genuinely takes two separate query-string params,
   * no synthesis needed). `queryLogs` uses SYNTHETIC `startTime`/`endTime` (senior design
   * review M5 — `logs.window` MUST be a real, non-undefined WindowSpec or `isLogsSource()`
   * silently returns false for this plugin); `dispatch()` folds them into an appended
   * `timestamp >= "..." AND timestamp <= "..."` filter clause. `discover`/`discoverLogs`
   * carry no key at all — omitted, never `undefined`. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    queryMetrics: { start: 'interval.startTime', end: 'interval.endTime', format: 'iso' },
    queryLogs: { start: 'startTime', end: 'endTime', format: 'iso' },
  };

  /** 20260906-204144-data-source-sdk: the canonical capability objects; every call delegates
   * to `invoke()`. */
  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;

  private readonly monitoringBase: string;
  private readonly loggingBase: string;
  private readonly projectId: string;
  private readonly accessToken: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: GcpMonitoringPluginConfig, fetchImpl: typeof fetch = fetch) {
    this.monitoringBase = config.monitoringBase ?? DEFAULT_MONITORING_BASE;
    this.loggingBase = config.loggingBase ?? DEFAULT_LOGGING_BASE;
    this.projectId = config.projectId;
    this.accessToken = config.accessToken;
    this.fetchImpl = fetchImpl;

    this.metrics = {
      window: GcpMonitoringPlugin.WINDOWS['queryMetrics'],
      toSeries: (raw) => GcpMonitoringPlugin.toSeries(raw),
      list: (filter, ctx) => this.invoke('discover', filter.match ? { filter: filter.match } : {}, ctx),
      range: (q, ctx) =>
        this.invoke('queryMetrics', applyWindow(this.metrics.window, { filter: q.expr ?? q.selector }, q.window), ctx),
    };
    this.logs = {
      window: GcpMonitoringPlugin.WINDOWS['queryLogs'],
      toEntries: (raw) => GcpMonitoringPlugin.toEntries(raw),
      streams: (_filter, ctx) => this.invoke('discoverLogs', {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'queryLogs',
          applyWindow(this.logs.window, { filter: q.query, ...(q.limit ? { pageSize: q.limit } : {}) }, q.window),
          ctx,
        ),
    };
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'discover',
        kind: 'metrics',
        canonical: 'list',
        description: 'Cloud Monitoring metricDescriptors — DISCOVER available metric types for the project.',
        params: { filter: 'optional Monitoring filter syntax' },
      },
      {
        operation: 'queryMetrics',
        kind: 'metrics',
        canonical: 'range',
        window: GcpMonitoringPlugin.WINDOWS['queryMetrics'],
        description: 'Cloud Monitoring timeSeries — a metric time-series for the project.',
        params: {
          filter: 'required Monitoring filter syntax',
          'interval.startTime': "GCP's own real param name — window start (RFC3339)",
          'interval.endTime': "GCP's own real param name — window end (RFC3339)",
        },
      },
      {
        operation: 'discoverLogs',
        kind: 'logs',
        canonical: 'streams',
        description: "Cloud Logging logs.list — DISCOVER log ids with entries in the project.",
        params: {},
      },
      {
        operation: 'queryLogs',
        kind: 'logs',
        canonical: 'range',
        window: GcpMonitoringPlugin.WINDOWS['queryLogs'],
        description: 'Cloud Logging entries:list — log entries for the project.',
        params: {
          filter: 'optional Logging query syntax',
          pageSize: 'optional max entries',
          startTime: 'synthetic — window start, folded into the filter as a timestamp clause',
          endTime: 'synthetic — window end, folded into the filter as a timestamp clause',
        },
      },
    ];
  }

  /**
   * Shaped view over a Cloud Monitoring `timeSeries` response. `undefined` for any other
   * payload.
   */
  static toSeries(raw: unknown): RawSeries[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['timeSeries'])) return undefined;
    const series: RawSeries[] = [];
    for (const entry of asArray(raw['timeSeries'])) {
      if (!isRecord(entry) || !Array.isArray(entry['points'])) continue;
      const label = isRecord(entry['metric']) && typeof entry['metric']['type'] === 'string' ? entry['metric']['type'] : 'series';
      const points = asArray(entry['points']).flatMap((p) => {
        if (!isRecord(p) || !isRecord(p['interval']) || !isRecord(p['value'])) return [];
        const t = typeof p['interval']['endTime'] === 'string' ? p['interval']['endTime'] : undefined;
        const v = finiteNumber(p['value']['doubleValue'] ?? (typeof p['value']['int64Value'] === 'string' ? Number(p['value']['int64Value']) : undefined));
        return t && v !== undefined ? [{ t, v }] : [];
      });
      series.push({ label, points: sortPoints(points) });
    }
    return series.length ? series : undefined;
  }

  /** Shaped view over a Cloud Logging `entries:list` response. `undefined` for any other payload. */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    if (!isRecord(raw) || !Array.isArray(raw['entries'])) return undefined;
    const entries: LogEntry[] = [];
    for (const item of asArray(raw['entries'])) {
      if (!isRecord(item)) continue;
      const t = typeof item['timestamp'] === 'string' ? item['timestamp'] : undefined;
      if (!t) continue;
      const line = typeof item['textPayload'] === 'string' ? item['textPayload'] : JSON.stringify(item['jsonPayload'] ?? {});
      const labels = isRecord(item['resource']) && isRecord(item['resource']['labels'])
        ? (item['resource']['labels'] as Record<string, string>)
        : undefined;
      entries.push({ t, line, ...(labels ? { labels } : {}) });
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

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'discover': {
        const query = new URLSearchParams();
        if (typeof params['filter'] === 'string') query.set('filter', params['filter']);
        const qs = query.toString();
        return this.get(`${this.monitoringBase}/v3/projects/${this.projectId}/metricDescriptors${qs ? `?${qs}` : ''}`);
      }
      case 'queryMetrics': {
        const query = new URLSearchParams();
        if (typeof params['filter'] === 'string') query.set('filter', params['filter']);
        if (typeof params['interval.startTime'] === 'string') query.set('interval.startTime', params['interval.startTime']);
        if (typeof params['interval.endTime'] === 'string') query.set('interval.endTime', params['interval.endTime']);
        return this.get(`${this.monitoringBase}/v3/projects/${this.projectId}/timeSeries?${query.toString()}`);
      }
      case 'discoverLogs':
        return this.get(`${this.loggingBase}/v2/projects/${this.projectId}/logs`);
      case 'queryLogs': {
        const clauses: string[] = [];
        if (typeof params['filter'] === 'string' && params['filter']) clauses.push(params['filter']);
        const startTime = params['startTime'];
        const endTime = params['endTime'];
        if (startTime !== undefined) clauses.push(`timestamp >= "${String(startTime)}"`);
        if (endTime !== undefined) clauses.push(`timestamp <= "${String(endTime)}"`);
        const body: Record<string, unknown> = {
          resourceNames: [`projects/${this.projectId}`],
          ...(clauses.length ? { filter: clauses.join(' AND ') } : {}),
          ...(typeof params['pageSize'] === 'number' ? { pageSize: params['pageSize'] } : {}),
        };
        return this.sendJson(`${this.loggingBase}/v2/entries:list`, body);
      }
      default:
        throw new Error(`Unknown gcp-monitoring operation: ${operation}`);
    }
  }

  private async get(url: string): Promise<unknown> {
    const res = await this.fetchImpl(url, { headers: this.authHeaders() });
    if (!res.ok) throw new Error(`GCP Monitoring/Logging HTTP ${res.status}`);
    return res.json();
  }

  private async sendJson(url: string, body: unknown): Promise<unknown> {
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`GCP Monitoring/Logging HTTP ${res.status}`);
    return res.json();
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('gcp-monitoring', GcpMonitoringPlugin.WINDOWS);
