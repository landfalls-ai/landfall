// opsgenie-adapter.ts — Opsgenie integration (feature 018d). Verify = GET /v2/account
// with a GenieKey (see research.md). Key is user-supplied at runtime; injected fetch
// for tests. EU accounts use api.eu.opsgenie.com.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class OpsgenieIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'opsgenie';
  readonly name = 'Opsgenie';
  readonly capabilities = ['paging'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Opsgenie.tsx —
  // narrates both this read connection and the already-shipped (feature 052)
  // POST /triggers/opsgenie trigger webhook in one page.
  readonly docsPath = 'integrations/opsgenie';
  readonly configSchema = {
    fields: [
      { key: 'apiKey', label: 'API key (GenieKey)', type: 'secret' as const, required: true, help: 'Opsgenie API integration key' },
      { key: 'region', label: 'Region', type: 'select' as const, required: false, options: ['us', 'eu'], help: 'EU accounts use api.eu.opsgenie.com' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const key = String(config.apiKey ?? '');
    if (!key) return { ok: false, status: 'failed', detail: 'apiKey required' };
    const host = config.region === 'eu' ? 'api.eu.opsgenie.com' : 'api.opsgenie.com';
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`https://${host}/v2/account`, { headers: { authorization: `GenieKey ${key}` } });
      return r.ok ? { ok: true, status: 'connected', detail: 'connected to Opsgenie' } : { ok: false, status: 'failed', detail: `Opsgenie HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
