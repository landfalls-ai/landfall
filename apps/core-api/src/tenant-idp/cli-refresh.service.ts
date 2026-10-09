// cli-refresh.service.ts — feature 104, T008/T010/T016/T017/T021.
// contracts/cli-refresh.md.
//
// Mint/resolve/rotate/revoke for the CLI browser-handoff session's refresh
// capability. `resolveRefreshToken`'s three-outcome shape is a deliberate,
// close port of `McpTokenService.resolveRefreshToken` (feature 042) — the
// SAME reuse-detection discipline, reused rather than re-derived, for the
// same threat model (a public client holding a long-lived credential it
// cannot keep perfectly secret).
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import type { AuthMethod } from '@landfall/auth';
import { decodeJwt } from 'jose';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { generateRefreshToken, hashRefreshToken } from './cli-refresh-token';

/** The row shape this service reads and writes. */
interface ChainRow {
  id: string;
  userId: string;
  tenantId: string | null;
  amr: string;
  sgen: number | null;
  refreshTokenHash: string;
  previousRefreshHash: string | null;
  /** When the chain last rotated (or null if it never has). */
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export interface MintedRefresh {
  refreshToken: string;
  expiresAt: Date;
}

export interface RefreshedSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

@Injectable()
export class CliRefreshService {
  private readonly logger = new Logger(CliRefreshService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly sessions: SessionIssuer,
    private readonly audit: AuditService,
  ) {}

  /**
   * Mint a new refresh chain alongside a just-minted CLI access token
   * (called from `TenantAuthService.mintCliSession`). `sgen` is the
   * organization's session generation AT MINT TIME, when `tenantId` is set —
   * the comparison point every later refresh checks itself against.
   */
  async mint(params: {
    userId: string;
    tenantId?: string;
    amr?: AuthMethod;
    sgen?: number;
  }): Promise<MintedRefresh> {
    const raw = generateRefreshToken();
    const expiresAt = new Date(Date.now() + this.config.cliRefreshTokenTtlSeconds * 1000);
    await this.prisma.cliRefreshChain.create({
      data: {
        userId: params.userId,
        tenantId: params.tenantId ?? null,
        amr: params.amr ?? 'pwd',
        sgen: params.tenantId ? (params.sgen ?? 0) : null,
        refreshTokenHash: hashRefreshToken(raw),
        expiresAt,
      },
    });
    return { refreshToken: raw, expiresAt };
  }

  /**
   * Resolve a presented refresh token, applying REUSE DETECTION — the exact
   * three-outcome shape `McpTokenService.resolveRefreshToken` already uses:
   *   • `{ chain }`        — the current token; caller should rotate and continue.
   *   • `{ reused: true, chain }` — a token already rotated away from. The
   *     WHOLE CHAIN IS REVOKED here, as a side effect of resolving it — by
   *     the time the caller sees this outcome, the damage containment has
   *     already happened.
   *   • `{ chain, retried: true }` — the token the chain rotated away from
   *     within the last CLI_REFRESH_REUSE_GRACE_SECONDS: a client retrying
   *     after it lost the response that carried its new token. Rotates from
   *     the chain's CURRENT state like any refresh, so the replaced token is
   *     then unknown, and a later replay of the token this one would have
   *     been is still reuse. Not revoked.
   *   • `null`             — unknown, expired, or already-revoked.
   */
  async resolveRefreshToken(
    rawToken: string,
  ): Promise<{ chain: ChainRow; retried?: true } | { reused: true; chain: ChainRow } | null> {
    const digest = hashRefreshToken(rawToken);

    const current = await this.prisma.cliRefreshChain.findFirst({
      where: { refreshTokenHash: digest, revokedAt: null },
    });
    if (current) {
      if (current.expiresAt.getTime() <= Date.now()) return null;
      return { chain: current };
    }

    const replayed = await this.prisma.cliRefreshChain.findFirst({
      where: { previousRefreshHash: digest, revokedAt: null },
    });
    if (replayed) {
      const graceMs = this.config.cliRefreshReuseGraceSeconds * 1000;
      const rotatedAt = replayed.lastUsedAt?.getTime();
      if (
        graceMs > 0 &&
        rotatedAt !== undefined &&
        Date.now() - rotatedAt <= graceMs &&
        replayed.expiresAt.getTime() > Date.now()
      ) {
        this.logger.log(
          `CLI refresh token replayed ${Date.now() - rotatedAt}ms after rotation on chain ${replayed.id}; treating it as a retry`,
        );
        return { chain: replayed, retried: true };
      }
      this.logger.warn(
        `CLI refresh-token reuse detected on chain ${replayed.id}; revoking the whole chain`,
      );
      const revoked = await this.revoke(replayed.id, 'reuse_detected');
      return { reused: true, chain: revoked ?? replayed };
    }

    return null;
  }

  /**
   * Exchange a valid, current refresh token for a new access token AND a
   * rotated refresh token. `null` on any refusal — FR-011's uniform shape is
   * enforced by the caller (the controller), which turns every `null` here
   * into the same `authentication_failed` response regardless of cause.
   */
  async refresh(rawToken: string): Promise<RefreshedSession | null> {
    const resolved = await this.resolveRefreshToken(rawToken);
    if (!resolved || 'reused' in resolved) return null;
    const chain = resolved.chain;
    const retried = resolved.retried === true;

    // No session exists at refresh time (that's the whole point) — the
    // email SessionIssuer needs to sign a new token has to be resolved from
    // the chain's own userId, not supplied by a caller who doesn't have it.
    const user = await this.prisma.user.findUnique({
      where: { id: chain.userId },
      select: { email: true },
    });
    if (!user) return null;

    // FR-006 (research.md R5): a pinned chain re-checks its organization's
    // CURRENT sessionGeneration against what the chain itself last saw. A
    // fresh read compared against a stored comparison point — never a stored
    // value trusted alone, and never a value re-derived without a fresh
    // read; both would defeat "revoke all sessions" the moment silent
    // refresh exists.
    let nextSgen = chain.sgen ?? undefined;
    if (chain.tenantId) {
      const org = await orgByTenantId(this.prisma, chain.tenantId, { sessionGeneration: true });
      if (!org || org.sessionGeneration > (chain.sgen ?? -1)) {
        await this.revoke(chain.id, 'org_session_revoked');
        return null;
      }
      nextSgen = org.sessionGeneration;
    }

    const accessToken = await this.sessions.signSession(chain.userId, user.email, {
      ...(chain.amr ? { amr: chain.amr as AuthMethod } : {}),
      ...(chain.tenantId ? { tid: chain.tenantId } : {}),
      ...(nextSgen !== undefined ? { sgen: nextSgen } : {}),
    });
    // The ACCESS token's own expiry (contracts/cli-refresh.md: "<JWT, 1h>"),
    // read from the token `signSession` just minted rather than re-derived
    // from a duration constant a second time — the same "stamped once,
    // never re-derived independently" discipline this file already applies
    // to `sgen` above. `SessionIssuer` always sets `exp`; the fallback below
    // only guards a change there this file cannot see, never normal operation.
    const { exp: accessTokenExp } = decodeJwt(accessToken);
    const accessTokenExpiresAt = accessTokenExp ? new Date(accessTokenExp * 1000) : new Date(Date.now() + 3_600_000);

    const raw = generateRefreshToken();
    // The REFRESH chain's own new expiry (30 days) — NOT what's returned to
    // the caller as `expiresAt` (bug fixed 2026-08-11: this value was
    // previously returned as-is for both, so every refreshed CLI session
    // believed its 1-hour access token was good for 30 days and stopped
    // refreshing — silently breaking every subsequent authenticated call
    // once the JWT itself actually expired, an hour later).
    const refreshChainExpiresAt = new Date(Date.now() + this.config.cliRefreshTokenTtlSeconds * 1000);
    // Conditional on the hash this refresh resolved against, so two refreshes
    // racing on one token cannot both rotate: the loser matches no row and is
    // refused (P2025) instead of walking away with a pair the winner has
    // already replaced.
    try {
      await this.prisma.cliRefreshChain.update({
        where: { id: chain.id, refreshTokenHash: chain.refreshTokenHash, revokedAt: null },
        data: {
          refreshTokenHash: hashRefreshToken(raw),
          // Keep the digest being replaced, so a replay of it is DETECTABLE.
          previousRefreshHash: chain.refreshTokenHash,
          sgen: nextSgen,
          lastUsedAt: new Date(),
          expiresAt: refreshChainExpiresAt,
        },
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2025') return null;
      throw e;
    }

    await this.audit
      .record({
        tenantId: chain.tenantId,
        actorType: 'human',
        actorId: chain.userId,
        action: 'auth.cli_refresh',
        targetType: 'cli_refresh_chain',
        targetId: chain.id,
        outcome: 'allowed',
        metadata: retried ? { retried: true } : {},
      })
      .catch(() => undefined);

    return { accessToken, refreshToken: raw, expiresAt: accessTokenExpiresAt.toISOString() };
  }

  /**
   * Revoke one chain. Conditional `UPDATE ... WHERE revoked_at IS NULL` so a
   * concurrent double-revoke is a no-op, not a race (data-model.md). Returns
   * the row as it stood before revocation for the caller's convenience, or
   * `null` if it was already revoked.
   */
  async revoke(chainId: string, reason: string): Promise<ChainRow | null> {
    const before = await this.prisma.cliRefreshChain.findUnique({ where: { id: chainId } });
    if (!before || before.revokedAt) return null;

    await this.prisma.cliRefreshChain.updateMany({
      where: { id: chainId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await this.audit
      .record({
        tenantId: before.tenantId,
        actorType: reason === 'logout' ? 'human' : 'system',
        actorId: before.userId,
        action: CliRefreshService.REVOKE_ACTION[reason] ?? 'auth.cli_refresh_revoked',
        targetType: 'cli_refresh_chain',
        targetId: chainId,
        outcome: 'allowed',
        metadata: { reason },
      })
      .catch(() => undefined);

    return before;
  }

  /** Maps a revocation reason to its own audit action name (FR-009). */
  private static readonly REVOKE_ACTION: Record<string, string> = {
    reuse_detected: 'auth.cli_refresh_reused',
    org_session_revoked: 'auth.cli_refresh_org_revoked',
    logout: 'auth.cli_logout',
  };

  /**
   * Revoke by a presented refresh token (RFC 7009, FR-008). Silent on an
   * unknown token. Matches either the CURRENT or PREVIOUS hash, so a logout
   * immediately after a just-completed refresh still reaches the right row.
   * Routed through `revoke()` (not a bare `updateMany`) so this gets the
   * same audited, conditional-update treatment as every other revocation
   * path.
   */
  async revokeByRefreshToken(rawToken: string): Promise<void> {
    const digest = hashRefreshToken(rawToken);
    const chain = await this.prisma.cliRefreshChain.findFirst({
      where: { OR: [{ refreshTokenHash: digest }, { previousRefreshHash: digest }] },
    });
    if (!chain) return;
    await this.revoke(chain.id, 'logout');
  }
}
