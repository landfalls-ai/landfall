// sentry-adapter.ts — Sentry integration (feature 20260819-121117). Verify = GET
// /api/0/organizations/{orgSlug}/?detailed=0 with Authorization: Bearer <authToken>
// against the account's API base (research.md Decision 1/12.1/12.2) — a single call
// that both confirms the token authenticates and confirms the org slug is correct,
// mirroring Coralogix's single-call "list actions" verify. `detailed=0` avoids
// Sentry embedding every project/team in the response, which the verify call
// doesn't need. Modelled on coralogix-adapter.ts (bearer token + a derived API
// host), not datadog-adapter.ts (Datadog's `site` is a closed enum; Sentry's
// self-hosted base is a free-text override, structurally Coralogix's shape).
// Keys are user-supplied at runtime; injected fetch for tests.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

const DEFAULT_API_BASE = 'https://sentry.io';

/** Sentry Cloud by default; a self-hosted origin override strips any trailing
 * slash so `${apiBase}/api/0/...` never produces a doubled `//api/0/...`. */
function resolveApiBase(config: IntegrationConfigValues): string {
  const override = typeof config.apiBase === 'string' ? config.apiBase.trim() : '';
  return (override || DEFAULT_API_BASE).replace(/\/+$/, '');
}

export class SentryIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'sentry';
  readonly name = 'Sentry';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/sentry';
  readonly configSchema = {
    fields: [
      { key: 'authToken', label: 'Auth token', type: 'secret' as const, required: true, help: 'A Sentry Internal Integration token or Organization Auth Token (Authorization: Bearer).' },
      { key: 'orgSlug', label: 'Organization slug', type: 'text' as const, required: true, help: "Your Sentry organization's slug, e.g. acme-inc." },
      { key: 'projectSlug', label: 'Default project slug', type: 'text' as const, required: false, help: "Used when a read request doesn't name a project explicitly." },
      { key: 'apiBase', label: 'API base override', type: 'url' as const, required: false, help: 'Leave blank for Sentry Cloud (sentry.io). Set only for a self-hosted Sentry instance.' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const authToken = String(config.authToken ?? '');
    const orgSlug = String(config.orgSlug ?? '');
    if (!authToken) return { ok: false, status: 'failed', detail: 'authToken required' };
    if (!orgSlug) return { ok: false, status: 'failed', detail: 'orgSlug required' };
    const apiBase = resolveApiBase(config);
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`${apiBase}/api/0/organizations/${encodeURIComponent(orgSlug)}/?detailed=0`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (r.status === 401) return { ok: false, status: 'failed', detail: 'Sentry auth token rejected (401)' };
      if (r.status === 403) return { ok: false, status: 'failed', detail: 'Sentry auth token lacks required scope (403)' };
      if (r.status === 404) return { ok: false, status: 'failed', detail: `Sentry organization "${orgSlug}" not found (404)` };
      if (!r.ok) return { ok: false, status: 'failed', detail: `Sentry validate HTTP ${r.status}` };
      return { ok: true, status: 'connected', detail: `Sentry organization "${orgSlug}" verified` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
