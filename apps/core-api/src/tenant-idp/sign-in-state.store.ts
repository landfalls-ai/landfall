// sign-in-state.store.ts — feature 043, tasks T040/T041, FR-015/FR-016.
//
// THE ISOLATION ANCHOR. The organization a sign-in belongs to is written here,
// on the server, BEFORE the identity provider is ever contacted — and read back
// at the callback. Nothing the provider returns can change it.
//
// That single property is what makes two organizations sharing an issuer URL
// (every Google Workspace customer; two Entra tenants) safely distinguishable.
// Under a design that derived the tenant from the token's own `iss`/`sub`, they
// would be indistinguishable by construction.
//
// Redis, not Postgres: high churn, a 10-minute lifetime, a natural TTL, and a
// Redis outage failing sign-in CLOSED is the correct behaviour anyway.
//
// Pluggable-core T045: on the process's shared `REDIS_CLIENT` rather than a
// private socket, and on the RAW client rather than the `KeyValueStore` port
// because `redeem` is one atomic `GETDEL` — the port has no read-and-delete,
// and a get-then-del pair is exactly the replay race this record exists to
// close. Under `KV_STORE=memory` there is no client; both operations then
// fail closed (503) naming the selector, never a silent in-process fallback.

import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '@landfall/kv';

/** How long a sign-in may take to complete. */
export const SIGN_IN_STATE_TTL_SECONDS = 600;

const KEY_PREFIX = 'landfall:idp:state:';

export type SignInMode = 'signin' | 'test' | 'cli';

export interface SignInState {
  /** THE ISOLATION ANCHOR — written before the provider is contacted. */
  organizationId: string;
  organizationSlug: string;
  providerId: string;
  /** PKCE S256 verifier. */
  pkceVerifier: string;
  /** Replay binding, checked against the ID token's `nonce`. */
  nonce: string;
  /** Validated same-origin path. */
  returnTo: string;
  mode: SignInMode;
  /** Loopback port, `mode === 'cli'` only. Never a caller-supplied hostname. */
  cliCallbackPort?: number;
  /** The admin who began a `test` sign-in, so completion can record who tested. */
  startedByUserId?: string;
  createdAt: number;
}

@Injectable()
export class SignInStateStore {
  private readonly logger = new Logger(SignInStateStore.name);

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis | null) {}

  private redis(): Redis {
    if (!this.client) {
      throw new Error('sign-in state store needs the shared Redis client, but KV_STORE=memory provides none');
    }
    return this.client;
  }

  /** A 256-bit URL-safe random value, used for `state`, `nonce` and PKCE. */
  static randomToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /**
   * Write the state and return its opaque handle.
   *
   * A Redis failure throws `503` — sign-in FAILS CLOSED. Proceeding without
   * server-side state would mean the callback had nothing authoritative to
   * compare against, which is the one thing this record exists to provide.
   */
  async create(state: SignInState): Promise<string> {
    const handle = SignInStateStore.randomToken();
    try {
      await this.redis().set(
        KEY_PREFIX + handle,
        JSON.stringify(state),
        'EX',
        SIGN_IN_STATE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.error(
        `could not write sign-in state: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
    return handle;
  }

  /**
   * Read AND DELETE atomically — single-use (FR-016). A replayed callback finds
   * nothing, which is battery case 5.
   *
   * `GETDEL` is one round trip and is atomic, so two concurrent redemptions of
   * the same handle cannot both succeed. A read-then-delete pair would be a
   * race, and the race is exactly the attack.
   */
  async redeem(handle: string): Promise<SignInState | null> {
    if (!handle || handle.length > 256) return null;
    let raw: string | null;
    try {
      raw = await this.redis().getdel(KEY_PREFIX + handle);
    } catch (error) {
      this.logger.error(
        `could not redeem sign-in state: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SignInState;
    } catch {
      return null;
    }
  }
}
