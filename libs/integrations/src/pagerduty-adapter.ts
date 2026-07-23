// pagerduty-adapter.ts — the PagerDuty integration (feature 018c). Health check
// calls the REAL PagerDuty REST API `GET /abilities` with the user's API token
// (see research.md). Token supplied by the user in the wizard at runtime — never
// held by the framework/autopilot. `fetch` injected for unit tests (fixture).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class PagerDutyIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'pagerduty';
  readonly name = 'PagerDuty';
  readonly capabilities = ['paging'] as const;
  readonly configSchema = {
    fields: [
      { key: 'apiToken', label: 'REST API token', type: 'secret' as const, required: true, help: 'PagerDuty REST API token (read access)' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const token = String(config.apiToken ?? '');
    if (!token) return { ok: false, status: 'failed', detail: 'apiToken required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f('https://api.pagerduty.com/abilities', {
        headers: { authorization: `Token token=${token}`, accept: 'application/vnd.pagerduty+json;version=2' },
      });
      if (r.ok) return { ok: true, status: 'connected', detail: 'connected to PagerDuty' };
      return { ok: false, status: 'failed', detail: `PagerDuty HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
