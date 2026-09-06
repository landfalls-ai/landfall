// telegram-comms-adapter.ts — the Telegram CommsAdapter (pluggable-core US4,
// research.md R18). Bridges the tenant's Telegram `ChatPort` (Bot API
// `sendMessage`, `libs/integrations/src/telegram-adapter.ts`) into the
// feature-009 egress gate: drafted → human-approved → sent at most once, through
// `CommsService.send` and nothing else. Registered by CommsService ONLY when the
// tenant has explicitly enabled real egress.
//
// Dependency inversion, exactly as `slack-comms-adapter.ts`: no import of
// @landfall/integrations; the send port arrives through a resolver already bound
// to the tenant's own bot token.
//
// Channel shape: `telegram` (the connection's default chat) or
// `telegram:<chatId>`; `telegram:<chatId>!msg=<messageId>` edits in place.

import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import { renderActionsAsText, type ChatSendPortResolver } from './chat-send-port';
import type { CommsAdapterResult } from './types';

export const TELEGRAM_CHANNEL_KIND = 'telegram';

/** Channel encoding for an in-place edit: `telegram:<chatId>!msg=<messageId>`. */
export function encodeTelegramUpdateTarget(chatId: string, messageId: string): string {
  return `${TELEGRAM_CHANNEL_KIND}:${chatId}!msg=${messageId}`;
}

function parseTelegramChannel(channel: string): { channelRef: string; updateRef?: string } {
  const rest = channel.startsWith(`${TELEGRAM_CHANNEL_KIND}:`) ? channel.slice(TELEGRAM_CHANNEL_KIND.length + 1) : '';
  const m = /^(.*)!msg=(.+)$/.exec(rest);
  if (m) return { channelRef: m[1], updateRef: m[2] };
  return { channelRef: rest };
}

export class TelegramCommsAdapter implements CommsAdapter {
  readonly id = 'telegram';

  constructor(private readonly resolvePort: ChatSendPortResolver) {}

  channelKinds(): string[] {
    return [TELEGRAM_CHANNEL_KIND];
  }

  supports(channel: string): boolean {
    return channel === TELEGRAM_CHANNEL_KIND || channel.startsWith(`${TELEGRAM_CHANNEL_KIND}:`);
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    let port;
    try {
      port = await this.resolvePort(ctx.tenantId);
    } catch (e) {
      return { ok: false, simulated: false, error: `telegram: ${(e as Error).message}` };
    }
    if (!port) {
      return { ok: false, simulated: false, error: 'telegram not configured for tenant' };
    }
    const { channelRef, updateRef } = parseTelegramChannel(msg.channel);
    // The Bot API's inline keyboards need a bot webhook to receive a press,
    // which this connection does not run; affordances are rendered as text.
    const text = `${msg.body}${renderActionsAsText(msg.actions)}`;
    const res = await port.sendMessage({ channelRef, text, updateRef });
    if (res.ok) return { ok: true, simulated: false, output: res.messageRef ?? 'sent' };
    return { ok: false, simulated: false, error: res.error ?? 'telegram send failed' };
  }
}
