// slack-comms-adapter.ts — a real-Slack CommsAdapter (feature 028) that bridges the
// tenant's Slack `ChatPort` (libs/integrations `SlackIntegrationAdapter.sendMessage`)
// into the feature-009 egress gate. It is registered by CommsService ONLY when
// the tenant has real egress explicitly enabled; otherwise the dry-run
// SimulationCommsAdapter (the always-registered default) serves — so NOTHING posts
// to a real Slack workspace by default.
//
// Dependency inversion (Principle VI): this module does NOT import
// @landfall/integrations. The send port arrives through a `ChatSendPortResolver`
// (pluggable-core US4: the same shape the Teams and Telegram adapters take), so
// libs/comms stays free of provider I/O and the whole thing is unit-testable with
// a fake port.
//
// SAFETY: the resolver hands back a port ALREADY bound to `ctx.tenantId`'s own
// credentials, or undefined when Slack isn't configured for that tenant
// (FR-018) — a recorded failure, never a silent drop and never a real call.

import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { ChatSendPortResolver } from './chat-send-port';
import type { CommsAdapterResult, OutboundAction } from './types';

export const SLACK_CHANNEL_KIND = 'slack';

/**
 * Render provider-neutral {@link OutboundAction}s as Slack Block Kit (Landfall
 * Edge US8/T203).
 *
 * ⚠️ THIS IS THE ONLY PLACE IN `libs/comms` THAT KNOWS WHAT BLOCK KIT IS, and
 * keeping it here is the whole reason `OutboundEnvelope.actions` is neutral:
 * the egress PORT stays free of one provider's wire format, and an adapter that
 * cannot render buttons drops them rather than having to learn Slack's schema.
 *
 * The `text` section rides ALONGSIDE the buttons rather than instead of them —
 * Slack uses a message's own `text` for notification previews and for surfaces
 * that cannot render blocks, so a blocks-only message is a contentless push on
 * a responder's phone.
 */
export function renderSlackBlocks(body: string, actions: readonly OutboundAction[]): unknown[] {
  return [
    { type: 'section', text: { type: 'mrkdwn', text: body } },
    {
      type: 'actions',
      elements: actions.map((a) => ({
        type: 'button',
        // `action_id` is the VERB and `value` the SUBJECT — the split the
        // inbound parser (`libs/triggers/src/slack.ts`) reads back, and the
        // reason a vote stays legible in a raw payload.
        action_id: a.id,
        value: a.value,
        text: { type: 'plain_text', text: a.label },
        ...(a.style ? { style: a.style } : {}),
      })),
    },
  ];
}

/** Channel encoding for an in-place update: `<channelRef>!ts=<messageTs>` → chat.update. */
export function encodeUpdateTarget(channelRef: string, messageTs: string): string {
  return `${channelRef}!ts=${messageTs}`;
}

function parseChannel(channel: string): { channelRef: string; updateRef?: string } {
  const m = /^(.*)!ts=(.+)$/.exec(channel);
  if (m) return { channelRef: m[1], updateRef: m[2] };
  return { channelRef: channel };
}

export class SlackCommsAdapter implements CommsAdapter {
  readonly id = 'slack';

  constructor(private readonly resolvePort: ChatSendPortResolver) {}

  channelKinds(): string[] {
    return [SLACK_CHANNEL_KIND];
  }

  /** Slack-shaped targets only: a user id (U…), a channel id (C…/G…), a #channel,
   * or an in-place update target. An `slack:unmatched:` sentinel is NOT supported
   * (it falls through to the simulation adapter and is clearly labelled simulated). */
  supports(channel: string): boolean {
    if (channel.startsWith('slack:unmatched:')) return false;
    const { channelRef } = parseChannel(channel);
    return /^[UCG][A-Z0-9]/.test(channelRef) || channelRef.startsWith('#');
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    let port;
    try {
      port = await this.resolvePort(ctx.tenantId);
    } catch (e) {
      // A secrets-backend failure is recorded as itself, never as "not configured" (FR-015).
      return { ok: false, simulated: false, error: `slack: ${(e as Error).message}` };
    }
    if (!port) {
      // No creds for THIS tenant — never fall back to another tenant's creds (FR-018).
      return { ok: false, simulated: false, error: 'slack not configured for tenant' };
    }
    const { channelRef, updateRef } = parseChannel(msg.channel);
    const blocks =
      msg.actions && msg.actions.length ? { blocks: renderSlackBlocks(msg.body, msg.actions) } : {};
    const res = await port.sendMessage({ channelRef, text: msg.body, updateRef, ...blocks });
    if (res.ok) return { ok: true, simulated: false, output: res.messageRef ?? 'sent' };
    return { ok: false, simulated: false, error: res.error ?? 'slack send failed' };
  }
}
