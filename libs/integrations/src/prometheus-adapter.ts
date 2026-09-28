// prometheus-adapter.ts — Prometheus integration (20260824-otel-collector, US2, T028).
//
// Unlike every other telemetry adapter in this directory (Datadog/Coralogix/Sentry, each a SaaS
// with a fixed, well-known API host), Prometheus is self-hosted per organization — there is no
// single "the" Prometheus host to derive from a region/domain selector, so `baseUrl` is a plain
// user-supplied URL field, the same shape AWS/Azure/GCP's endpoint overrides use for a
// non-standard host. For THIS deployment specifically (spec.md's Assumptions), the real value is
// the compose-internal `http://prometheus:9090` — reachable only because core-api runs on the
// same host, a genuine limitation of Prometheus as a *customer-facing* source that is recorded
// there rather than discovered later.
//
// verify() calls Prometheus's own `/api/v1/status/buildinfo` — a cheap, unauthenticated-by-
// Prometheus-itself, read-only endpoint that exists purely to answer "is this actually a
// Prometheus, and is it reachable" (contracts/prometheus-signal-plugin.md).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import { ALLOW_PLAIN_HTTP_PRIVATE_FIELD } from './plain-http-private';

export class PrometheusIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'prometheus';
  readonly name = 'Prometheus';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/otel-prometheus';
  readonly configSchema = {
    fields: [
      {
        key: 'baseUrl',
        label: 'Base URL',
        type: 'url' as const,
        required: true,
        help: "Your Prometheus server's base URL, e.g. http://prometheus:9090 for this deployment's own self-hosted instance.",
      },
      {
        key: 'bearerToken',
        label: 'Bearer token (optional)',
        type: 'secret' as const,
        required: false,
        help: 'Only needed if your Prometheus sits behind a reverse proxy requiring bearer-token auth.',
      },
      {
        key: 'basicAuthUsername',
        label: 'Basic auth username (optional)',
        type: 'text' as const,
        required: false,
        help: 'Only needed if your Prometheus requires HTTP basic auth. Ignored when a bearer token is set.',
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
      const r = await f(`${baseUrl.replace(/\/+$/, '')}/api/v1/status/buildinfo`, { headers });
      if (r.status === 401 || r.status === 403) {
        return { ok: false, status: 'failed', detail: 'Prometheus: credentials rejected (401/403)' };
      }
      if (!r.ok) return { ok: false, status: 'failed', detail: `Prometheus HTTP ${r.status}` };
      return { ok: true, status: 'connected', detail: `Prometheus reachable at ${baseUrl}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
