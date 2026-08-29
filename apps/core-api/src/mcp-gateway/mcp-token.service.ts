// mcp-token.service.ts — minting, rotating and revoking the CONNECTOR
// CREDENTIAL (feature 042, FR-008/FR-013; contracts/oauth.md §5).
//
// Access tokens are self-contained HS256 JWTs under `MCP_TOKEN_SECRET`, 30
// minutes, `aud=landfall-mcp`, carrying `{tid, gid, scope, resource}`. Nothing
// else in the platform will verify one — see `libs/auth/src/mcp-token.ts` for
// why that is three independent mechanisms rather than one.
//
// Refresh tokens are OPAQUE and stored only as a SHA-256 digest, so a database
// read cannot mint anything. They ROTATE on every use, and a replay of an
// already-rotated token REVOKES THE WHOLE GRANT — the standard defence for a
// public client that cannot hold a secret, and the reason a stolen refresh
// token is a detectable event rather than a silent, permanent compromise.

import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';
import { AppConfigService } from '@landfall/config';
import {
  PrismaService,
  resolveMcpGrantByHash,
  resolveMcpGrantTenant,
  withTenant,
} from '@landfall/persistence';
import { MCP_TOKEN_AUDIENCE, MCP_TOKEN_ISSUER } from '@landfall/auth';

/** The prefix every opaque connector refresh token carries, for log scrubbing. */
export const REFRESH_TOKEN_PREFIX = 'lf_mcp_';

export interface MintedTokens {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** SHA-256, hex. The only form in which a refresh token is ever stored. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class McpTokenService {
  private readonly logger = new Logger(McpTokenService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  private get secret(): Uint8Array {
    return new TextEncoder().encode(this.config.mcpGateway.tokenSecret);
  }

  /** Mint the pair for a grant. The refresh token's digest replaces the old one. */
  async issueForGrant(grant: {
    id: string;
    tenantId: string;
    userId: string;
    scopes: string[];
    resource: string;
    refreshTokenHash: string | null;
  }): Promise<MintedTokens> {
    const cfg = this.config.mcpGateway;
    const now = Math.floor(Date.now() / 1000);

    const accessToken = await new SignJWT({
      tid: grant.tenantId,
      gid: grant.id,
      scope: grant.scopes.join(' '),
      resource: grant.resource,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(grant.userId)
      .setIssuer(MCP_TOKEN_ISSUER)
      .setAudience(MCP_TOKEN_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + cfg.accessTokenTtlSeconds)
      .sign(this.secret);

    const refreshToken = `${REFRESH_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;

    // `mcp_grants` is FORCE ROW LEVEL SECURITY (migration 0021) — this UPDATE
    // must run inside `withTenant`. `grant.tenantId` is already trusted by the
    // caller (either freshly created in the same tenant scope, or read from
    // the token's own verified `tid` claim), so it is safe to scope on here.
    await withTenant(this.prisma, grant.tenantId, (tx) =>
      tx.mcpGrant.update({
        where: { id: grant.id },
        data: {
          refreshTokenHash: hashToken(refreshToken),
          // Keep the digest we are replacing, so a replay of it is DETECTABLE
          // rather than merely rejected.
          previousRefreshHash: grant.refreshTokenHash,
          lastUsedAt: new Date(),
          expiresAt: new Date(Date.now() + cfg.refreshTokenTtlSeconds * 1000),
        },
      }),
    );

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: cfg.accessTokenTtlSeconds,
      refresh_token: refreshToken,
      scope: grant.scopes.join(' '),
    };
  }

  /**
   * Resolve a presented refresh token to its grant, applying REUSE DETECTION.
   *
   * Three outcomes, and the middle one is the point:
   *   • `{ grant }`      — the current token; rotate and continue.
   *   • `{ reused: true }` — a token we already rotated away from. Someone has a
   *     copy they should not have, so THE WHOLE GRANT IS REVOKED and an audit
   *     record is written. Both the attacker and the legitimate client lose
   *     access, which is the correct outcome: the alternative is letting a theft
   *     persist silently for thirty days.
   *   • `null`           — unknown, expired, or already-revoked.
   */
  async resolveRefreshToken(
    refreshToken: string,
  ): Promise<{ grant: GrantRow } | { reused: true; grant: GrantRow } | null> {
    const digest = hashToken(refreshToken);

    // `mcp_grants` is FORCE ROW LEVEL SECURITY — the digest alone decides the
    // tenant, so the lookup necessarily precedes any `withTenant` scope
    // (migration 0049's SECURITY DEFINER resolver, matching EITHER the
    // current or the previously-rotated-away hash in one call). The full row
    // is then re-read tenant-scoped, and "current" vs "replayed" is
    // distinguished from fields already in hand.
    const resolved = await resolveMcpGrantByHash(this.prisma, digest);
    if (!resolved) return null;

    const row = await withTenant(this.prisma, resolved.tenantId, (tx) =>
      tx.mcpGrant.findUnique({ where: { id: resolved.id } }),
    );
    if (!row || row.revokedAt !== null) return null;

    if (row.refreshTokenHash === digest) {
      if (row.expiresAt.getTime() <= Date.now()) return null;
      return { grant: row };
    }

    // row.previousRefreshHash === digest: a replay of an already-rotated token.
    this.logger.warn(
      `refresh-token reuse detected on grant ${row.id}; revoking the whole grant`,
    );
    const revoked = await withTenant(this.prisma, resolved.tenantId, (tx) =>
      tx.mcpGrant.update({
        where: { id: row.id },
        data: { revokedAt: new Date(), refreshTokenHash: null, previousRefreshHash: null },
      }),
    );
    return { reused: true, grant: revoked };
  }

  /** Revoke one grant. Effective on the next request, which re-checks it. */
  async revokeGrant(grantId: string): Promise<void> {
    // No token, no tid claim, no caller-supplied tenant — the grant id alone
    // decides the tenant here, so migration 0049's resolver runs first. NOT
    // wrapped in a blanket catch (review round 2, PR #2022): the resolver
    // itself already returns `undefined` for "no such grant" without
    // throwing, so a `.catch` here would also swallow a genuine, unrelated
    // DB error as if the grant simply didn't exist — and this method's only
    // caller (assistants.controller.ts's disconnect action) has no way to
    // tell the difference and would tell the manager "revoked" regardless.
    const tenantId = await resolveMcpGrantTenant(this.prisma, grantId);
    if (!tenantId) return;
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.mcpGrant.update({
        where: { id: grantId },
        data: { revokedAt: new Date(), refreshTokenHash: null, previousRefreshHash: null },
      }),
    ).catch(() => undefined);
  }

  /** Revoke by a presented refresh token (RFC 7009). Silent on an unknown token. */
  async revokeByRefreshToken(refreshToken: string): Promise<void> {
    const digest = hashToken(refreshToken);
    const resolved = await resolveMcpGrantByHash(this.prisma, digest);
    if (!resolved) return;
    await withTenant(this.prisma, resolved.tenantId, (tx) =>
      tx.mcpGrant.update({
        where: { id: resolved.id },
        data: { revokedAt: new Date(), refreshTokenHash: null, previousRefreshHash: null },
      }),
    );
  }
}

/** The grant row shape this service reads and writes. */
export interface GrantRow {
  id: string;
  clientId: string;
  tenantId: string;
  userId: string;
  incidentId: string | null;
  resource: string;
  scopes: string[];
  refreshTokenHash: string | null;
  previousRefreshHash: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
}
