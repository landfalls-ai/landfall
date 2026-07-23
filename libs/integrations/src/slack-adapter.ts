// slack-adapter.ts — the Slack integration (feature 018c). Health check calls the
// REAL Slack Web API `auth.test` with the user's bot token (see research.md). The
// token is supplied by the user in the wizard at runtime — never held by the
// framework or the autopilot. `fetch` is injected so this is unit-testable with a
// fixture (no real call in the gate).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class SlackIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'slack';
  readonly name = 'Slack';
  readonly capabilities = ['chat'] as const;
  readonly configSchema = {
    fields: [
      { key: 'botToken', label: 'Bot User OAuth token (xoxb-…)', type: 'secret' as const, required: true, help: 'Slack app bot token with chat:write' },
      { key: 'defaultChannel', label: 'Default channel', type: 'text' as const, required: false, help: 'e.g. #incidents' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const token = String(config.botToken ?? '');
    if (!token) return { ok: false, status: 'failed', detail: 'botToken required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f('https://slack.com/api/auth.test', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
      });
      if (!r.ok) return { ok: false, status: 'failed', detail: `Slack auth.test HTTP ${r.status}` };
      const body = (await r.json()) as { ok?: boolean; team?: string; error?: string };
      if (body?.ok) return { ok: true, status: 'connected', detail: `connected to Slack${body.team ? ` team ${body.team}` : ''}` };
      return { ok: false, status: 'failed', detail: `Slack: ${body?.error ?? 'auth failed'}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
