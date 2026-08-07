// livekit.ts — LiveKitMediaServerAdapter (feature 051): a REAL MediaServerAdapter
// behind the existing port (media.ts), plus the pure, I/O-free token mint it and
// libs/integrations' verify() both use. Landfall never touches media itself — it
// mints a participant a signed join token for THEIR OWN LiveKit deployment
// (research.md D1). The vendor `livekit-server-sdk` is ADOPTED for the mint rather
// than hand-rolled (research.md D2): the claim format is a vendor contract this
// repo does not own, and the SDK is used ONLY for this pure signing step — the one
// network call (verify()'s ListRooms) goes through the integrations framework's
// injected `ctx.fetchImpl` instead, in libs/integrations/src/livekit-adapter.ts.
//
// GR-001/FR-017: this file NEVER reads a credential from the environment. Every
// (apiKey, apiSecret, url) triple it touches is the caller's own, resolved from the
// organization's stored connection. `AccessToken`'s constructor falls back to
// `process.env.LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` when given a falsy key/secret
// — assertCredentials() below refuses BEFORE that fallback can ever trigger.
import { AccessToken } from 'livekit-server-sdk';
import type { IssueTokenOptions, MediaServerAdapter, VoiceRoomToken } from './media';

/** One organization's LiveKit deployment. */
export interface LiveKitConfig {
  /** The server's own websocket URL (wss://…), returned to clients verbatim. */
  url: string;
  apiKey: string;
  apiSecret: string;
}

const DEFAULT_TTL_MS = 60 * 60 * 1000; // unchanged from SimulatedMediaServerAdapter's default

function assertCredentials(apiKey: string, apiSecret: string): void {
  // Never let livekit-server-sdk's own env-var fallback kick in (GR-001) — every
  // credential must come from the caller's own stored connection, never a process
  // environment variable this code did not itself read.
  if (!apiKey || !apiSecret) {
    throw new Error('LiveKit apiKey/apiSecret are required and must not be empty');
  }
}

function ttlSeconds(ttlMs: number): string {
  return `${Math.max(1, Math.round(ttlMs / 1000))}s`;
}

/**
 * Mints a participant JOIN token for room `{slug}:{incidentId}` (per the
 * MediaServerAdapter contract) with LEAST-PRIVILEGE grants — join, publish,
 * subscribe, publish-data — and NO administrative grant (FR-003, data-model §6).
 */
export async function mintLiveKitToken(
  config: LiveKitConfig,
  opts: { room: string; identity: string; ttlMs?: number },
): Promise<string> {
  assertCredentials(config.apiKey, config.apiSecret);
  const at = new AccessToken(config.apiKey, config.apiSecret, {
    identity: opts.identity,
    ttl: ttlSeconds(opts.ttlMs ?? DEFAULT_TTL_MS),
  });
  at.addGrant({
    room: opts.room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    // Deliberately absent: roomAdmin, roomList, roomCreate — a participant token
    // must not be able to administer the deployment (Principle II/V).
  });
  return at.toJwt();
}

/**
 * Mints a short-lived, `roomList`-ONLY admin token — used exclusively by
 * `verify()`'s health check (libs/integrations/src/livekit-adapter.ts) and NEVER
 * returned to any client (data-model §6).
 */
export async function mintLiveKitAdminToken(
  config: Pick<LiveKitConfig, 'apiKey' | 'apiSecret'>,
  opts: { ttlMs?: number } = {},
): Promise<string> {
  assertCredentials(config.apiKey, config.apiSecret);
  const at = new AccessToken(config.apiKey, config.apiSecret, { ttl: ttlSeconds(opts.ttlMs ?? 60_000) });
  at.addGrant({ roomList: true });
  return at.toJwt();
}

/**
 * A REAL MediaServerAdapter (FR-003): implements the same port
 * `SimulatedMediaServerAdapter` does, `simulated = false`, and reports the
 * organization's own server `url`. One instance is built PER REQUEST from the
 * organization's resolved connection (apps/core-api/src/voice/voice.service.ts) —
 * there is no process-wide singleton to hold a credential.
 */
export class LiveKitMediaServerAdapter implements MediaServerAdapter {
  readonly id = 'livekit';
  readonly simulated = false;

  constructor(private readonly config: LiveKitConfig) {}

  async issueToken(opts: IssueTokenOptions): Promise<VoiceRoomToken> {
    const ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
    const token = await mintLiveKitToken(this.config, { room: opts.room, identity: opts.identity, ttlMs });
    const expiresAt = new Date((opts.nowMs ?? Date.now()) + ttlMs).toISOString();
    return { room: opts.room, identity: opts.identity, token, url: this.config.url, expiresAt, simulated: false };
  }
}
