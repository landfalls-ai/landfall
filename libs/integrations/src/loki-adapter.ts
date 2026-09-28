// loki-adapter.ts — Loki integration (20260821-160438-loki, US1/US2, T022).
//
// Like Prometheus, Loki is self-hosted per organization — there is no single "the" Loki host to
// derive from a region/domain selector, so `baseUrl` is a plain user-supplied URL field, the same
// shape prometheus-adapter.ts uses. For THIS deployment specifically (spec.md's Assumptions), the
// real value is the compose-internal `http://loki:3100`, reachable only because core-api runs on
// the same host — the same dogfooding-reachability caveat already recorded for Prometheus.
//
// `tenantId` (research.md R11) is the one field Prometheus's own adapter has no equivalent of:
// Loki defaults to multi-tenant, and a customer's own Loki (including Grafana Cloud's) frequently
// requires an `X-Scope-OrgID` value. Without it, most real-world Loki connections are unusable at
// query time even after a wizard says "Configured."
//
// verify() calls Loki's own `/loki/api/v1/labels` — NOT `/ready`, which answers before Loki checks
// tenancy or auth at all (research.md R11, corrected by the senior design review). A Loki running
// in its default multi-tenant mode with a missing/wrong tenantId would verify as "connected"
// against `/ready` and then reject every real query — exactly the "configured but unverified"
// outcome spec.md US2 acceptance scenario 2 forbids. `/loki/api/v1/labels` is equally cheap and
// read-only, and it exercises the same base-URL+auth+tenant-header path the plugin's real queries
// use (matching PrometheusIntegrationAdapter.verify()'s own precedent of calling a real API
// endpoint, not a bare readiness probe).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import { ALLOW_PLAIN_HTTP_PRIVATE_FIELD } from './plain-http-private';

export class LokiIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'loki';
  readonly name = 'Loki';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/loki';
  readonly configSchema = {
    fields: [
      {
        key: 'baseUrl',
        label: 'Base URL',
        type: 'url' as const,
        required: true,
        help: "Your Loki server's base URL, e.g. http://loki:3100 for this deployment's own self-hosted instance.",
      },
      {
        key: 'tenantId',
        label: 'Tenant ID (optional)',
        type: 'text' as const,
        required: false,
        help: 'Sent as X-Scope-OrgID on every request. Only needed if your Loki runs multi-tenant (the common case for a customer-run or Grafana Cloud Loki) — leave blank for a single-tenant instance running with auth_enabled: false.',
      },
      {
        key: 'bearerToken',
        label: 'Bearer token (optional)',
        type: 'secret' as const,
        required: false,
        help: 'Only needed if your Loki sits behind a reverse proxy requiring bearer-token auth.',
      },
      {
        key: 'basicAuthUsername',
        label: 'Basic auth username (optional)',
        type: 'text' as const,
        required: false,
        help: 'Only needed if your Loki requires HTTP basic auth. Ignored when a bearer token is set.',
      },
      {
        key: 'basicAuthPassword',
        label: 'Basic auth password (optional)',
        type: 'secret' as const,
        required: false,
        help: 'Paired with the basic auth username above.',
      },
      ALLOW_PLAIN_HTTP_PRIVATE_FIELD,
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const baseUrl = String(config.baseUrl ?? '').trim();
    if (!baseUrl) return { ok: false, status: 'failed', detail: 'baseUrl required' };

    const headers: Record<string, string> = {};
    const tenantId = String(config.tenantId ?? '').trim();
    if (tenantId) {
      headers['X-Scope-OrgID'] = tenantId;
    }
    const bearerToken = String(config.bearerToken ?? '').trim();
    const basicUser = String(config.basicAuthUsername ?? '').trim();
    const basicPass = String(config.basicAuthPassword ?? '').trim();
    if (bearerToken) {
      headers['Authorization'] = `Bearer ${bearerToken}`;
    } else if (basicUser && basicPass) {
      headers['Authorization'] = `Basic ${Buffer.from(`${basicUser}:${basicPass}`).toString('base64')}`;
    }

    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      // NOT /ready — see this file's header comment (research.md R11).
      const r = await f(`${baseUrl.replace(/\/+$/, '')}/loki/api/v1/labels`, { headers });
      if (r.status === 401 || r.status === 403) {
        return { ok: false, status: 'failed', detail: 'Loki: credentials rejected (401/403) — check tenantId/auth' };
      }
      if (!r.ok) return { ok: false, status: 'failed', detail: `Loki HTTP ${r.status}` };
      return { ok: true, status: 'connected', detail: `Loki reachable at ${baseUrl}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
