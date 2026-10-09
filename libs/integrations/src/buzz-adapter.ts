// buzz-adapter.ts — Buzz (Block's Nostr-based team chat) as a chat integration
// (feature 20260905-104436-buzz-acp-integration, research.md R5, data-model §1).
//
// Unlike every other chat provider here, NO credential is typed into the wizard:
// the bot's secp256k1 key is generated server-side by `BuzzConnectionService`
// and lives in the SecretsBackend from the moment it exists (FR-016). The two
// schema fields are the non-secret addressing — which relay and which channel —
// so the generic wizard can still describe the provider; the real connection
// flow is the dedicated `BuzzConnection` panel + `o/:slug/buzz` routes.
//
// `verify()` is a read: a NIP-98-signed `POST /count` for the channel. A relay
// that accepts the signed read as this pubkey is one where the bot has been
// admitted (`buzz channels add-member --role bot`); a 401/403 means the admin
// has not run that step yet. Never a write, never a message.
import { FetchRelayClient, KIND_CHANNEL_MESSAGE, type RelayClient } from '@landfall/buzz-bridge';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export const BUZZ_INTEGRATION_ID = 'buzz';

/** Only https relays outside test: a relay URL is where a signed read goes. */
export function isAcceptableRelayUrl(url: string, allowInsecure = false): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === 'https:') return true;
  return allowInsecure && u.protocol === 'http:';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Builds the relay client `verify()` reads through; injected so tests never hit a network. */
export type BuzzRelayClientFactory = (relayUrl: string, secretKey: string, ctx: VerifyContext) => RelayClient;

const defaultFactory: BuzzRelayClientFactory = (relayUrl, secretKey, ctx) =>
  new FetchRelayClient(relayUrl, secretKey, ctx.fetchImpl as never);

export class BuzzIntegrationAdapter implements IntegrationAdapter {
  readonly id = BUZZ_INTEGRATION_ID;
  readonly name = 'Buzz';
  readonly capabilities = ['chat'] as const;
  readonly docsPath = 'integrations/buzz';
  readonly configSchema = {
    fields: [
      { key: 'relayUrl', label: 'Relay URL', type: 'url' as const, required: true, help: 'Your Buzz community relay, e.g. https://acme.communities.buzz.xyz' },
      { key: 'channelId', label: 'Channel id', type: 'text' as const, required: true, help: 'The channel that receives incident updates (buzz channels list)' },
    ],
  };

  constructor(
    private readonly clientFactory: BuzzRelayClientFactory = defaultFactory,
    private readonly allowInsecureRelay = false,
  ) {}

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const relayUrl = String(config.relayUrl ?? '').trim();
    const channelId = String(config.channelId ?? '').trim();
    const secretKey = typeof config.secretKey === 'string' ? config.secretKey : '';
    if (!isAcceptableRelayUrl(relayUrl, this.allowInsecureRelay)) {
      return { ok: false, status: 'failed', detail: 'relayUrl must be an https URL' };
    }
    if (!UUID.test(channelId)) return { ok: false, status: 'failed', detail: 'channelId must be a UUID' };
    if (!secretKey) {
      return { ok: false, status: 'failed', detail: 'no bot identity yet — connect Buzz from the Buzz panel first' };
    }
    try {
      const client = this.clientFactory(relayUrl, secretKey, ctx);
      const count = await client.count([{ kinds: [KIND_CHANNEL_MESSAGE], '#h': [channelId], limit: 1 }]);
      return { ok: true, status: 'connected', detail: `relay accepted a signed read of the channel (${count} messages)` };
    } catch (e) {
      const message = (e as Error).message;
      const denied = /\b(401|403)\b/.test(message);
      return {
        ok: false,
        status: 'failed',
        detail: denied
          ? 'the relay refused this identity — add it to the channel as a bot member (and attest it for a closed channel)'
          : message,
      };
    }
  }
}
