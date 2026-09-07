// buzz-comms-adapter.ts — the Buzz CommsAdapter (feature
// 20260905-104436-buzz-acp-integration, research.md R4 D10).
//
// The senior design review rejected a parallel sender for Buzz: `adapter.ts` is
// THE egress boundary, so a post to a Buzz relay is a comms message like any
// other — drafted, approved (under the org's standing approval) and sent through
// `CommsService`, and this adapter is what `send` dispatches to. It is
// registered by CommsService ONLY when the tenant has a verified Buzz connection
// AND real egress explicitly enabled; otherwise the dry-run SimulationCommsAdapter
// answers and nothing reaches a relay.
//
// Dependency inversion, exactly as `slack-comms-adapter.ts`: this module does not
// import @landfall/integrations. The per-tenant config (relay, channel, the
// secret key, the owner attestation) and the relay client come in through two
// injected ports, so libs/comms stays free of provider I/O and the whole adapter
// is unit-testable with a fake relay.
//
// SAFETY: `send()` resolves the tenant's own config via `resolveConfig` and never
// another tenant's key (FR-018). A missing config is a recorded failure, never a
// silent drop and never a real call.
import {
  buildCanvas,
  buildChannelMessage,
  isAuthTag,
  isBuzzTarget,
  KIND_CANVAS,
  parseBuzzTarget,
  replaceLandfallSection,
  type AuthTag,
  type RelayClient,
} from '@landfall/buzz-bridge';
import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { CommsAdapterResult } from './types';

/** The tenant's resolved Buzz connection, secrets included. SERVER-SIDE ONLY. */
export interface BuzzResolvedConfig {
  relayUrl: string;
  channelId: string;
  secretKey: string;
  authTag?: AuthTag | null;
}

/** Resolve the tenant's Buzz config-with-secrets (or undefined when not configured). */
export type BuzzConfigResolver = (tenantId: string) => Promise<BuzzResolvedConfig | undefined>;

/** Builds the relay client for one resolved config — the only place the key is used. */
export type BuzzRelayPort = (config: BuzzResolvedConfig) => RelayClient;

export class BuzzCommsAdapter implements CommsAdapter {
  readonly id = 'buzz';

  constructor(
    private readonly relay: BuzzRelayPort,
    private readonly resolveConfig: BuzzConfigResolver,
  ) {}

  channelKinds(): string[] {
    return ['buzz'];
  }

  /** Buzz-shaped targets only (`buzz:<channelId>…`); everything else falls through. */
  supports(channel: string): boolean {
    return isBuzzTarget(channel);
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    const config = await this.resolveConfig(ctx.tenantId);
    if (!config) {
      return { ok: false, simulated: false, error: 'buzz not configured for tenant' };
    }
    let target;
    try {
      target = parseBuzzTarget(msg.channel);
    } catch (e) {
      return { ok: false, simulated: false, error: (e as Error).message };
    }
    if (target.channelId !== config.channelId) {
      // A draft addressed to a channel other than the connection's is refused
      // rather than redirected: the standing approval covers ONE channel.
      return { ok: false, simulated: false, error: 'buzz target channel is not the connected channel' };
    }
    const authTag = isAuthTag(config.authTag) ? config.authTag : null;
    const client = this.relay(config);
    try {
      if (target.canvas) {
        const current = await client.query([{ kinds: [KIND_CANVAS], '#h': [config.channelId], limit: 1 }]);
        const document = current[0]?.content ?? '';
        const next = replaceLandfallSection(document, msg.body);
        const event = buildCanvas({ channelId: config.channelId, content: next, authTag, secretKey: config.secretKey });
        const res = await client.publish(event);
        return res.ok
          ? { ok: true, simulated: false, output: res.id ?? event.id }
          : { ok: false, simulated: false, error: res.message ?? 'relay rejected the canvas' };
      }
      const event = buildChannelMessage({
        channelId: config.channelId,
        content: msg.body,
        root: target.root,
        reply: target.reply,
        authTag,
        secretKey: config.secretKey,
      });
      const res = await client.publish(event);
      return res.ok
        ? { ok: true, simulated: false, output: res.id ?? event.id }
        : { ok: false, simulated: false, error: res.message ?? 'relay rejected the message' };
    } catch (e) {
      // Never the relay's raw body in a timeline event: the error is summarized.
      return { ok: false, simulated: false, error: `buzz relay error: ${(e as Error).message.slice(0, 200)}` };
    }
  }
}
