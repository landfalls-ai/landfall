// chat-send-port.ts — the send half of a chat provider, as libs/comms sees it
// (pluggable-core US4, research.md R18). Shaped like `ChatPort.sendMessage` in
// @landfall/integrations, restated here because this lib never imports that one
// (dependency inversion, Principle VI — the same posture `slack-comms-adapter.ts`
// has had since feature 028). core-api hands each comms adapter a RESOLVER that
// returns the tenant's already-credential-bound port, so an adapter can never
// reach for another tenant's creds (FR-018): it never sees a credential at all.

import type { OutboundAction } from './types';

export interface ChatSendPort {
  sendMessage(args: { channelRef: string; text: string; updateRef?: string; blocks?: unknown[] }): Promise<{ ok: boolean; messageRef?: string; error?: string }>;
}

/**
 * The tenant's send port for one provider, or `undefined` when that provider
 * is not configured for the tenant. A THROW is different from `undefined` and
 * must stay different (FR-015): an unreachable secrets backend is a recorded
 * failure naming the outage, never a silent "not configured".
 */
export type ChatSendPortResolver = (tenantId: string) => Promise<ChatSendPort | undefined>;

/**
 * Plain-text rendering of provider-neutral actions for a provider that has no
 * button primitive (Teams incoming webhooks, Telegram Bot API text). Appended to
 * the body rather than dropped: the message a responder sees must name the
 * affordances the approver saw in the preview.
 */
export function renderActionsAsText(actions: readonly OutboundAction[] | undefined): string {
  if (!actions || actions.length === 0) return '';
  return `\n\nActions: ${actions.map((a) => `${a.label} (${a.id}=${a.value})`).join(' · ')}`;
}
