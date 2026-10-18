// grafana-adapter.ts — Grafana integration (20260822-124217-grafana, US1/US2, T023).
//
// Like Prometheus and Loki, Grafana is self-hosted per organization — there is no single "the"
// Grafana host to derive from a region/domain selector, so `baseUrl` is a plain user-supplied URL
// field, the same shape prometheus-adapter.ts/loki-adapter.ts use. For THIS deployment
// specifically (spec.md's Assumptions), the real value is the compose-internal
// `http://grafana:3000`, reachable only because core-api runs on the same host — the same
// dogfooding-reachability caveat already recorded for Prometheus/Loki.
//
// `serviceAccountToken` is Grafana's own modern auth mechanism (a Grafana Service Account +
// Service Account Token, `glsa_...` prefix, research.md R1/R3) — `Viewer` role recommended.
// Grafana itself enforces read-only at that role independent of what Landfall calls (a real 403
// on a write attempt, live-verified) — FR-004's read-only guarantee is defense-in-depth, not
// Landfall's self-restraint alone.
//
// verify() calls Grafana's own `/api/datasources` — NOT `/api/health`, which answers `200` even
// for a garbage/missing token (research.md R2, the identical trap Loki's `verify()` avoided by not
// using `/ready`). A Grafana connection saved against a bad token would verify as "connected"
// against `/api/health` and then reject every real query — exactly the "configured but
// unverified" outcome spec.md US2 acceptance scenario 2 forbids. `/api/datasources` is equally
// cheap and read-only, and it exercises the same base-URL+bearer-token path the plugin's real
// queries use (matching LokiIntegrationAdapter.verify()'s own precedent of calling a real API
// endpoint, not a bare readiness probe).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import { ALLOW_PLAIN_HTTP_PRIVATE_FIELD } from './plain-http-private';

export class GrafanaIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'grafana';
  readonly name = 'Grafana';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/grafana';
  readonly configSchema = {
    fields: [
      {
        key: 'baseUrl',
        label: 'Base URL',
        type: 'url' as const,
        required: true,
        help: "Your Grafana server's base URL, e.g. http://grafana:3000 for this deployment's own self-hosted instance.",
      },
      {
        key: 'serviceAccountToken',
        label: 'Service account token',
        type: 'secret' as const,
        required: true,
        help: "A Grafana service account token with the Viewer role. Create it under Administration → Service accounts → Add service account → Add service account token. Grafana itself enforces read-only at the Viewer role, independent of what Landfall calls.",
      },
      ALLOW_PLAIN_HTTP_PRIVATE_FIELD,
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const baseUrl = String(config.baseUrl ?? '').trim();
    if (!baseUrl) return { ok: false, status: 'failed', detail: 'baseUrl required' };
    const serviceAccountToken = String(config.serviceAccountToken ?? '').trim();
    if (!serviceAccountToken) return { ok: false, status: 'failed', detail: 'serviceAccountToken required' };

    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      // NOT /api/health — see this file's header comment (research.md R2).
      const r = await f(`${baseUrl.replace(/\/+$/, '')}/api/datasources`, {
        headers: { Authorization: `Bearer ${serviceAccountToken}` },
      });
      if (r.status === 401 || r.status === 403) {
        return { ok: false, status: 'failed', detail: 'Grafana: credentials rejected (401/403) — check the service account token' };
      }
      if (!r.ok) return { ok: false, status: 'failed', detail: `Grafana HTTP ${r.status}` };
      return { ok: true, status: 'connected', detail: `Grafana reachable at ${baseUrl}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
