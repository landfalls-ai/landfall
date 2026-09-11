// teams-adapter.ts — Microsoft Teams integration (feature 018d). Transport is an
// Incoming Webhook URL (the URL is the credential). Verify POSTs a minimal card →
// 200; NOTE this posts a VISIBLE test message (webhooks have no read/ping). URL is
// user-supplied at runtime; injected fetch for tests.
//
// pluggable-core US4 (research.md R18, review F23): `sendMessage` posts an
// Adaptive Card through the same webhook, so `TeamsCommsAdapter` (libs/comms) has
// a real send behind it. An incoming webhook is bound to ONE channel when it is
// created in Teams, so there is no user lookup and no channel creation — both are
// declared unsupported in `chatCapabilities()`, and a caller that needs them gets
// a refusal rather than a silent no-op.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import type { ChatIntegrationAdapter, ChatPortCapabilities, ChatSendEnvelope, ChatSendResult } from './capability-ports';

/** The Adaptive Card envelope an incoming webhook accepts. Exported for tests. */
export function teamsAdaptiveCardPayload(text: string): Record<string, unknown> {
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [{ type: 'TextBlock', text, wrap: true }],
        },
      },
    ],
  };
}

export class TeamsIntegrationAdapter implements IntegrationAdapter, ChatIntegrationAdapter {
  readonly id = 'teams';
  readonly name = 'Microsoft Teams';
  readonly capabilities = ['chat'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Teams.tsx.
  readonly docsPath = 'integrations/teams';
  readonly configSchema = {
    fields: [
      {
        key: 'webhookUrl',
        label: 'Incoming webhook URL',
        type: 'secret' as const,
        required: true,
        help: 'Teams channel incoming-webhook URL (a health check posts a test message; incident updates post through it too)',
        // specs/106-url-ssrf-boundary (senior design review S1): a credential-shaped
        // network destination, still subject to the address/scheme SSRF check even
        // though it renders as `type: 'secret'` (so it is never echoed to the client).
        urlPolicy: true,
      },
    ],
  };

  /** Send only: a webhook is bound to one channel and exposes no directory. */
  chatCapabilities(): ChatPortCapabilities {
    return { send: true, lookupUser: false, ensureChannel: false };
  }

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const url = String(config.webhookUrl ?? '');
    if (!url) return { ok: false, status: 'failed', detail: 'webhookUrl required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Landfall connected ✓ (health check)' }) });
      return r.ok ? { ok: true, status: 'connected', detail: 'posted a test message to the Teams webhook' } : { ok: false, status: 'failed', detail: `Teams webhook HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }

  /**
   * Post an Adaptive Card to the configured incoming webhook. `channelRef` is
   * informational only (the webhook already names its channel); `updateRef` is
   * refused because an incoming webhook cannot edit a posted message. Returns a
   * result rather than throwing so the caller records `comms.message.failed`
   * honestly.
   */
  async sendMessage(config: IntegrationConfigValues, args: ChatSendEnvelope, ctx: VerifyContext): Promise<ChatSendResult> {
    const url = String(config.webhookUrl ?? '');
    if (!url) return { ok: false, error: 'webhookUrl required' };
    if (args.updateRef) return { ok: false, error: 'Teams incoming webhooks cannot update a posted message' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(teamsAdaptiveCardPayload(args.text)),
      });
      if (!r.ok) return { ok: false, error: `Teams webhook HTTP ${r.status}` };
      // A webhook returns no message id; the ref is the channel the webhook is bound to.
      return { ok: true, messageRef: args.channelRef || 'teams-webhook' };
    } catch (e) {
      return { ok: false, error: `Teams webhook: ${(e as Error).message}` };
    }
  }
}
