// datadog-adapter.ts — Datadog integration (feature 018e). Verify = GET
// /api/v1/validate with DD-API-KEY against the account's site host (see
// research.md). Keys are user-supplied at runtime; injected fetch for tests.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

const SITES = ['datadoghq.com', 'datadoghq.eu', 'us3.datadoghq.com', 'us5.datadoghq.com', 'ap1.datadoghq.com', 'ddog-gov.com'];

export class DatadogIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'datadog';
  readonly name = 'Datadog';
  readonly capabilities = ['telemetry'] as const;
  // Feature 20260818 (US3): the guide was already published (apps/docs/src/pages/integrations/Datadog.tsx)
  // but this field was simply never set, so ProviderDetail.tsx's "Setup docs" link never rendered.
  readonly docsPath = 'integrations/datadog';
  readonly configSchema = {
    fields: [
      { key: 'apiKey', label: 'API key', type: 'secret' as const, required: true, help: 'Datadog API key (DD-API-KEY)' },
      { key: 'appKey', label: 'Application key', type: 'secret' as const, required: false, help: 'Needed for metric/log reads (DD-APPLICATION-KEY)' },
      { key: 'site', label: 'Site', type: 'select' as const, required: false, options: SITES, help: 'Datadog site (default datadoghq.com)' },
      // Feature 046 (FR-009/FR-028): the signals plugin now reads THIS stored
      // connection instead of the process-wide `DATADOG_API_BASE`, so the one
      // legitimate use of that env var — pointing the simulation harness at a
      // mock Datadog — needs somewhere per-organization to live. Blank means the
      // real Datadog API for the selected site.
      { key: 'apiBase', label: 'API base override', type: 'url' as const, required: false, help: 'Leave blank for real Datadog. Set only to point at a compatible endpoint.' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const apiKey = String(config.apiKey ?? '');
    if (!apiKey) return { ok: false, status: 'failed', detail: 'apiKey required' };
    const site = typeof config.site === 'string' && SITES.includes(config.site) ? config.site : 'datadoghq.com';
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`https://api.${site}/api/v1/validate`, { headers: { 'DD-API-KEY': apiKey } });
      if (!r.ok) return { ok: false, status: 'failed', detail: `Datadog validate HTTP ${r.status}` };
      const body = (await r.json()) as { valid?: boolean };
      return body?.valid ? { ok: true, status: 'connected', detail: `Datadog API key valid (${site})` } : { ok: false, status: 'failed', detail: 'Datadog: API key invalid' };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
