// telegram-adapter.ts — Telegram integration (feature 018d). Verify = GET getMe with
// the bot token (see research.md); no side effect. Token user-supplied at runtime.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class TelegramIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'telegram';
  readonly name = 'Telegram';
  readonly capabilities = ['chat'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Telegram.tsx.
  readonly docsPath = 'integrations/telegram';
  readonly configSchema = {
    fields: [
      { key: 'botToken', label: 'Bot token', type: 'secret' as const, required: true, help: 'Token from @BotFather' },
      { key: 'chatId', label: 'Default chat id', type: 'text' as const, required: false, help: 'Optional default chat' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const token = String(config.botToken ?? '');
    if (!token) return { ok: false, status: 'failed', detail: 'botToken required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`https://api.telegram.org/bot${token}/getMe`);
      if (!r.ok) return { ok: false, status: 'failed', detail: `Telegram HTTP ${r.status}` };
      const body = (await r.json()) as { ok?: boolean; result?: { username?: string }; description?: string };
      return body?.ok
        ? { ok: true, status: 'connected', detail: `connected as @${body.result?.username ?? 'bot'}` }
        : { ok: false, status: 'failed', detail: `Telegram: ${body?.description ?? 'auth failed'}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
