// widget-token.service.ts — feature 046, FR-030/FR-035–FR-038.
//
// Widget code receives a CAPABILITY TOKEN, never a credential. The token
// authenticates it to *Landfall*, names an organization + integration +
// connection, and buys it nothing anywhere else. Landfall performs the provider
// call. This turns the credential wall from a function call into a NETWORK
// BOUNDARY: `SignalsDataProxy` already said it "holds NO credentials itself",
// which was true — but it held a `PluginRegistry` that did, in the same process.
//
// Two artifacts, two lifetimes, never conflated (FR-035):
//   * the widget DESCRIPTOR is durable, stored with the dashboard, and outlives
//     the incident — which is what lets a war room from months ago render;
//   * this TOKEN is ephemeral, minted when a viewer actually opens the widget,
//     and is NEVER embedded in the stored module. A non-expiring token baked into
//     a module would be a bearer credential that works forever if it leaks —
//     precisely what this feature removes.
//
// On the format: a fixed-algorithm HMAC rather than a JWT library. `jose` is
// already a dependency, so this is a deliberate judgement, not an oversight —
// what a general JWT verifier adds here is algorithm agility (`alg: none`, `alg`
// confusion) for a single-issuer, single-audience, single-algorithm token that
// never leaves our own trust boundary. There is no `alg` header to confuse
// because there is no header.

import { Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Audience binding (FR-037): this token is refused by every other interface,
 * exactly as feature 042 requires of the connector's token. A different
 * credential family from a session, not a session with extra fields. */
export const WIDGET_TOKEN_AUDIENCE = 'widget-data';
export const WIDGET_TOKEN_ISSUER = 'landfall';
/** Short by design. A render is a mint; there is no reason for one to outlive it. */
export const WIDGET_TOKEN_TTL_SECONDS = 300;

const PREFIX = 'v1';

/**
 * Everything that scopes a fetch. Every field here is a CLAIM verified
 * server-side, never a parameter (FR-036): widget code cannot name another
 * organization, another account, or a resource outside its declared scope,
 * because none of these are ever read from a request.
 */
export interface WidgetTokenClaims {
  aud: string;
  iss: string;
  exp: number;
  jti: string;
  tenantId: string;
  integrationId: string;
  /** Absent when the organization has exactly one connection for this provider. */
  connectionId?: string;
  moduleId: string;
  /** The VIEWER's actor id — the mint's own session, not the widget author's
   * (FR-038). This is what makes "enforced per-viewer" hold by construction:
   * a guest gets their own reach because the creator's identity is not an input. */
  viewerActorId: string;
  /** Allow-list of `source:operation` pairs from the durable descriptor. */
  resources: string[];
  /** The incident whose room minted the token, when it was one: a source read only for an
   * incident it is involved in needs it (specs/20261003-030000-mysql-signals). */
  incidentId?: string;
}

export type WidgetTokenVerification =
  | { ok: true; claims: WidgetTokenClaims }
  | { ok: false; reason: 'malformed' | 'bad-signature' | 'expired' | 'wrong-audience' };

export interface MintInput {
  tenantId: string;
  integrationId: string;
  connectionId?: string;
  moduleId: string;
  viewerActorId: string;
  resources: string[];
  incidentId?: string;
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

@Injectable()
export class WidgetTokenService {
  constructor(
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {
    if (!secret) {
      // No default, no fallback. A signing key that is guessable is not a signing
      // key, and a token nobody can forge is the entire security property here.
      throw new Error('WidgetTokenService requires a non-empty signing secret (WIDGET_TOKEN_SECRET)');
    }
  }

  private sign(payloadB64: string): string {
    return createHmac('sha256', this.secret).update(`${PREFIX}.${payloadB64}`).digest('base64url');
  }

  /** Mint a token for ONE viewer opening ONE widget. */
  mint(input: MintInput): string {
    const claims: WidgetTokenClaims = {
      aud: WIDGET_TOKEN_AUDIENCE,
      iss: WIDGET_TOKEN_ISSUER,
      exp: Math.floor(this.now() / 1000) + WIDGET_TOKEN_TTL_SECONDS,
      jti: b64url(createHmac('sha256', this.secret).update(`${this.now()}:${input.moduleId}:${Math.random()}`).digest().subarray(0, 12)),
      tenantId: input.tenantId,
      integrationId: input.integrationId,
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      moduleId: input.moduleId,
      viewerActorId: input.viewerActorId,
      resources: [...input.resources],
      ...(input.incidentId ? { incidentId: input.incidentId } : {}),
    };
    const payload = b64url(JSON.stringify(claims));
    return `${PREFIX}.${payload}.${this.sign(payload)}`;
  }

  /**
   * Verify signature, audience and expiry.
   *
   * The signature is checked BEFORE the payload is trusted for anything, and the
   * comparison is constant-time. The four failure reasons are returned distinctly
   * for logging, but the ENDPOINT collapses them to one response body — a caller
   * must not be able to tell "expired" from "forged", which would make the
   * endpoint an oracle.
   */
  verify(token: string): WidgetTokenVerification {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: 'malformed' };
    const [, payloadB64, sig] = parts;

    const expected = Buffer.from(this.sign(payloadB64));
    const provided = Buffer.from(sig);
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      return { ok: false, reason: 'bad-signature' };
    }

    let claims: WidgetTokenClaims;
    try {
      claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as WidgetTokenClaims;
    } catch {
      return { ok: false, reason: 'malformed' };
    }
    if (claims.aud !== WIDGET_TOKEN_AUDIENCE || claims.iss !== WIDGET_TOKEN_ISSUER) {
      return { ok: false, reason: 'wrong-audience' };
    }
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= this.now()) {
      return { ok: false, reason: 'expired' };
    }
    if (!claims.tenantId || !claims.integrationId || !Array.isArray(claims.resources)) {
      return { ok: false, reason: 'malformed' };
    }
    return { ok: true, claims };
  }
}

/** Is this `source:operation` inside the token's declared scope? Exact match only
 * — no prefix or wildcard rule, because a scope that can be widened by clever
 * naming is not a scope. */
export function withinScope(claims: WidgetTokenClaims, source: string, operation: string): boolean {
  return claims.resources.includes(`${source}:${operation}`);
}
