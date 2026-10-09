// identity-dual-write.ts — feature 043, task T015.
//
// The expand half of the expand/contract migration, at the application layer:
// every path that creates a user writes BOTH `users.keycloak_sub` (still the
// column, still `NOT NULL`, still unique) AND a `user_identities` row.
//
// Deliberately a FREE FUNCTION over a Prisma client rather than an injected
// service. `auth.service`, `invitations.service` and `scim.service` live in
// three different modules that have no reason to depend on `TenantIdpModule`,
// and making them do so — for a two-field insert — would couple registration
// and provisioning to a feature that is default-OFF.
//
// Best-effort by design during slices 1-2: the COLUMN is still the authority,
// so a failure here must never fail a registration. It is logged loudly,
// because a silent divergence would not surface until the read flip, and would
// surface as a lockout.

import { Logger } from '@nestjs/common';
import type { IdentityProviderKind, PrismaService } from '@landfall/persistence';
import { errorMessage } from '../common/error-message';

const logger = new Logger('IdentityDualWrite');

/** Issuer recorded for a native (email+password / invitation) identity. */
export const NATIVE_ISSUER = 'landfall-core';

/** Issuer recorded for a SCIM-provisioned identity, scoped to its org. */
export function scimIssuer(tenantId: string): string {
  return `scim:${tenantId}`;
}

export interface DualWriteInput {
  userId: string;
  provider: IdentityProviderKind;
  issuer: string;
  subject: string;
  /** Set only for organization-scoped identities (`tenant_oidc`, `scim`). */
  tenantId?: string | null;
  email?: string | null;
  emailVerified?: boolean;
}

/**
 * Record a `UserIdentity` alongside the legacy column. Idempotent on the
 * `(provider, issuer, subject)` triple, so every caller may safely re-run it.
 */
export async function recordUserIdentity(
  prisma: PrismaService,
  input: DualWriteInput,
): Promise<void> {
  try {
    await prisma.userIdentity.upsert({
      where: {
        provider_issuer_subject: {
          provider: input.provider,
          issuer: input.issuer,
          subject: input.subject,
        },
      },
      update: {
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.emailVerified !== undefined ? { emailVerified: input.emailVerified } : {}),
      },
      create: {
        userId: input.userId,
        provider: input.provider,
        issuer: input.issuer,
        subject: input.subject,
        tenantId: input.tenantId ?? null,
        email: input.email ?? null,
        emailVerified: input.emailVerified ?? false,
      },
    });
  } catch (error) {
    logger.error(
      `dual-write of UserIdentity failed for user ${input.userId} (${input.provider}): ${
        errorMessage(error)
      }`,
    );
  }
}
