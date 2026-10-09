// teams-comms-adapter.ts — the Microsoft Teams CommsAdapter (pluggable-core US4,
// research.md R18). Bridges the tenant's Teams `ChatPort` (an incoming-webhook
// Adaptive Card post, `libs/integrations/src/teams-adapter.ts`) into the
// feature-009 egress gate: drafted → human-approved → sent at most once, through
// `CommsService.send` and nothing else. Registered by CommsService ONLY when the
// tenant has explicitly enabled real egress; otherwise the dry-run
// SimulationCommsAdapter answers and nothing reaches a webhook.
//
// Dependency inversion, exactly as `slack-comms-adapter.ts`: this module does
// not import @landfall/integrations. The send port arrives through a resolver
// (`ChatSendPortResolver`) already bound to the tenant's own credentials.
//
// Channel shape: `teams` or `teams:<label>`. An incoming webhook is bound to one
// channel when it is created in Teams, so the target after the prefix is a
// label for the timeline, not an address the adapter can redirect to.

import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import { renderActionsAsText, type ChatSendPortResolver } from './chat-send-port';
import type { CommsAdapterResult } from './types';

export const TEAMS_CHANNEL_KIND = 'teams';

export class TeamsCommsAdapter implements CommsAdapter {
  readonly id = 'teams';

  constructor(private readonly resolvePort: ChatSendPortResolver) {}

  channelKinds(): string[] {
    return [TEAMS_CHANNEL_KIND];
  }

  supports(channel: string): boolean {
    return channel === TEAMS_CHANNEL_KIND || channel.startsWith(`${TEAMS_CHANNEL_KIND}:`);
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    let port;
    try {
      port = await this.resolvePort(ctx.tenantId);
    } catch (e) {
      // A secrets-backend failure is recorded as itself, never as "not configured" (FR-015).
      return { ok: false, simulated: false, error: `teams: ${(e as Error).message}` };
    }
    if (!port) {
      // No creds for THIS tenant — never fall back to another tenant's (FR-018).
      return { ok: false, simulated: false, error: 'teams not configured for tenant' };
    }
    const channelRef = msg.channel.startsWith(`${TEAMS_CHANNEL_KIND}:`) ? msg.channel.slice(TEAMS_CHANNEL_KIND.length + 1) : '';
    // Adaptive Cards have buttons, but an incoming webhook has no inbound path
    // to receive a click, so the affordances are rendered as text the reader
    // can act on in the room instead.
    const text = `${msg.body}${renderActionsAsText(msg.actions)}`;
    const res = await port.sendMessage({ channelRef, text });
    if (res.ok) return { ok: true, simulated: false, output: res.messageRef ?? 'sent' };
    return { ok: false, simulated: false, error: res.error ?? 'teams send failed' };
  }
}
