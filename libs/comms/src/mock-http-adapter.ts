// mock-http-adapter.ts — a CommsAdapter that posts to a configured HTTP webhook
// (feature 016). In dev/CI this points at a LOCAL mock server (Slack/Teams/PagerDuty
// incoming-webhook shaped) so the approval-gated egress runs end to end with demo
// creds — NEVER a real provider (real integrations are feature 018, credential-
// wizard-gated). `fetch` is injectable so the adapter is unit-testable without a
// server. Still runs ONLY after a human approval (the send gate is unchanged).

import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { CommsAdapterResult } from './types';

export class MockHttpCommsAdapter implements CommsAdapter {
  readonly id = 'mock-http';
  constructor(private readonly webhookUrl: string, private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

  /** No kind of its own: answers by list position, like the simulation adapter. */
  channelKinds(): string[] {
    return [];
  }

  supports(_channel: string): boolean {
    return true; // the local mock accepts any channel
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    try {
      const r = await this.fetchImpl(this.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel: msg.channel, text: msg.body, incidentId: ctx.incidentId }),
      });
      if (!r.ok) return { ok: false, simulated: false, error: `mock webhook HTTP ${r.status}` };
      // simulated:false — a REAL HTTP post happened, but to a LOCAL mock (not a real provider)
      return { ok: true, simulated: false, output: `posted to local mock (${msg.channel}) at ${this.webhookUrl}` };
    } catch (e) {
      return { ok: false, simulated: false, error: `mock webhook: ${(e as Error).message}` };
    }
  }
}
