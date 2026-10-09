// telegram-adapter.ts — Telegram integration (feature 018d). Verify = GET getMe with
// the bot token (see research.md); no side effect. Token user-supplied at runtime.
//
// pluggable-core US4 (research.md R18, review F23): `sendMessage` calls the Bot
// API `sendMessage` with the bot token and a chat id (the envelope's `channelRef`,
// else the connection's default `chatId`), so `TelegramCommsAdapter` (libs/comms)
// has a real send behind it. A bot has no directory and cannot create a chat, so
// `lookupUser`/`ensureChannel` are declared unsupported in `chatCapabilities()`.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import type { ChatIntegrationAdapter, ChatPortCapabilities, ChatSendEnvelope, ChatSendResult } from './capability-ports';

export class TelegramIntegrationAdapter implements IntegrationAdapter, ChatIntegrationAdapter {
  readonly id = 'telegram';
  readonly name = 'Telegram';
  readonly capabilities = ['chat'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Telegram.tsx.
  readonly docsPath = 'integrations/telegram';
  readonly configSchema = {
    fields: [
      { key: 'botToken', label: 'Bot token', type: 'secret' as const, required: true, help: 'Token from @BotFather' },
      { key: 'chatId', label: 'Default chat id', type: 'text' as const, required: false, help: 'Chat the bot posts incident updates to when a message names no other (the bot must be a member)' },
    ],
  };

  /** Send only: the Bot API has no email directory and a bot cannot create a chat. */
  chatCapabilities(): ChatPortCapabilities {
    return { send: true, lookupUser: false, ensureChannel: false };
  }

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

  /**
   * Bot API `sendMessage` (or `editMessageText` when `updateRef` names a message
   * id). Returns a result rather than throwing so the caller records
   * `comms.message.failed` honestly. The token travels only in the URL the Bot
   * API defines; it is never echoed in an error.
   */
  async sendMessage(config: IntegrationConfigValues, args: ChatSendEnvelope, ctx: VerifyContext): Promise<ChatSendResult> {
    const token = String(config.botToken ?? '');
    if (!token) return { ok: false, error: 'botToken required' };
    const chatId = args.channelRef || String(config.chatId ?? '');
    if (!chatId) return { ok: false, error: 'Telegram chat id required (no default chat configured)' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    const method = args.updateRef ? 'editMessageText' : 'sendMessage';
    const payload: Record<string, unknown> = { chat_id: chatId, text: args.text };
    if (args.updateRef) payload.message_id = Number(args.updateRef);
    try {
      const r = await f(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: { message_id?: number }; description?: string };
      if (!r.ok || !body?.ok) return { ok: false, error: `Telegram ${method}: ${body?.description ?? `HTTP ${r.status}`}` };
      const messageId = body.result?.message_id;
      return { ok: true, messageRef: messageId !== undefined ? String(messageId) : args.updateRef };
    } catch (e) {
      return { ok: false, error: `Telegram ${method}: ${(e as Error).message}` };
    }
  }
}
