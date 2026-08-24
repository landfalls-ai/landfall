// Loki read-only source plugin (20260821-160438-loki, US1, T019).
//
// Backs its four operations with Loki's own documented HTTP API
// (https://grafana.com/docs/loki/latest/reference/loki-http-api/) — the same host the
// integrations wizard's `verify()` already calls (`loki-adapter.ts`), so no new
// credential-handling shape is introduced. `describeLogGroups` is the DISCOVER operation the
// agent's `discover_log_groups` shortcut tool hardcodes the name of
// (`libs/diagnosis-agent/src/tools.mjs` — contracts/loki-signal-plugin.md, research.md R5): a
// plugin advertising any other name for it is simply unreachable from that tool, so this name is
// not cosmetic.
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
import { rawResult, type SourcePlugin } from '../plugin';

/** The label `describeLogGroups` lists values of when the caller doesn't ask for a different one
 * — the label Promtail's own relabeling (research.md R2) attaches to every stream. */
const DEFAULT_DISCOVERY_LABEL = 'container';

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
export class LokiPlugin implements SourcePlugin {
  readonly source = 'loki';

  private readonly baseUrl: string;
  private readonly tenantId?: string;
  private readonly bearerToken?: string;
  private readonly basicAuth?: { username: string; password: string };
  private readonly fetchImpl: typeof fetch;

  constructor(config: LokiPluginConfig, fetchImpl: typeof fetch = fetch) {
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
        // The exact name `discover_log_groups` (libs/diagnosis-agent/src/tools.mjs) hardcodes —
        // DO NOT RENAME. Any other name makes this plugin invisible to that tool.
        operation: 'describeLogGroups',
        description:
          "Loki's /loki/api/v1/label/<label>/values — DISCOVER what log streams exist before querying (label defaults to 'container').",
        params: {
          logGroupNamePrefix: 'optional prefix to filter the returned label values by (the param name the discover_log_groups shortcut tool actually sends)',
          label: "optional label name to list values of, defaults to 'container'",
        },
      },
      {
        operation: 'queryRange',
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
        description: "Loki's /loki/api/v1/query — evaluate a LogQL query at a single point in time (e.g. an aggregate count).",
        params: {
          logql: 'LogQL query',
          time: 'optional RFC3339 or unix-nanosecond evaluation instant (default: now)',
          limit: 'optional max number of entries to return',
        },
      },
      {
        operation: 'listLabels',
        description:
          "Loki's /loki/api/v1/labels — which label names exist at all, for building a more targeted LogQL query than describeLogGroups alone supports.",
        params: {},
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'describeLogGroups':
        return this.describeLogGroups(params);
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

  private async describeLogGroups(params: Record<string, unknown>): Promise<unknown> {
    const label = typeof params['label'] === 'string' && params['label'] ? params['label'] : DEFAULT_DISCOVERY_LABEL;
    // research.md R5, corrected by the senior design review: `discover_log_groups`'s callback
    // sends `{ logGroupNamePrefix }`, not `{ label }` — this is the param that MUST be read and
    // filtered by, or the agent's prefix filter is silently dropped (the same latent defect
    // PrometheusPlugin.listMetrics already carries for `discover_metrics`'s `Namespace` param).
    const prefix = typeof params['logGroupNamePrefix'] === 'string' ? params['logGroupNamePrefix'] : undefined;
    const url = new URL(`${this.baseUrl}/loki/api/v1/label/${encodeURIComponent(label)}/values`);
    const result = (await this.get(url)) as { status?: string; data?: unknown };
    if (!prefix) return result;
    const values = Array.isArray(result?.data) ? (result.data as unknown[]) : [];
    return {
      ...result,
      data: values.filter((v) => typeof v === 'string' && v.startsWith(prefix)),
    };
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
      throw new Error(`Loki HTTP ${res.status}`);
    }
    return res.json();
  }
}
