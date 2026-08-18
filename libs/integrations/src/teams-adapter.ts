// teams-adapter.ts — Microsoft Teams integration (feature 018d). Transport is an
// Incoming Webhook URL (the URL is the credential). Verify POSTs a minimal card →
// 200; NOTE this posts a VISIBLE test message (webhooks have no read/ping). URL is
// user-supplied at runtime; injected fetch for tests.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class TeamsIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'teams';
  readonly name = 'Microsoft Teams';
  readonly capabilities = ['chat'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Teams.tsx.
  readonly docsPath = 'integrations/teams';
  readonly configSchema = {
    fields: [
      { key: 'webhookUrl', label: 'Incoming webhook URL', type: 'secret' as const, required: true, help: 'Teams channel incoming-webhook URL (a health check posts a test message)' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const url = String(config.webhookUrl ?? '');
    if (!url) return { ok: false, status: 'failed', detail: 'webhookUrl required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Landfall connected ✓ (health check)' }) });
      return r.ok ? { ok: true, status: 'connected', detail: 'posted a test message to the Teams webhook' } : { ok: false, status: 'failed', detail: `Teams webhook HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
