// Grafana read-only source plugin (20260822-124217-grafana, US1, T020).
//
// Backs its two operations with Grafana's own HTTP API — the same host the integrations wizard's
// `verify()` already calls (`grafana-adapter.ts`), so no new credential-handling shape is
// introduced. `listDatasources` is the DISCOVER operation, but deliberately is NOT named to match
// either hardcoded shortcut tool (`discover_metrics`/`discover_log_groups`,
// `libs/diagnosis-agent/src/tools.mjs`) — a datasource list is neither a metric-name list nor a
// CloudWatch-shaped log-group list (research.md R5). It's reachable only through the fully generic
// `query_metric` tool, the same path Coralogix's own `discover`/`query` operations already use.
//
// 20260906-204144-data-source-sdk (T033): Grafana is a PROXY, so what it can canonically read
// depends on what the organization's Grafana has configured. The `metrics` and `logs` capability
// objects are instance-conditional getters: `metrics` exists once a Prometheus-type datasource
// is known, `logs` once a Loki-type one is, both over `queryDatasource`. The datasource list is
// cached per plugin instance and filled by the first `listDatasources` call on that instance
// (any path: `invoke('listDatasources')` or `discoverCapabilities()`). Construction stays
// synchronous and `operations()` stays a static literal with no `this`, so the prototype-based
// specs (`window.spec.ts`, `kinds.spec.ts`) keep working. Until the cache is filled, neither
// capability is present and `isMetricsSource`/`isLogsSource` answer false; a consumer that
// wants Grafana's canonical calls asks for `listDatasources` first, which is what the
// operation's own description already tells the agent to do.
//
// RAW passthrough: every operation returns Grafana's JSON response verbatim as `RawResult.raw` —
// no cross-provider normalization (contracts/grafana-signal-plugin.md, mirrors every other plugin
// in this directory). `queryDatasource`'s response is Grafana's own **Data Frame** JSON shape
// (research.md R1) — structurally unlike Prometheus's/Loki's own native-API passthrough shapes —
// documented in the operation's own description so the agent isn't surprised by it.
//
// Error direction: `invoke()` THROWS on an unknown operation or a provider/transport failure. It
// does NOT catch its own failures into a healthy-looking empty result — `PluginRegistry.invoke()`
// (libs/signals/src/registry/registry.ts) is what catches this into a `partial: true` envelope,
// the same graceful-degradation contract every other plugin follows.

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { applyWindow, registerWindows, type WindowSpec } from '../../model/window';
import type { LogsCapability, MetricsCapability } from '../kinds';
import { rawResult, type SourcePlugin } from '../plugin';

/**
 * Base URL (for this deployment, the compose-internal `http://grafana:3000` — spec.md's
 * Assumptions records this as a real dogfooding-reachability limitation, the same one already
 * recorded for Prometheus/Loki) plus a Grafana service account token for a customer's own,
 * separately-run Grafana.
 */
export interface GrafanaPluginConfig {
  baseUrl: string;
  /** Sent as `Authorization: Bearer <token>` on every request — Grafana's own
   * service-account-token mechanism (research.md R1/R3), `Viewer` role recommended. */
  serviceAccountToken: string;
}

/** The subset of a Grafana datasource record the capability decision reads. */
interface KnownDatasource {
  uid: string;
  type: string;
  name?: string;
}

const PROMETHEUS_TYPE = 'prometheus';
const LOKI_TYPE = 'loki';

/**
 * Read-only plugin for the `grafana` source. OWNS the credentialed `serviceAccountToken`; it is
 * never exposed to a caller. Operations return Grafana's JSON API response verbatim.
 */
export class GrafanaPlugin implements SourcePlugin {
  readonly source = 'grafana';

  /** 20260906-204144-data-source-sdk: per-operation time-range vocabulary (research R1),
   * static and registered at module load so `windowDescriptorFor` needs no instance. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    queryDatasource: { start: 'from', end: 'to', format: 'grafana' },
  };

  private readonly baseUrl: string;
  private readonly serviceAccountToken: string;
  private readonly fetchImpl: typeof fetch;
  /** Filled by the first `listDatasources` on this instance; `undefined` until then. */
  private datasources: KnownDatasource[] | undefined;

  constructor(config: GrafanaPluginConfig, fetchImpl: typeof fetch = fetch) {
    // Trailing slash stripped so `${this.baseUrl}/api/...` never doubles up — the same defensive
    // trim `LokiPlugin`/`PrometheusPlugin` apply.
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.serviceAccountToken = config.serviceAccountToken;
    this.fetchImpl = fetchImpl;
  }

  /**
   * 20260906-204144-data-source-sdk (T033): fill the per-instance datasource cache so the
   * capability getters can answer. Goes through `invoke()` like every other read, so it is
   * audited wherever `invoke()` is. Idempotent: a filled cache is not refetched.
   */
  async discoverCapabilities(ctx: TenantContext): Promise<void> {
    if (this.datasources) return;
    await this.invoke('listDatasources', {}, ctx);
  }

  /** The canonical metrics capability, present only once a Prometheus-type datasource is known. */
  get metrics(): MetricsCapability | undefined {
    const datasource = this.firstDatasourceOfType(PROMETHEUS_TYPE);
    if (!datasource) return undefined;
    return {
      window: GrafanaPlugin.WINDOWS['queryDatasource'],
      // Grafana's /api/ds/query cannot enumerate metric names; the closest listing is the
      // datasource catalog itself, which is what backs the range call below.
      list: (_filter, ctx) => this.invoke('listDatasources', {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'queryDatasource',
          applyWindow(
            GrafanaPlugin.WINDOWS['queryDatasource'],
            {
              datasourceUid: this.selectorUid(q.selector) ?? datasource.uid,
              datasourceType: PROMETHEUS_TYPE,
              query: { expr: q.expr ?? '', ...(q.step ? { intervalMs: q.step * 1000 } : {}) },
            },
            q.window,
          ),
          ctx,
        ),
      instant: (q, ctx) =>
        this.invoke(
          'queryDatasource',
          {
            datasourceUid: this.selectorUid(q.selector) ?? datasource.uid,
            datasourceType: PROMETHEUS_TYPE,
            query: { expr: q.expr ?? '', instant: true },
          },
          ctx,
        ),
    };
  }

  /** The canonical logs capability, present only once a Loki-type datasource is known. */
  get logs(): LogsCapability | undefined {
    const datasource = this.firstDatasourceOfType(LOKI_TYPE);
    if (!datasource) return undefined;
    return {
      window: GrafanaPlugin.WINDOWS['queryDatasource'],
      streams: (_filter, ctx) => this.invoke('listDatasources', {}, ctx),
      range: (q, ctx) =>
        this.invoke(
          'queryDatasource',
          applyWindow(
            GrafanaPlugin.WINDOWS['queryDatasource'],
            {
              datasourceUid: datasource.uid,
              datasourceType: LOKI_TYPE,
              query: { expr: q.query, ...(q.limit ? { maxLines: q.limit } : {}) },
            },
            q.window,
          ),
          ctx,
        ),
    };
  }

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'listDatasources',
        kind: 'metrics',
        description:
          "Grafana's /api/datasources — DISCOVER what datasources exist before querying (name, type, uid). Use this before queryDatasource.",
        params: {},
      },
      {
        operation: 'queryDatasource',
        kind: 'metrics',
        canonical: 'range',
        window: GrafanaPlugin.WINDOWS['queryDatasource'],
        description:
          "Grafana's /api/ds/query — proxies a query through Grafana to the named datasource, reaching anything the organization's own Grafana has configured (Prometheus, Loki, Tempo, or a provider Landfall has no native plugin for). The response is Grafana's own Data Frame JSON shape, NOT the underlying datasource's native format — different from this plugin's Prometheus/Loki siblings.",
        params: {
          datasourceUid: 'the target datasource uid, from listDatasources',
          datasourceType: "the target datasource's type string, from listDatasources (e.g. 'prometheus', 'loki')",
          query: "datasource-type-specific query body, e.g. { expr: '<promql>', instant: true } for a Prometheus-type datasource, { expr: '<logql>' } for a Loki-type one — passed through to Grafana's own request shape unmodified",
          from: 'optional range start (Grafana time-range string, e.g. now-1h)',
          to: 'optional range end (Grafana time-range string, e.g. now)',
        },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'listDatasources':
        return this.listDatasources();
      case 'queryDatasource':
        return this.queryDatasource(params);
      default:
        // THROWS — the registry catches this into a `partial` envelope (see header). Never return
        // a healthy-looking empty result for an unknown operation.
        throw new Error(`Unknown grafana operation: ${operation}`);
    }
  }

  private firstDatasourceOfType(type: string): KnownDatasource | undefined {
    return this.datasources?.find((d) => d.type === type);
  }

  private selectorUid(selector: Record<string, unknown> | undefined): string | undefined {
    const uid = selector?.['datasourceUid'];
    return typeof uid === 'string' && uid ? uid : undefined;
  }

  private async listDatasources(): Promise<unknown> {
    const raw = await this.request('GET', '/api/datasources');
    // Side effect of the read itself (20260906-204144-data-source-sdk): remember the datasource
    // types so the capability getters can answer. The raw response is still returned verbatim.
    if (Array.isArray(raw)) {
      this.datasources = raw
        .filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null)
        .filter((d) => typeof d['uid'] === 'string' && typeof d['type'] === 'string')
        .map((d) => ({ uid: d['uid'] as string, type: d['type'] as string, ...(typeof d['name'] === 'string' ? { name: d['name'] } : {}) }));
    }
    return raw;
  }

  private async queryDatasource(params: Record<string, unknown>): Promise<unknown> {
    const datasourceUid = typeof params['datasourceUid'] === 'string' ? params['datasourceUid'] : '';
    const datasourceType = typeof params['datasourceType'] === 'string' ? params['datasourceType'] : '';
    const query = (params['query'] as Record<string, unknown> | undefined) ?? {};
    const from = typeof params['from'] === 'string' ? params['from'] : 'now-1h';
    const to = typeof params['to'] === 'string' ? params['to'] : 'now';
    return this.request('POST', '/api/ds/query', {
      queries: [
        {
          ...query,
          datasource: { uid: datasourceUid, type: datasourceType },
          refId: 'A',
        },
      ],
      from,
      to,
    });
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.serviceAccountToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      throw new Error(`Grafana HTTP ${res.status}`);
    }
    return res.json();
  }
}

// 20260906-204144-data-source-sdk: register the window table at module load.
registerWindows('grafana', GrafanaPlugin.WINDOWS);
