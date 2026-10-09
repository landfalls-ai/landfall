// keycloak-personnel.gate.ts — feature 043 slice 6 (FR-049 / FR-050), tasks T076 + T078.
//
// The I/O half of `libs/auth/src/keycloak-org-gate.ts`: resolves a verified
// Keycloak subject to the organizations its owner actually belongs to, hands
// those facts to the pure policy, and — when the answer is FR-049's dated
// transition window — audits the use.
//
// ── Why this is a plain class and not a Nest provider ─────────────────────
// `SessionAuthGuard` is listed in the `providers` array of roughly twenty
// modules (it is a guard, not a shared singleton). Giving it one more injected
// dependency would mean editing every one of those modules, and a module that
// was missed would fail at RUNTIME, on a route nobody tested, with a DI error
// that reads nothing like "Keycloak authorization is broken here". A plain
// class constructed from handles the guard already holds has no such failure
// mode.
//
// `AuditService` is constructed the same way for the same reason: its only
// dependency is its sink, and a `PostgresAuditSink` needs nothing but the
// `PrismaService` already in hand (pluggable-core T114 made the service
// delegate to a sink; this one write stays on the Postgres chain regardless of
// the `AUDIT_SINK` selector). Routing it through Nest's injector would buy
// nothing but twenty module edits.

import { Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { AuditService, PostgresAuditSink } from '@landfall/observability';
import {
  decideKeycloakOrgAcceptance,
  type KeycloakOrgAcceptance,
  type KeycloakOrgAuthorizer,
  type KeycloakOrgFacts,
} from '@landfall/auth';
import { errorMessage } from '../common/error-message';

/**
 * The audit action recorded on every use of FR-049's deprecated broker path.
 * Greppable on purpose: when the window closes (T081) this string should stop
 * appearing in the audit log, and that is how anyone checks.
 */
export const DEPRECATED_BROKER_PATH_ACTION = 'auth.keycloak.deprecated_broker_path';

/** Audit action for a Keycloak credential that was REFUSED (FR-050). */
export const KEYCLOAK_REFUSED_ACTION = 'auth.keycloak.refused';

export class KeycloakPersonnelGate {
  private readonly logger = new Logger(KeycloakPersonnelGate.name);
  private readonly audit: AuditService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {
    this.audit = new AuditService(new PostgresAuditSink(prisma));
  }

  /** The {@link KeycloakOrgAuthorizer} to pass to `verifyLandfallToken`. */
  authorizer(): KeycloakOrgAuthorizer {
    return (subject) => this.authorize(subject);
  }

  async authorize(subject: string): Promise<KeycloakOrgAcceptance> {
    const organizations = await this.organizationsFor(subject);
    const { open, closesAt } = this.config.keycloakBrokerWindow;
    const decision = decideKeycloakOrgAcceptance(organizations, { brokerWindowOpen: open });

    if (!decision.accept) {
      // Best-effort: an audit failure must never turn a refusal into an
      // acceptance, and it must never turn one into a 500 either.
      await this.record({
        tenantId: null,
        action: KEYCLOAK_REFUSED_ACTION,
        actorId: subject,
        outcome: 'denied',
        metadata: { reason: decision.reason, organizationCount: organizations.length },
      });
      return decision;
    }

    if (decision.reason === 'deprecated-broker-path') {
      // FR-049: audited on EVERY use, not once per session. That is the whole
      // difference between a window and a permanent exception — the record is
      // what makes "is anyone still on this path?" answerable before T081
      // deletes it.
      this.logger.warn(
        `Keycloak credential accepted for organization ${decision.organizationId} via the ` +
          `DEPRECATED broker path. This window closes ${closesAt.toISOString()} (FR-049).`,
      );
      await this.record({
        tenantId: decision.organizationId,
        action: DEPRECATED_BROKER_PATH_ACTION,
        actorId: subject,
        outcome: 'allowed',
        metadata: {
          reason: 'deprecated-broker-path',
          organizationId: decision.organizationId,
          windowClosesAt: closesAt.toISOString(),
        },
      });
    }

    return decision;
  }

  /**
   * Every ACTIVE membership held by the person this Keycloak subject maps to.
   *
   * ⚠️ The subject is resolved ONLY through `UserIdentity` — never compared
   * against `users.id`. That comparison is the impersonation primitive
   * `identity-resolver.service.ts`'s header describes, and
   * `identity-lookup-shape.spec.ts` asserts its absence across the source.
   *
   * An unresolvable subject yields an empty list, which the pure policy refuses
   * as `unknown_subject`. That is deliberate default-deny: after slice 3 an
   * unlinked Keycloak subject resolves to no user on every other surface too,
   * so accepting it here would only produce a session that can do nothing.
   */
  private async organizationsFor(subject: string): Promise<KeycloakOrgFacts[]> {
    const identity = await this.prisma.userIdentity
      .findFirst({
        where: { provider: 'keycloak', subject },
        select: { userId: true },
      })
      .catch(() => null);
    if (!identity) return [];

    const memberships = await this.prisma.membership
      .findMany({
        where: { userId: identity.userId, status: 'active' },
        select: {
          organization: {
            select: { id: true, isInternal: true, keycloakOrgId: true, ssoConfig: true },
          },
        },
      })
      .catch(() => []);

    return memberships
      .filter((m): m is typeof m & { organization: NonNullable<typeof m.organization> } =>
        Boolean(m.organization),
      )
      .map((m) => ({
        organizationId: m.organization.id,
        isInternal: m.organization.isInternal,
        // "Previously brokered" is exactly the gate query of
        // contracts/db-migrations.md §0021: either brokering column is set.
        // Both are dropped by that migration, one release AFTER this one.
        wasBrokered: m.organization.keycloakOrgId !== null || m.organization.ssoConfig !== null,
      }));
  }

  private async record(entry: {
    tenantId: string | null;
    action: string;
    actorId: string;
    outcome: 'allowed' | 'denied';
    metadata: Record<string, unknown>;
  }): Promise<void> {
    await this.audit
      .record({
        tenantId: entry.tenantId,
        // `human`, not `system`: the actor is the person presenting the
        // credential, identified by their Keycloak subject. `actorId` is that
        // subject rather than a Landfall user id, because on the refusal path
        // there may be no Landfall user to name.
        actorType: 'human',
        actorId: entry.actorId,
        action: entry.action,
        targetType: 'organization',
        targetId: entry.tenantId,
        outcome: entry.outcome,
        metadata: entry.metadata as never,
      })
      .catch((error: unknown) => {
        this.logger.error(
          `failed to audit ${entry.action}: ${errorMessage(error)}`,
        );
      });
  }
}
