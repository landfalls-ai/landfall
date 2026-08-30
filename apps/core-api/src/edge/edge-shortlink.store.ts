// edge-shortlink.store.ts — the short join link (follow-up to feature 021).
//
// The magic link's own credential (a signed JWT ticket) is what makes the URL
// long — a self-verifying token has to carry its signature. This store lets
// the URL a human actually copies be a short opaque code instead: the code
// resolves server-side to {slug, incidentId, ticket}, so no incident data or
// credential material sits in the link's own text.
//
// Redis, not Postgres, mirroring tenant-idp/sign-in-state.store.ts's own
// reasoning: high churn, a short natural TTL matching the ticket it points at,
// and a Redis outage should fail link resolution closed rather than leave a
// half-working state around.
//
// Deliberately NOT single-use on its own (no GETDEL): the ticket it points at
// already enforces single-use, event-sourced, in EdgeShareService.consume().
// Making the code itself single-use too would race the two mechanisms against
// each other — a network failure between "the code resolved" and "the ticket
// was consumed" would strand a still-valid ticket behind a burned code, with
// no way to retry. Letting the ticket be the one place single-use is decided
// avoids that.
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import Redis from 'ioredis';
import { AppConfigService } from '@landfall/config';

const KEY_PREFIX = 'landfall:edge:shortlink:';

export interface EdgeShortLinkEntry {
  slug: string;
  incidentId: string;
  ticket: string;
}

@Injectable()
export class EdgeShortLinkStore {
  private readonly logger = new Logger(EdgeShortLinkStore.name);
  private client: Redis | undefined;

  constructor(private readonly config: AppConfigService) {}

  private redis(): Redis {
    if (!this.client) {
      this.client = new Redis(this.config.redisUrl, {
        maxRetriesPerRequest: 2,
        lazyConnect: false,
      });
      this.client.on('error', (error) => {
        this.logger.warn(`edge short-link store: ${error.message}`);
      });
    }
    return this.client;
  }

  /**
   * Write the entry and return its short code.
   *
   * 6 random bytes (base64url, ~8 chars) is plenty against guessing — the
   * code alone resolves nothing on its own beyond a redirect to the real,
   * still-independently-verified ticket, and it lives for `ttlSeconds` at
   * most (feature 021's own 15-minute ticket TTL, passed in by the caller
   * rather than duplicated here).
   *
   * A Redis failure throws 503 — same fail-closed contract as the sign-in
   * state store. A share link minted without durable server-side state to
   * resolve would be a link that silently never works.
   */
  async create(entry: EdgeShortLinkEntry, ttlSeconds: number): Promise<string> {
    const code = randomBytes(6).toString('base64url');
    try {
      await this.redis().set(KEY_PREFIX + code, JSON.stringify(entry), 'EX', ttlSeconds);
    } catch (error) {
      this.logger.error(
        `could not write short link: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
    return code;
  }

  /** Resolve a code, or null if it never existed, expired, or is malformed. */
  async resolve(code: string): Promise<EdgeShortLinkEntry | null> {
    if (!code || code.length > 64) return null;
    let raw: string | null;
    try {
      raw = await this.redis().get(KEY_PREFIX + code);
    } catch (error) {
      this.logger.error(
        `could not resolve short link: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw) as EdgeShortLinkEntry;
    } catch {
      return null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.quit().catch(() => undefined);
  }
}
