// adapter.ts — the CommsAdapter port (feature 009). The ONLY egress boundary.
// Credential-proxied + scoped; never under agent control. The only registered
// adapter here is dry-run/simulation; real Slack/Teams adapters implement this
// same interface behind explicit human-configured credentials (a later step).

import type { CommsAdapterResult, OutboundAction } from './types';

export interface OutboundEnvelope {
  channel: string;
  body: string;
  /**
   * Interactive affordances (Landfall Edge US8), provider-neutral — see
   * `OutboundAction`. OPTIONAL, and an adapter that cannot render them MUST
   * still send `body`: an affordance is an addition to a message, never the
   * message. Every adapter that existed before this field keeps compiling and
   * keeps behaving identically, because no caller before US8 sets it.
   */
  actions?: readonly OutboundAction[];
}

export interface CommsAdapterContext {
  tenantId: string;
  incidentId: string;
  sentBy: string;
}

export interface CommsAdapter {
  readonly id: string;
  supports(channel: string): boolean;
  send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult>;
}

export function selectAdapter(adapters: CommsAdapter[], channel: string): CommsAdapter | undefined {
  return adapters.find((a) => a.supports(channel));
}
