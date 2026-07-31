// identity-resolver.service.ts — feature 043, the ISOLATION ENFORCEMENT POINT.
// Tasks T011, T013, T049, T065-T068. Contract: contracts/identity-resolution.md §2.
//
// ── The one rule this file exists to enforce ──────────────────────────────
// A subject value is only meaningful WITHIN the issuer that minted it. So every
// lookup here is keyed on the TRIPLE (organization, provider, subject), and the
// organization comes from SERVER-SIDE sign-in state — never from a token claim.
//
// Two lookups deliberately do not exist anywhere in this codebase, and a test
// (`identity-lookup-shape.spec.ts`) asserts their absence over the source:
//
//   1. a lookup of `user_identities` by `subject` ALONE. Two customer-controlled
//      providers may legitimately emit the same subject; a bare-subject lookup
//      would let either one resolve to the other's person.
//
//   2. a comparison of an external subject against `users.id`. This one was
//      LIVE in `me.service.ts` before this feature: `findUser` tried
//      `user.findUnique({ where: { id: sub } })` first and fell back to
//      `keycloakSub`. It was harmless only because every subject in existence
//      was either a Landfall uuid or a Keycloak subject. The moment a customer
//      can mint their own subjects — which is precisely what this feature
//      enables — setting `sub` to a victim's `User.id` would impersonate them.
//      That branch is removed, and this service replaces it.

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import type { IdentityProviderKind, Prisma } from '@landfall/persistence';
import { domainOfEmail } from '@landfall/tenant-idp';

/** Issuer recorded for a native (email+password) identity. */
export const NATIVE_ISSUER = 'landfall-core';

export interface ResolveIdentityInput {
  /** From the SERVER-SIDE sign-in state record. NEVER from a token claim.
   *  This parameter IS the isolation invariant. */
  organizationId: string;
  /** The provider's issuer, as CONFIGURED and validated — not as claimed. */
  issuer: string;
  /** The subject EXACTLY as the IdP stated it. Opaque. Never parsed. */
  subject: string;
  email?: string;
  emailVerified: boolean;
  displayName?: string;
}

export type RefusalReason =
  | 'no_membership'
  | 'subject_conflict'
  | 'email_unverified'
  | 'domain_unclaimed'
  | 'jit_domain_mismatch'
  | 'jit_no_default_role';

export type ResolveIdentityResult =
  | { outcome: 'matched'; userId: string }
  | { outcome: 'linked'; userId: string }
  | { outcome: 'provisioned'; userId: string }
  | { outcome: 'refused'; reason: RefusalReason };

@Injectable()
export class IdentityResolverService {
  private readonly logger = new Logger(IdentityResolverService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * THE ONLY LOOKUP THAT EXISTS (contract §2 step 1).
   *
   * Keyed on the full triple. `tenantId` may be null for the identity kinds
   * that are not organization-scoped (native, keycloak); for those, the
   * `(provider, issuer, subject)` unique index is the key and `issuer` alone
   * distinguishes them.
   */
  async findByIdentity(
    provider: IdentityProviderKind,
    issuer: string,
    subject: string,
  ): Promise<{ id: string; userId: string; tenantId: string | null } | null> {
    if (!subject) return null;
    const row = await this.prisma.userIdentity.findUnique({
      where: { provider_issuer_subject: { provider, issuer, subject } },
      select: { id: true, userId: true, tenantId: true },
    });
    return row;
  }

  /**
   * Resolve a Landfall session `sub` to the caller's `User`.
   *
   * A native session's `sub` IS the Landfall user id — it was minted by
   * Landfall and is not an external subject, so looking it up by primary key is
   * correct. Anything else is an external subject and is resolved ONLY through
   * `UserIdentity`.
   *
   * The distinction is made by the caller passing `issuer`, which
   * `SessionAuthGuard` now propagates (it used to discard it — that dropped
   * field is why downstream resolution was issuer-blind).
   */
  async resolveSessionSubject(
    sub: string,
    issuer: 'native' | 'keycloak' | 'tenant-oidc' | undefined,
  ): Promise<{ id: string; email: string; displayName: string | null } | null> {
    // LANDFALL-MINTED-SUBJECT: for a native or tenant-OIDC session, `sub` came
    // from a token Landfall signed and IS our own `User.id`. See the marker's
    // contract in `identity-lookup-shape.spec.ts`.
    if (issuer === undefined || issuer === 'native' || issuer === 'tenant-oidc') {
      return this.prisma.user
        .findUnique({
          where: { id: sub },
          select: { id: true, email: true, displayName: true },
        })
        .catch(() => null);
    }

    // A third-party Keycloak access token: `sub` is an EXTERNAL subject and is
    // resolved through UserIdentity, never against `users.id`.
    const identity = await this.prisma.userIdentity.findFirst({
      where: { provider: 'keycloak', subject: sub },
      select: { user: { select: { id: true, email: true, displayName: true } } },
    });
    return identity?.user ?? null;
  }

  /**
   * The 5-step algorithm of contracts/identity-resolution.md §2.
   *
   * Every step is fail-closed, and the ORDER matters: the conflict check comes
   * before linking, so a subject already bound to someone else can never be
   * silently relinked by an email match.
   */
  async resolve(input: ResolveIdentityInput): Promise<ResolveIdentityResult> {
    const { organizationId, issuer, subject } = input;

    // ── 1. LOOKUP ──────────────────────────────────────────────────────────
    const existing = await this.prisma.userIdentity.findUnique({
      where: {
        tenantId_provider_subject: {
          tenantId: organizationId,
          provider: 'tenant_oidc',
          subject,
        },
      },
      select: { userId: true, issuer: true },
    });

    if (existing) {
      // ── 2. CONFLICT — same tenant + subject, DIFFERENT issuer ────────────
      // The org reconfigured its provider to a different issuer while an old
      // binding survives. Refusing is the safe answer: silently accepting
      // would let a NEW provider inherit the OLD provider's user bindings, and
      // whoever controls the new provider chooses its subjects.
      //
      // The one exception is a legacy placeholder issuer written by the
      // migration backfill, which is explicitly meant to be rewritten on first
      // real authentication.
      if (existing.issuer !== issuer && !existing.issuer.endsWith(':legacy')) {
        this.logger.warn(
          `identity conflict: tenant ${organizationId} subject bound to issuer "${existing.issuer}", presented by "${issuer}"`,
        );
        return { outcome: 'refused', reason: 'subject_conflict' };
      }
      await this.touch(organizationId, subject, issuer, input);
      const member = await this.hasActiveMembership(organizationId, existing.userId);
      if (!member) {
        return this.jitOrRefuse(input, existing.userId);
      }
      return { outcome: 'matched', userId: existing.userId };
    }

    // A subject bound to this issuer under a DIFFERENT tenant is NOT a match —
    // it is not even considered, because step 1 keys on the tenant. It is only
    // checked here to refuse it explicitly and audit it, rather than falling
    // through to email linking and quietly attaching the wrong person.
    const foreign = await this.prisma.userIdentity.findUnique({
      where: { provider_issuer_subject: { provider: 'tenant_oidc', issuer, subject } },
      select: { tenantId: true, userId: true },
    });
    if (foreign && foreign.tenantId !== organizationId) {
      this.logger.warn(
        `identity conflict: subject from issuer "${issuer}" is already bound in another organization`,
      );
      return { outcome: 'refused', reason: 'subject_conflict' };
    }

    // ── 3. LINK to an existing account ─────────────────────────────────────
    // BOTH conditions are required (research Decision 8). Requiring only
    // `email_verified` would be an ACCOUNT-TAKEOVER PRIMITIVE: any IdP can
    // assert `email_verified: true` about any address, including one belonging
    // to a person at a different company. The domain claim is what turns
    // "the IdP says so" into "and the organization proved it owns that domain".
    const linkable = await this.evaluateLinking(input);
    if (linkable.kind === 'refused') {
      return { outcome: 'refused', reason: linkable.reason };
    }

    if (linkable.kind === 'link') {
      const user = await this.prisma.user.findUnique({
        where: { email: input.email! },
        select: { id: true },
      });
      if (user) {
        const conflicting = await this.prisma.userIdentity.findUnique({
          where: {
            tenantId_provider_subject: {
              tenantId: organizationId,
              provider: 'tenant_oidc',
              subject,
            },
          },
          select: { userId: true },
        });
        if (conflicting && conflicting.userId !== user.id) {
          return { outcome: 'refused', reason: 'subject_conflict' };
        }
        await this.createIdentity(organizationId, user.id, issuer, input);
        const member = await this.hasActiveMembership(organizationId, user.id);
        if (!member) return this.jitOrRefuse(input, user.id);
        return { outcome: 'linked', userId: user.id };
      }
    }

    // ── 4 + 5. MEMBERSHIP / JIT ────────────────────────────────────────────
    return this.jitOrRefuse(input, undefined);
  }

  /**
   * Decide whether this assertion may be auto-linked to an existing account.
   * Split out so the takeover case (T066) can be unit-tested directly.
   */
  private async evaluateLinking(
    input: ResolveIdentityInput,
  ): Promise<{ kind: 'link' } | { kind: 'skip' } | { kind: 'refused'; reason: RefusalReason }> {
    if (!input.email) return { kind: 'skip' };

    const domain = domainOfEmail(input.email);
    const claimed = domain ? await this.hasVerifiedDomainClaim(input.organizationId, domain) : false;
    const existingByEmail = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });

    // Nothing to link TO — the linking policy is irrelevant, and refusing here
    // would block JIT provisioning of a legitimately new person.
    if (!existingByEmail) return { kind: 'skip' };

    if (!input.emailVerified) return { kind: 'refused', reason: 'email_unverified' };
    if (!claimed) return { kind: 'refused', reason: 'domain_unclaimed' };
    return { kind: 'link' };
  }

  /** JIT-provision, or refuse with `no_membership`. Default-deny (FR-021/022). */
  private async jitOrRefuse(
    input: ResolveIdentityInput,
    knownUserId: string | undefined,
  ): Promise<ResolveIdentityResult> {
    const org = await this.prisma.organization.findUnique({
      where: { id: input.organizationId },
      select: { jitProvisioningEnabled: true, defaultRoleId: true },
    });

    if (!org?.jitProvisioningEnabled) {
      return { outcome: 'refused', reason: 'no_membership' };
    }
    if (!org.defaultRoleId) {
      // The flag is on but no role is configured, so JIT is inert. This is a
      // DISTINCT refusal from `no_membership` because it is an administrator's
      // configuration mistake, not the visitor's — and the audit record needs
      // to say which.
      return { outcome: 'refused', reason: 'jit_no_default_role' };
    }
    if (!input.email || !input.emailVerified) {
      return { outcome: 'refused', reason: 'email_unverified' };
    }
    const domain = domainOfEmail(input.email);
    if (!domain || !(await this.hasVerifiedDomainClaim(input.organizationId, domain))) {
      return { outcome: 'refused', reason: 'jit_domain_mismatch' };
    }

    const userId = await this.provision(input, org.defaultRoleId, knownUserId);
    return { outcome: 'provisioned', userId };
  }

  /**
   * Create the user (if new), the identity, and the membership in ONE
   * transaction — so a failure part-way cannot leave a person with an identity
   * and no membership, which would present as a permanent, silent refusal.
   */
  private async provision(
    input: ResolveIdentityInput,
    defaultRoleId: string,
    knownUserId: string | undefined,
  ): Promise<string> {
    const { organizationId, issuer, subject, email, displayName } = input;
    return withTenant(this.prisma, organizationId, async (tx) => {
      let userId = knownUserId;
      if (!userId) {
        const existing = await tx.user.findUnique({
          where: { email: email! },
          select: { id: true },
        });
        if (existing) {
          userId = existing.id;
        } else {
          const created = await tx.user.create({
            data: {
              email: email!,
              emailVerified: true,
              displayName: displayName ?? null,
              // Dual-write during slices 1-2: `keycloak_sub` remains NOT NULL
              // until migration 0021 drops it.
              keycloakSub: `tenant-oidc:${organizationId}:${subject}`,
            },
            select: { id: true },
          });
          userId = created.id;
        }
      }

      await tx.userIdentity.upsert({
        where: {
          tenantId_provider_subject: { tenantId: organizationId, provider: 'tenant_oidc', subject },
        },
        update: { issuer, email: email ?? null, emailVerified: true, lastUsedAt: new Date() },
        create: {
          userId,
          provider: 'tenant_oidc',
          issuer,
          subject,
          tenantId: organizationId,
          email: email ?? null,
          emailVerified: true,
          lastUsedAt: new Date(),
        },
      });

      await tx.membership.upsert({
        where: { tenantId_userId: { tenantId: organizationId, userId } },
        update: { status: 'active' },
        create: {
          tenantId: organizationId,
          userId,
          roleId: defaultRoleId,
          status: 'active',
          source: 'sso',
        },
      });

      return userId;
    });
  }

  /** Record a new tenant-scoped identity for an existing person. */
  private async createIdentity(
    organizationId: string,
    userId: string,
    issuer: string,
    input: ResolveIdentityInput,
  ): Promise<void> {
    await this.prisma.userIdentity.create({
      data: {
        userId,
        provider: 'tenant_oidc',
        issuer,
        subject: input.subject,
        tenantId: organizationId,
        email: input.email ?? null,
        emailVerified: input.emailVerified,
        lastUsedAt: new Date(),
      },
    });
  }

  /**
   * Refresh `lastUsedAt`, and rewrite a legacy placeholder issuer to the real
   * one. The migration backfill deliberately did not guess the true issuer for
   * rows it could not recover it from; this is where it becomes accurate.
   */
  private async touch(
    organizationId: string,
    subject: string,
    issuer: string,
    input: ResolveIdentityInput,
  ): Promise<void> {
    await this.prisma.userIdentity
      .update({
        where: {
          tenantId_provider_subject: { tenantId: organizationId, provider: 'tenant_oidc', subject },
        },
        data: {
          issuer,
          lastUsedAt: new Date(),
          ...(input.email ? { email: input.email, emailVerified: input.emailVerified } : {}),
        },
      })
      .catch(() => undefined);
  }

  private async hasActiveMembership(tenantId: string, userId: string): Promise<boolean> {
    const membership = await this.prisma.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { status: true },
    });
    return membership?.status === 'active';
  }

  private async hasVerifiedDomainClaim(tenantId: string, domain: string): Promise<boolean> {
    const claim = await this.prisma.tenantDomainClaim.findUnique({
      where: { domain },
      select: { tenantId: true, status: true },
    });
    return claim?.tenantId === tenantId && claim.status === 'verified';
  }

  /**
   * Record an identity for a user-creating path (dual-write, T015).
   * Idempotent — every caller may safely re-run it.
   */
  async recordIdentity(params: {
    userId: string;
    provider: IdentityProviderKind;
    issuer: string;
    subject: string;
    tenantId?: string | null;
    email?: string | null;
    emailVerified?: boolean;
    tx?: Prisma.TransactionClient;
  }): Promise<void> {
    const client = params.tx ?? this.prisma;
    await client.userIdentity
      .upsert({
        where: {
          provider_issuer_subject: {
            provider: params.provider,
            issuer: params.issuer,
            subject: params.subject,
          },
        },
        update: {},
        create: {
          userId: params.userId,
          provider: params.provider,
          issuer: params.issuer,
          subject: params.subject,
          tenantId: params.tenantId ?? null,
          email: params.email ?? null,
          emailVerified: params.emailVerified ?? false,
        },
      })
      .catch((error: unknown) => {
        // Dual-write is best-effort during slices 1-2: the column is still the
        // authority, so a failure here must never fail a registration. It IS
        // logged, because a silent divergence would surface as a lockout at the
        // read flip.
        this.logger.error(
          `failed to record UserIdentity for user ${params.userId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  /** Remove an organization's identity rows for a person (SCIM deprovision, FR-047). */
  async removeTenantIdentities(tenantId: string, userId: string): Promise<void> {
    await this.prisma.userIdentity.deleteMany({ where: { tenantId, userId } });
  }
}
