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
import { registerWindows, type WindowSpec } from '../../model/window';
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

  constructor(config: GrafanaPluginConfig, fetchImpl: typeof fetch = fetch) {
    // Trailing slash stripped so `${this.baseUrl}/api/...` never doubles up — the same defensive
    // trim `LokiPlugin`/`PrometheusPlugin` apply.
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.serviceAccountToken = config.serviceAccountToken;
    this.fetchImpl = fetchImpl;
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

  private async listDatasources(): Promise<unknown> {
    return this.request('GET', '/api/datasources');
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
