// adapter.ts — the CommsAdapter port (feature 009). The ONLY egress boundary.
// Credential-proxied + scoped; never under agent control. The only registered
// adapter here is dry-run/simulation; real Slack/Teams adapters implement this
// same interface behind explicit human-configured credentials (a later step).

import type { CommsAdapterResult } from './types';

export interface OutboundEnvelope {
  channel: string;
  body: string;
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
