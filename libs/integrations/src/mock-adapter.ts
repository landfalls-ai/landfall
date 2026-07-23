// mock-adapter.ts — a template/test IntegrationAdapter (feature 018a). NO real API:
// it "connects" when the required fields are present (and, if given, a health-check
// URL returns 2xx via the injected fetch). Real provider adapters (Slack/PagerDuty/
// …) follow this shape but call their real API in verify(); their credentials are
// user-entered in the wizard — never here.

import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class MockIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'mock';
  readonly name = 'Mock Provider';
  readonly capabilities = ['chat'] as const;
  readonly configSchema = {
    fields: [
      { key: 'apiKey', label: 'API key', type: 'secret' as const, required: true, help: 'Provider API key' },
      { key: 'baseUrl', label: 'Base URL', type: 'url' as const, required: false, help: 'Optional health-check URL' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    if (!config.apiKey) return { ok: false, status: 'failed', detail: 'apiKey required' };
    const url = typeof config.baseUrl === 'string' ? config.baseUrl : '';
    if (url) {
      const f = ctx.fetchImpl ?? globalThis.fetch;
      const r = await f(url, { headers: { authorization: `Bearer ${String(config.apiKey)}` } });
      if (!r.ok) return { ok: false, status: 'failed', detail: `health check HTTP ${r.status}` };
    }
    return { ok: true, status: 'connected', detail: 'mock provider reachable' };
  }
}
