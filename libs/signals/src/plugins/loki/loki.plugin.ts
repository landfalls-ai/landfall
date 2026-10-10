// Loki read-only source plugin (20260821-160438-loki, US1, T019).
//
// Backs its three operations with Loki's own documented HTTP API
// (https://grafana.com/docs/loki/latest/reference/loki-http-api/) — the same host the
// integrations wizard's `verify()` already calls (`loki-adapter.ts`), so no new
// credential-handling shape is introduced.
//
// 20260906-204144-data-source-sdk (data-model §1): the `describeLogGroups` alias that mimicked a
// CloudWatch-shaped log-group listing is dropped; `listLabels` is Loki's own DISCOVER operation
// and every descriptor now carries `kind: 'logs'`, so a consumer asks the descriptor what it is
// instead of matching on a borrowed name.
//
// RAW passthrough: every operation returns Loki's JSON response verbatim as `RawResult.raw` — no
// cross-provider normalization (contracts/loki-signal-plugin.md, mirrors every other plugin in
// this directory, in particular `prometheus.plugin.ts`).
//
// Error direction: `invoke()` THROWS on an unknown operation or a provider/transport failure. It
// does NOT catch its own failures into a healthy-looking empty result — `PluginRegistry.invoke()`
// (libs/signals/src/registry/registry.ts) is what catches this into a `partial: true` envelope,
// the same graceful-degradation contract every other plugin follows.

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { epochToIso, type LogEntry } from '../../model/shapes';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, LogsSource } from '../kinds';
import { rawResult } from '../plugin';
import { asArray, isRecord, promLabel, sortEntries, stringLabels } from '../shape-utils';

/**
 * Base URL (for this deployment, the compose-internal `http://loki:3100` — spec.md's Assumptions
 * records this as a real dogfooding-reachability limitation, the same one already recorded for
 * Prometheus) plus an optional tenant id and optional bearer/basic auth for a customer's own,
 * separately-run Loki.
 */
export interface LokiPluginConfig {
  baseUrl: string;
  /** Sent as `X-Scope-OrgID` on every request when present (research.md R11). Landfall's own dev
   * instance runs `auth_enabled: false` and needs none; a customer's Loki — including Grafana
   * Cloud's — is frequently multi-tenant and requires one. */
  tenantId?: string;
  /** Sent as `Authorization: Bearer <token>` when present. Mutually exclusive with basic auth in
   * practice (a caller supplying both gets the bearer token), but this plugin does not enforce
   * that — the wizard's config schema (`loki-adapter.ts`) is where that choice is made. */
  bearerToken?: string;
  basicAuth?: { username: string; password: string };
}

/**
 * Read-only plugin for the `loki` source. OWNS the credentialed `tenantId`/`bearerToken`/
 * `basicAuth`; none is ever exposed to a caller. Operations return Loki's JSON API response
 * verbatim.
 */
export class LokiPlugin implements LogsSource {
  readonly source = 'loki';

  /** 20260906-204144-data-source-sdk: per-operation time-range vocabulary (research R1),
   * static and registered at module load so `windowDescriptorFor` needs no instance. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    queryRange: { start: 'start', end: 'end', format: 'epoch-ns' },
  };

  /** 20260906-204144-data-source-sdk (T031): the canonical logs capability; every call
   * delegates to `invoke()`. `range` takes `query` as LogQL. `streams` is Loki's label
   * listing (it takes no filter; `prefix`/`label` are not sent). */
  readonly logs: LogsCapability;

  private readonly baseUrl: string;
  private readonly tenantId?: string;
  private readonly bearerToken?: string;
  private readonly basicAuth?: { username: string; password: string };
  private readonly fetchImpl: typeof fetch;

  constructor(config: LokiPluginConfig, fetchImpl: typeof fetch = fetch) {
    this.logs = {
      window: LokiPlugin.WINDOWS['queryRange'],
      toEntries: (raw) => LokiPlugin.toEntries(raw),
      streams: (_filter, ctx) => this.invoke('listLabels', {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'queryRange',
          applyWindow(this.logs.window, { logql: q.query, ...(q.limit ? { limit: q.limit } : {}) }, q.window),
          ctx,
        ),
    };
    // Trailing slash stripped so `${this.baseUrl}/loki/api/v1/...` never doubles up — the same
    // defensive trim `PrometheusPlugin`/`sentryApiBase` apply.
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.tenantId = config.tenantId;
    this.bearerToken = config.bearerToken;
    this.basicAuth = config.basicAuth;
    this.fetchImpl = fetchImpl;
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'queryRange',
        kind: 'logs',
        canonical: 'range',
        window: LokiPlugin.WINDOWS['queryRange'],
        description:
          "Loki's /loki/api/v1/query_range — evaluate a LogQL query over a time range, for correlating log lines against an incident's window.",
        params: {
          logql: 'LogQL query',
          start: 'RFC3339 or unix-nanosecond range start',
          end: 'RFC3339 or unix-nanosecond range end',
          limit: 'optional max number of entries to return',
          direction: "optional 'forward' or 'backward'",
        },
      },
      {
        operation: 'queryInstant',
        kind: 'logs',
        description: "Loki's /loki/api/v1/query — evaluate a LogQL query at a single point in time (e.g. an aggregate count).",
        params: {
          logql: 'LogQL query',
          time: 'optional RFC3339 or unix-nanosecond evaluation instant (default: now)',
          limit: 'optional max number of entries to return',
        },
      },
      {
        operation: 'listLabels',
        kind: 'logs',
        canonical: 'streams',
        description:
          "Loki's /loki/api/v1/labels: DISCOVER which label names exist at all, for building a targeted LogQL query.",
        params: {},
      },
    ];
  }

  /**
   * 20260906-204144-data-source-sdk (research R2, T040): shaped view over a Loki
   * `query_range` streams payload (`data.result[].{stream, values: [[ns, line], ...]}`),
   * flattened to one entry per line, ascending, with the stream's labels; `undefined`
   * for any other payload (a matrix/vector answer is a series shape, not a log one).
   */
  static toEntries(raw: unknown): LogEntry[] | undefined {
    if (!isRecord(raw) || !isRecord(raw['data'])) return undefined;
    const data = raw['data'];
    if (!Array.isArray(data['result'])) return undefined;
    const result = asArray(data['result']);
    const isStreams = data['resultType'] === 'streams' || result.some((x) => isRecord(x) && isRecord(x['stream']) && Array.isArray(x['values']));
    if (!isStreams) return undefined;
    const entries: LogEntry[] = [];
    for (const x of result) {
      if (!isRecord(x) || !Array.isArray(x['values'])) continue;
      const labels = stringLabels(x['stream']);
      const stream = isRecord(x['stream']) && Object.keys(x['stream']).length ? promLabel(x['stream']) : undefined;
      for (const row of asArray(x['values'])) {
        if (!Array.isArray(row) || row.length < 2) continue;
        const t = epochToIso(row[0]);
        if (!t || typeof row[1] !== 'string') continue;
        entries.push({ t, line: row[1], ...(labels ? { labels } : {}), ...(stream ? { stream } : {}) });
      }
    }
    return sortEntries(entries);
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'queryRange':
        return this.queryRange(params);
      case 'queryInstant':
        return this.queryInstant(params);
      case 'listLabels':
        return this.listLabels();
      default:
        // THROWS — the registry catches this into a `partial` envelope (see header). Never
        // return a healthy-looking empty result for an unknown operation.
        throw new Error(`Unknown loki operation: ${operation}`);
    }
  }

  private async queryRange(params: Record<string, unknown>): Promise<unknown> {
    const logql = typeof params['logql'] === 'string' ? params['logql'] : '';
    const url = new URL(`${this.baseUrl}/loki/api/v1/query_range`);
    url.searchParams.set('query', logql);
    const start = typeof params['start'] === 'string' ? params['start'] : undefined;
    if (start) url.searchParams.set('start', start);
    const end = typeof params['end'] === 'string' ? params['end'] : undefined;
    if (end) url.searchParams.set('end', end);
    const limit = typeof params['limit'] === 'number' ? params['limit'] : undefined;
    if (limit !== undefined) url.searchParams.set('limit', String(limit));
    const direction = typeof params['direction'] === 'string' ? params['direction'] : undefined;
    if (direction) url.searchParams.set('direction', direction);
    return this.get(url);
  }

  private async queryInstant(params: Record<string, unknown>): Promise<unknown> {
    const logql = typeof params['logql'] === 'string' ? params['logql'] : '';
    const url = new URL(`${this.baseUrl}/loki/api/v1/query`);
    url.searchParams.set('query', logql);
    const time = typeof params['time'] === 'string' ? params['time'] : undefined;
    if (time) url.searchParams.set('time', time);
    const limit = typeof params['limit'] === 'number' ? params['limit'] : undefined;
    if (limit !== undefined) url.searchParams.set('limit', String(limit));
    return this.get(url);
  }

  private async listLabels(): Promise<unknown> {
    return this.get(new URL(`${this.baseUrl}/loki/api/v1/labels`));
  }

  private async get(url: URL): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (this.tenantId) {
      headers['X-Scope-OrgID'] = this.tenantId;
    }
    if (this.bearerToken) {
      headers['Authorization'] = `Bearer ${this.bearerToken}`;
    } else if (this.basicAuth) {
      const encoded = Buffer.from(`${this.basicAuth.username}:${this.basicAuth.password}`).toString('base64');
      headers['Authorization'] = `Basic ${encoded}`;
    }
    const res = await this.fetchImpl(url.toString(), { headers });
    if (!res.ok) {
      // A 4xx from Loki is the query's own fault and says why in plain text ("max entries limit per
      // query exceeded, limit > max_entries_limit (10000 > 5000)", "parse error at line 1, col 1").
      // Without it the investigator sees a bare "Loki HTTP 400", cannot tell what to change and
      // repeats the same mistake (three times in one room, 2026-10-10). Bounded, and data to the
      // agent like every tool result; 5xx stay bare, they are not the query's doing.
      let reason = '';
      if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403) {
        reason = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 300);
      }
      throw new Error(`Loki HTTP ${res.status}${reason ? `: ${reason}` : ''}`);
    }
    return res.json();
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('loki', LokiPlugin.WINDOWS);
