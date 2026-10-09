// Sentry read-only source plugin (feature 20260819-121117).
//
// Backs both operations with plain `fetch` against Sentry's public REST API —
// matches every other bearer-token plugin in this repo (Coralogix/GitHub),
// not Datadog's vendor-SDK precedent, per this feature's research.md Decision
// 6's alternatives (no plugin in this repo uses a vendor SDK for a
// two-endpoint surface; ESM-only packages don't survive this repo's ts-jest
// transform either).
//
// `listIssues` uses Sentry's PROJECT-scoped issues endpoint even though
// Sentry's own docs mark it deprecated in favor of an organization-scoped
// equivalent — a deliberate choice (plan.md Decision, research.md Decision 6)
// because it matches this feature's "list issues for a project" scope and the
// connection's per-project default with no extra numeric-id-resolution round
// trip. `listIssueEvents` uses the organization-scoped path, which IS the
// current documented path for that operation.
//
// RAW passthrough: both operations return Sentry's JSON response verbatim as
// `RawResult.raw` — no normalization into a common shape. Only GETs appear in
// dispatch() — structurally read-only, no mutating Sentry call is possible
// through this plugin.

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { rawResult, type SourcePlugin } from '../plugin';

/** API base (Sentry Cloud or a self-hosted origin, already resolved by the
 * caller) + the stored, already-verified auth token + the connection's org
 * slug and optional default project slug. */
export interface SentryPluginConfig {
  apiBase: string;
  authToken: string;
  orgSlug: string;
  defaultProjectSlug?: string;
}

function enc(value: unknown): string {
  return encodeURIComponent(String(value ?? ''));
}

/** Builds a `?key=value&...` query string, omitting any key whose value is
 * null/undefined/empty — mirrors github.plugin.ts's `query()` helper. */
function buildQuery(params: Record<string, unknown>, keys: readonly string[]): string {
  const qs = new URLSearchParams();
  for (const key of keys) {
    const value = params[key];
    if (value != null && value !== '') qs.set(key, String(value));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

/**
 * Read-only plugin for the `sentry` source. OWNS the credentialed
 * `authToken`; it is never exposed to callers. Operations return Sentry's
 * response verbatim.
 */
export class SentryPlugin implements SourcePlugin {
  readonly source = 'sentry';

  constructor(
    private readonly config: SentryPluginConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'listIssues',
        kind: 'logs',
        description: 'Sentry project issues — GET /api/0/projects/{org}/{project}/issues/ (raw Sentry response array).',
        params: {
          projectSlug: "Sentry project slug (defaults to the connection's configured default project)",
          query: 'Sentry search query, default "is:unresolved"',
          sort: 'optional: date|new|trends|freq|user|inbox',
          statsPeriod: 'optional, e.g. "24h", "14d"; blank to disable',
          limit: 'optional max results (Sentry caps at 100)',
          cursor: 'optional pagination cursor',
        },
      },
      {
        operation: 'listIssueEvents',
        kind: 'logs',
        description:
          "Sentry issue error events — GET /api/0/organizations/{org}/issues/{issueId}/events/ (raw Sentry response array; stack traces/tags/breadcrumbs, not performance/tracing data). full=true returns the complete event payload, which can include request/user context (PII) — returned verbatim, not filtered.",
        params: {
          issueId: 'Sentry issue id (required)',
          full: 'optional "true" to include the complete event payload with stack traces',
          start: 'optional ISO-8601 start',
          end: 'optional ISO-8601 end',
          statsPeriod: 'optional, e.g. "24h", alternative to start/end',
          environment: 'optional environment filter',
          per_page: 'optional max results (Sentry caps at 100)',
          cursor: 'optional pagination cursor',
        },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  /** Route to the Sentry read API and return its response verbatim. */
  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'listIssues':
        return this.listIssues(params);
      case 'listIssueEvents':
        return this.listIssueEvents(params);
      default:
        throw new Error(`Unknown sentry operation: ${operation}`);
    }
  }

  private async listIssues(params: Record<string, unknown>): Promise<unknown> {
    const projectSlug = (typeof params['projectSlug'] === 'string' && params['projectSlug']) || this.config.defaultProjectSlug;
    if (!projectSlug) {
      throw new Error('sentry listIssues: projectSlug is required (no default project configured on this connection)');
    }
    const queryParams = { ...params, query: (params['query'] as string | undefined) ?? 'is:unresolved' };
    const qs = buildQuery(queryParams, ['query', 'sort', 'statsPeriod', 'limit', 'cursor']);
    return this.sentryFetch(`/api/0/projects/${enc(this.config.orgSlug)}/${enc(projectSlug)}/issues/${qs}`);
  }

  private async listIssueEvents(params: Record<string, unknown>): Promise<unknown> {
    const issueId = params['issueId'];
    if (issueId == null || issueId === '') {
      throw new Error('sentry listIssueEvents: issueId is required');
    }
    const qs = buildQuery(params, ['full', 'start', 'end', 'statsPeriod', 'environment', 'per_page', 'cursor']);
    return this.sentryFetch(`/api/0/organizations/${enc(this.config.orgSlug)}/issues/${enc(issueId)}/events/${qs}`);
  }

  private async sentryFetch(path: string): Promise<unknown> {
    const r = await this.fetchImpl(`${this.config.apiBase}${path}`, {
      headers: { Authorization: `Bearer ${this.config.authToken}` },
    });
    if (!r.ok) {
      throw new Error(`Sentry HTTP ${r.status} for ${path}`);
    }
    return r.json();
  }
}
