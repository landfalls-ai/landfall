// domain-claim.service.ts — feature 043, tasks T035, T037.
// Contract: contracts/tenant-idp-admin.md § Domain claims.
//
// A verified domain claim is the trust anchor for two things: email-domain
// sign-in routing, and automatic account linking. Both are unsafe without it,
// which is why the proof is a DNS TXT record the organization must publish and
// not a checkbox.

import { AppConfigService } from '@landfall/config';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { PrismaService, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  normalizeDomain,
  txtRecordsProve,
  verificationRecordName,
  verificationRecordValue,
} from '@landfall/tenant-idp';
import type { DomainClaimView } from '@landfall/contracts';

@ScheduledJobProvider()
@Injectable()
export class DomainClaimService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'tenant-idp-domain-reverify';
  readonly cron = CronExpression.EVERY_DAY_AT_4AM;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.reverifyAll();
  }

  private readonly logger = new Logger(DomainClaimService.name);

  constructor(
    // Kept as a constructor parameter so the injection order (and every spec's
    // positional fake) is unchanged; its only reader was the BACKGROUND_ROLES guard,
    // which now lives in ScheduledJobRegistry (pluggable-core US2). Read again for the
    // local-development DNS servers (`domainClaimDnsServers`).
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Claim a domain. `409` when it is already VERIFIED elsewhere — **without
   * naming the holder** (FR-012), because "which organization owns acme.com"
   * is exactly the kind of fact a competitor should not be able to enumerate.
   *
   * A domain merely `pending` elsewhere does NOT block: whoever verifies first
   * wins, and the loser's claim is invalidated. Blocking on a pending claim
   * would let anyone reserve a domain they do not own simply by asking.
   */
  async claim(tenantId: string, actorUserId: string, rawDomain: string): Promise<DomainClaimView> {
    const normalized = normalizeDomain(rawDomain);
    if (!normalized.ok) throw new BadRequestException(normalized.detail);
    const domain = normalized.domain;

    const existing = await this.prisma.tenantDomainClaim.findUnique({ where: { domain } });
    if (existing && existing.tenantId !== tenantId) {
      if (existing.status === 'verified') {
        throw new ConflictException('That domain is already verified by another organization.');
      }
      // A pending claim held by someone else is replaced. Nothing was proven.
      await this.prisma.tenantDomainClaim.delete({ where: { domain } });
    }

    const token = randomBytes(32).toString('base64url');
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantDomainClaim.upsert({
        where: { domain },
        create: {
          tenantId,
          domain,
          verificationToken: token,
          status: 'pending',
          createdByUserId: actorUserId,
        },
        // A re-claim regenerates the token, so a value published (and then
        // withdrawn) long ago cannot be reused to re-verify.
        update: { verificationToken: token, status: 'pending', verifiedAt: null },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_domain.claimed',
      targetType: 'tenant_domain_claim',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { domain },
    });
    return this.toView(row);
  }

  /** Perform the DNS TXT lookup now. */
  async verify(tenantId: string, actorUserId: string, rawDomain: string): Promise<DomainClaimView> {
    const normalized = normalizeDomain(rawDomain);
    if (!normalized.ok) throw new BadRequestException(normalized.detail);

    const row = await this.prisma.tenantDomainClaim.findUnique({
      where: { domain: normalized.domain },
    });
    if (!row || row.tenantId !== tenantId) throw new NotFoundException({ error: 'not_found' });

    const proved = await this.lookupProves(row.domain, row.verificationToken);
    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantDomainClaim.update({
        where: { domain: row.domain },
        data: {
          status: proved ? 'verified' : row.status,
          verifiedAt: proved ? new Date() : row.verifiedAt,
          lastCheckedAt: new Date(),
        },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_domain.verified',
      targetType: 'tenant_domain_claim',
      targetId: row.id,
      outcome: proved ? 'allowed' : 'denied',
      metadata: { domain: row.domain },
    });

    if (!proved) {
      throw new BadRequestException(
        `No matching TXT record found at ${verificationRecordName(row.domain)}. Publish "${verificationRecordValue(row.verificationToken)}" and try again. DNS changes can take a few minutes to propagate.`,
      );
    }
    return this.toView(updated);
  }

  async list(tenantId: string): Promise<DomainClaimView[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantDomainClaim.findMany({ where: { tenantId }, orderBy: { domain: 'asc' } }),
    );
    return rows.map((row) => this.toView(row));
  }

  /**
   * Revoke a claim. Stops routing and auto-linking for the domain; it does NOT
   * unlink identities already established, and it does not affect anyone's
   * ability to authenticate (FR-014).
   */
  async revoke(tenantId: string, actorUserId: string, rawDomain: string): Promise<void> {
    const normalized = normalizeDomain(rawDomain);
    if (!normalized.ok) throw new BadRequestException(normalized.detail);
    const row = await this.prisma.tenantDomainClaim.findUnique({
      where: { domain: normalized.domain },
    });
    if (!row || row.tenantId !== tenantId) throw new NotFoundException({ error: 'not_found' });

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantDomainClaim.delete({ where: { domain: row.domain } }),
    );
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_domain.revoked',
      targetType: 'tenant_domain_claim',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { domain: row.domain },
    });
  }

  /** The organization owning a VERIFIED claim on this domain, if any. */
  async resolveVerifiedTenant(domain: string): Promise<string | null> {
    const row = await this.prisma.tenantDomainClaim.findUnique({
      where: { domain },
      select: { tenantId: true, status: true },
    });
    return row?.status === 'verified' ? row.tenantId : null;
  }

  /**
   * Daily re-verification (FR-011, FR-014), jittered so every deployment does
   * not hit DNS at the same second.
   *
   * A `verified` claim whose record has vanished becomes `lapsed`: routing and
   * auto-linking stop. **Authentication is untouched** — an organization that
   * lets its TXT record expire has made a DNS mistake, and a DNS mistake must
   * never be an outage.
   */
  async reverifyAll(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    await new Promise((resolve) => setTimeout(resolve, Math.floor(Math.random() * 300_000)));

    const claims = await this.prisma.tenantDomainClaim.findMany({
      where: { status: { in: ['verified', 'lapsed'] } },
      select: { id: true, tenantId: true, domain: true, verificationToken: true, status: true },
    });

    for (const claim of claims) {
      const proved = await this.lookupProves(claim.domain, claim.verificationToken);
      const next = proved ? 'verified' : 'lapsed';
      if (next === claim.status) {
        await this.prisma.tenantDomainClaim
          .update({ where: { domain: claim.domain }, data: { lastCheckedAt: new Date() } })
          .catch(() => undefined);
        continue;
      }
      await this.prisma.tenantDomainClaim
        .update({
          where: { domain: claim.domain },
          data: {
            status: next,
            lastCheckedAt: new Date(),
            verifiedAt: proved ? new Date() : null,
          },
        })
        .catch(() => undefined);
      await this.audit
        .record({
          tenantId: claim.tenantId,
          actorType: 'system',
          actorId: 'domain-reverification',
          action: proved ? 'tenant_domain.recovered' : 'tenant_domain.lapsed',
          targetType: 'tenant_domain_claim',
          targetId: claim.id,
          outcome: proved ? 'allowed' : 'denied',
          metadata: { domain: claim.domain },
        })
        .catch(() => undefined);
      this.logger.log(`domain claim ${claim.domain} → ${next}`);
    }
  }

  private async lookupProves(domain: string, token: string): Promise<boolean> {
    try {
      const records = await this.resolveTxt(verificationRecordName(domain));
      return txtRecordsProve(records, token);
    } catch {
      // NXDOMAIN, SERVFAIL, timeout — all "not proven". Never "proven".
      return false;
    }
  }

  /**
   * The TXT lookup: the system resolver, or the configured local-development servers
   * (`DOMAIN_CLAIM_DNS_SERVERS`, always empty in production).
   */
  private resolveTxt(name: string): Promise<string[][]> {
    const servers = this.config?.domainClaimDnsServers ?? [];
    if (servers.length === 0) return dns.resolveTxt(name);
    const resolver = new dns.Resolver({ timeout: 3_000, tries: 1 });
    resolver.setServers(servers);
    return resolver.resolveTxt(name);
  }

  private toView(row: {
    domain: string;
    status: string;
    verificationToken: string;
    verifiedAt: Date | null;
    lastCheckedAt: Date | null;
  }): DomainClaimView {
    return {
      domain: row.domain,
      status: row.status as DomainClaimView['status'],
      recordName: verificationRecordName(row.domain),
      recordType: 'TXT',
      recordValue: verificationRecordValue(row.verificationToken),
      verifiedAt: row.verifiedAt?.toISOString() ?? null,
      lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    };
  }
}
