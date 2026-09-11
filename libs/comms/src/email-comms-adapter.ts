// email-comms-adapter.ts — the Email CommsAdapter (epic #197, notification
// channel breadth). Bridges the platform's own process-wide outbound-mail
// transport (`MailTransport`, apps/core-api/src/mail/) into the feature-009
// egress gate: drafted -> human-approved -> sent at most once, through
// `CommsService.send` and nothing else. Registered by CommsService ONLY when
// the tenant has explicitly enabled real egress — the same gate Slack/Teams/
// Telegram/Buzz already sit behind.
//
// Unlike those four, email has no per-tenant credential to resolve: this
// adapter takes ONE injected send port bound once, process-wide (research.md
// R4), not a per-tenant ChatSendPortResolver — there is no "not configured
// for this tenant" outcome for a channel that rides the platform's own
// always-on mail transport.
//
// Bound to MailTransport, NOT MailerService (senior design review finding
// M2, 2026-09-11): MailerService.send() catches and swallows every delivery
// error internally and never throws, which would make comms.message.failed
// unreachable for email. MailTransport.send() genuinely throws on failure
// (MailTransportRejectedError for a malformed/refused recipient, or any
// other transport error) — this adapter's send() catches that and maps it to
// a recorded failure, never letting it escape as an unhandled exception.
//
// Body-driven by construction (finding M1): OutboundEnvelope carries only
// `channel`/`body`/`actions` — CommsService.send() never derives more than
// that from the timeline for ANY channel — so this adapter (like Slack/
// Teams/Telegram before it) renders its message from the SAME plain-text
// body every other channel receives, not from separate structured fields it
// could never actually be given.
//
// No updateRef handling: unlike Telegram's `!msg=` suffix, the `email:`
// channel grammar defines no edit-target encoding at all
// (contracts/channel-target-grammar.md) — there is nothing of that shape to
// parse out or refuse.

import { incidentPageEmail, type RenderedEmail } from '@landfall/email-templates';
import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import { renderActionsAsText } from './chat-send-port';
import type { CommsAdapterResult } from './types';

export const EMAIL_CHANNEL_KIND = 'email';

/**
 * The tenant-agnostic send port for outbound mail, as libs/comms sees it.
 * Shaped like `MailTransport.send(to, RenderedEmail)` — NOT
 * `MailerService.send()` (finding M2) — restated here because this lib never
 * imports Nest or apps/core-api internals (dependency inversion, the same
 * posture chat-send-port.ts holds for @landfall/integrations).
 *
 * Unlike ChatSendPortResolver, this is NOT per-tenant and never resolves to
 * `undefined`: the mail transport is one process-wide instance already used
 * for invite/reset mail, so there is no "not configured" outcome for this
 * channel to represent (research.md R4). It DOES reject on a genuine
 * delivery failure — `send()` below catches that.
 */
export type EmailSendPort = (to: string, email: RenderedEmail) => Promise<{ ok: boolean; error?: string }>;

// Deliberately duplicated from apps/core-api/src/mail/mail-transport.port.ts's
// ADDRESS_SHAPE rather than imported: libs/comms must not depend on an app
// (contracts/channel-target-grammar.md). This is a cheap pre-check only — the
// real, authoritative check happens inside MailTransport.send() itself via
// assertWellFormedAddress, which this adapter's catch block below also
// defers to for any edge case where the two might ever disagree.
const ADDRESS_SHAPE = /^[^\s@<>]+@[^\s@<>]+$/;

function parseEmailAddress(channel: string): string {
  return channel.startsWith(`${EMAIL_CHANNEL_KIND}:`) ? channel.slice(EMAIL_CHANNEL_KIND.length + 1) : '';
}

export class EmailCommsAdapter implements CommsAdapter {
  readonly id = 'email';

  constructor(private readonly sendMail: EmailSendPort) {}

  channelKinds(): string[] {
    return [EMAIL_CHANNEL_KIND];
  }

  supports(channel: string): boolean {
    return channel === EMAIL_CHANNEL_KIND || channel.startsWith(`${EMAIL_CHANNEL_KIND}:`);
  }

  async send(msg: OutboundEnvelope, _ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    const address = parseEmailAddress(msg.channel);
    if (!address) return { ok: false, simulated: false, error: 'email address required' };
    if (!ADDRESS_SHAPE.test(address)) return { ok: false, simulated: false, error: 'malformed email address' };

    // Same treatment Teams/Telegram already give actions: rendered as text
    // appended to the body, since an inline mail message has no button
    // primitive an approver's affordances could otherwise become.
    const body = `${msg.body}${renderActionsAsText(msg.actions)}`;
    const email = incidentPageEmail({ body });

    try {
      const res = await this.sendMail(address, email);
      if (res.ok) return { ok: true, simulated: false, output: 'sent' };
      return { ok: false, simulated: false, error: res.error ?? 'email send failed' };
    } catch (e) {
      // MailTransport.send() DOES throw on a real delivery failure (finding
      // M2) — caught here so it is recorded as comms.message.failed, never an
      // unhandled exception up through the paging sweep.
      return { ok: false, simulated: false, error: `email: ${(e as Error).message}` };
    }
  }
}
