// tenant-idp.service.ts — feature 043, tasks T029-T032, T045.
// Contract: contracts/tenant-idp-admin.md.
//
// The configuration lifecycle. The ordering rule for the whole file:
// **nothing is persisted and no secret is written until every validation has
// passed.** A half-configured provider is worse than none — it is a provider an
// admin believes works.

import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  discoveryUrlFor,
  safeFetchJson,
  SafeFetchError,
  SIZE_CAPS,
  validateDiscovery,
  validateJwks,
  type DiscoveredMetadata,
} from '@landfall/tenant-idp';
import type { SetTenantIdp, TenantIdpView } from '@landfall/contracts';
import { SecretsBackend } from '../integrations/secrets-backend.port';
import { providerFetchPolicy } from './provider-fetch-policy';
import { errorMessage } from '../common/error-message';

/** Where a tenant's OIDC client secret lives. The tenant id is IN the name, so
 *  a caller resolving org A's credentials cannot address org B's entry. */
export function idpSecretRef(tenantId: string, providerId: string, prefix = 'landfall/tenants'): string {
  return `${prefix}/${tenantId}/idp/${providerId}`;
}

/** The key under which the client secret is stored in the secret set. */
const SECRET_KEY = 'clientSecret';

/** The whole discovery + JWKS sequence is bounded (contracts/auth-flows.md §6). */
const VALIDATION_BUDGET_MS = 10_000;

@Injectable()
export class TenantIdpService {
  private readonly logger = new Logger(TenantIdpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsBackend,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * The 8-step configure sequence. Any failure in steps 2-5 persists NOTHING
   * and writes NO secret; a previous configuration is left exactly as it was.
   */
  async configure(
    tenantId: string,
    actorUserId: string,
    input: SetTenantIdp,
    replace: boolean,
  ): Promise<TenantIdpView> {
    const existing = await this.prisma.tenantIdentityProvider.findUnique({ where: { tenantId } });
    if (existing && existing.status === 'active' && !replace) {
      throw new ConflictException(
        'This organization already has an active identity provider. Pass ?replace=true to replace it.',
      );
    }

    const started = Date.now();
    const metadata = await this.validateProvider(input, started);

    // The row id is needed for the secret reference, and the secret must be
    // written BEFORE the row exists — otherwise a secret-store failure would
    // leave a row claiming the provider is configured, with no credential
    // behind it. Same ordering rule as feature 041's PrismaConfigStore.
    const providerId = existing?.id ?? crypto.randomUUID();
    const ref = idpSecretRef(tenantId, providerId, this.config.integrationSecrets.namePrefix);
    await this.secrets.put(ref, { [SECRET_KEY]: input.clientSecret });

    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantIdentityProvider.upsert({
        where: { tenantId },
        create: {
          id: providerId,
          tenantId,
          displayName: input.displayName,
          issuer: input.issuer,
          discoveryUrl: input.discoveryUrl ?? null,
          clientId: input.clientId,
          clientSecretRef: ref,
          scopes: input.scopes,
          discoveredMetadata: metadata as unknown as object,
          status: 'verified',
          lastVerifiedAt: new Date(),
          createdByUserId: actorUserId,
        },
        update: {
          displayName: input.displayName,
          issuer: input.issuer,
          discoveryUrl: input.discoveryUrl ?? null,
          clientId: input.clientId,
          clientSecretRef: ref,
          scopes: input.scopes,
          discoveredMetadata: metadata as unknown as object,
          // A replaced configuration returns to `verified`, NOT `active`: the
          // new provider has not been test-signed-in, and inheriting the old
          // one's activation would defeat FR-005 entirely.
          status: 'verified',
          lastVerifiedAt: new Date(),
          testedAt: null,
          testedByUserId: null,
        },
      }),
    );

    // The audit entry names the issuer and the client id, and NEVER the secret.
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_idp.configured',
      targetType: 'tenant_identity_provider',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { issuer: input.issuer, clientId: input.clientId, replaced: Boolean(existing) },
    });

    return this.toView(row);
  }

  /** Steps 2-5: discovery, issuer match, capabilities, JWKS. */
  private async validateProvider(
    input: SetTenantIdp,
    startedAt: number,
  ): Promise<DiscoveredMetadata> {
    const { allowInsecureHttp } = this.config.tenantIdp;
    const url = input.discoveryUrl ?? discoveryUrlFor(input.issuer);

    let document: unknown;
    try {
      const result = await safeFetchJson(url, {
        ...providerFetchPolicy(allowInsecureHttp),
        maxBytes: SIZE_CAPS.discovery,
        timeoutMs: Math.max(1_000, VALIDATION_BUDGET_MS - (Date.now() - startedAt)),
      });
      document = result.json;
    } catch (error) {
      throw this.fetchFailure(error, 'discovery document');
    }

    const discovery = validateDiscovery(document, {
      expectedIssuer: input.issuer,
      allowInsecureHttp,
    });
    if (!discovery.ok) {
      // Specific and actionable. This is the ONE place specificity helps the
      // admin more than an attacker, because the caller is already an
      // authenticated organization administrator.
      throw new BadRequestException(discovery.detail);
    }

    let keySet: unknown;
    try {
      const result = await safeFetchJson(discovery.metadata.jwksUri, {
        ...providerFetchPolicy(allowInsecureHttp),
        maxBytes: SIZE_CAPS.jwks,
        timeoutMs: Math.max(1_000, VALIDATION_BUDGET_MS - (Date.now() - startedAt)),
      });
      keySet = result.json;
    } catch (error) {
      throw this.fetchFailure(error, 'signing key set');
    }

    const jwks = validateJwks(keySet);
    if (!jwks.ok) throw new BadRequestException(jwks.detail);

    // Pin the ID-token algorithms to the INTERSECTION of what the provider
    // advertises and what its key set can actually produce. A provider
    // advertising RS256 while publishing only EC keys is misconfigured, and
    // discovering that now is far better than at a member's first sign-in.
    const algorithms = discovery.metadata.idTokenSigningAlgValues.filter((a) =>
      jwks.algorithms.includes(a),
    );
    if (algorithms.length === 0) {
      throw new BadRequestException(
        `the provider advertises ID-token algorithms [${discovery.metadata.idTokenSigningAlgValues.join(', ')}] but its key set supports [${jwks.algorithms.join(', ')}]`,
      );
    }

    return { ...discovery.metadata, idTokenSigningAlgValues: algorithms };
  }

  /** Map a fetch refusal onto the contract's error table. */
  private fetchFailure(error: unknown, what: string): Error {
    if (error instanceof SafeFetchError) {
      switch (error.reason) {
        case 'scheme_not_https':
        case 'hostname_refused':
        case 'address_refused':
        case 'invalid_url':
        case 'too_many_redirects':
        case 'redirect_without_location':
        case 'response_too_large':
        case 'unexpected_content_type':
          return new BadRequestException(`Could not fetch the ${what}: ${error.message}`);
        default:
          return new BadGatewayException({ error: 'provider_unavailable' });
      }
    }
    return new BadGatewayException({ error: 'provider_unavailable' });
  }

  /** The read path. Never returns the client secret, in any form (FR-004). */
  async get(tenantId: string): Promise<TenantIdpView> {
    const row = await this.requireProvider(tenantId);
    return this.toView(row);
  }

  /** Re-run validation against the live provider and refresh the metadata. */
  async revalidate(tenantId: string, actorUserId: string): Promise<TenantIdpView> {
    const row = await this.requireProvider(tenantId);
    const secret = await this.readSecret(row.clientSecretRef);
    const metadata = await this.validateProvider(
      {
        displayName: row.displayName,
        issuer: row.issuer,
        discoveryUrl: row.discoveryUrl ?? undefined,
        clientId: row.clientId,
        clientSecret: secret,
        scopes: row.scopes,
      },
      Date.now(),
    );

    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantIdentityProvider.update({
        where: { tenantId },
        // An `active` provider STAYS active. A transient discovery failure must
        // not sign an organization out — FR-039 says fail closed on NEW
        // sign-ins, not on existing sessions, and demoting to `disabled` here
        // would do the opposite.
        data: { discoveredMetadata: metadata as unknown as object, lastVerifiedAt: new Date() },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_idp.revalidated',
      targetType: 'tenant_identity_provider',
      targetId: row.id,
      outcome: 'allowed',
    });
    return this.toView(updated);
  }

  /**
   * Activate. Refused unless a test sign-in was completed AND by the caller
   * (FR-005, FR-042).
   *
   * The "by the caller" half matters: an admin activating on the strength of
   * a colleague's test has not themselves proven they can get in, which is
   * exactly the state that produces "we required SSO and now nobody can fix it".
   */
  async activate(tenantId: string, actorUserId: string): Promise<TenantIdpView> {
    const row = await this.requireProvider(tenantId);
    if (row.status === 'active') return this.toView(row);
    if (row.status !== 'verified') {
      throw new ConflictException(
        'The provider must be validated before it can be activated. Save the configuration first.',
      );
    }
    if (!row.testedAt) {
      throw new ConflictException(
        'Complete a test sign-in through this provider before activating it.',
      );
    }
    if (row.testedByUserId !== actorUserId) {
      throw new ConflictException(
        'The test sign-in must be completed by the administrator activating the provider.',
      );
    }

    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantIdentityProvider.update({ where: { tenantId }, data: { status: 'active' } }),
    );
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_idp.activated',
      targetType: 'tenant_identity_provider',
      targetId: row.id,
      outcome: 'allowed',
    });
    return this.toView(updated);
  }

  async disable(tenantId: string, actorUserId: string): Promise<TenantIdpView> {
    const row = await this.requireProvider(tenantId);
    const org = await orgByTenantId(this.prisma, tenantId, { ssoRequired: true });
    if (org?.ssoRequired) {
      throw new ConflictException(
        'This organization requires SSO. Turn that off before disabling the provider, or its members would have no way to sign in.',
      );
    }
    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantIdentityProvider.update({ where: { tenantId }, data: { status: 'disabled' } }),
    );
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_idp.disabled',
      targetType: 'tenant_identity_provider',
      targetId: row.id,
      outcome: 'allowed',
    });
    return this.toView(updated);
  }

  /** Rotate the client secret. No DB write, no downtime, no value in the audit. */
  async rotateSecret(tenantId: string, actorUserId: string, clientSecret: string): Promise<void> {
    const row = await this.requireProvider(tenantId);
    await this.secrets.put(row.clientSecretRef, { [SECRET_KEY]: clientSecret });
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_idp.secret_rotated',
      targetType: 'tenant_identity_provider',
      targetId: row.id,
      outcome: 'allowed',
    });
  }

  /**
   * Delete the provider and its secret-store entry.
   *
   * Refused while `ssoRequired` — otherwise this single request is a
   * self-lockout for the whole organization.
   */
  async remove(tenantId: string, actorUserId: string): Promise<void> {
    const row = await this.requireProvider(tenantId);
    const org = await orgByTenantId(this.prisma, tenantId, { ssoRequired: true });
    if (org?.ssoRequired) {
      throw new ConflictException(
        'This organization requires SSO. Turn that off first — deleting the provider now would lock out every member.',
      );
    }
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantIdentityProvider.delete({ where: { tenantId } }),
    );
    await this.secrets.delete(row.clientSecretRef).catch((error: unknown) => {
      this.logger.error(
        `provider row deleted but the secret-store entry could not be removed: ${
          errorMessage(error)
        }`,
      );
    });
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_idp.deleted',
      targetType: 'tenant_identity_provider',
      targetId: row.id,
      outcome: 'allowed',
    });
  }

  /** Record a completed test sign-in. Called only by the callback. */
  async recordTestSignIn(tenantId: string, userId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.tenantIdentityProvider.update({
        where: { tenantId },
        data: { testedAt: new Date(), testedByUserId: userId },
      }),
    );
  }

  /** Read the client secret from the secret store. Never cached, never logged. */
  async readSecret(ref: string): Promise<string> {
    const set = await this.secrets.get(ref);
    const value = set[SECRET_KEY];
    if (!value) {
      throw new BadGatewayException({ error: 'provider_unavailable' });
    }
    return value;
  }

  private async requireProvider(tenantId: string) {
    const row = await this.prisma.tenantIdentityProvider.findUnique({ where: { tenantId } });
    if (!row) throw new NotFoundException({ error: 'not_found' });
    return row;
  }

  /**
   * Row → view. There is no `clientSecret` branch here to get wrong, because
   * the view type has no such field (FR-004).
   */
  private async toView(row: {
    id: string;
    displayName: string;
    issuer: string;
    clientId: string;
    scopes: string[];
    status: string;
    lastVerifiedAt: Date | null;
    testedAt: Date | null;
    testedByUserId: string | null;
    discoveredMetadata: unknown;
  }): Promise<TenantIdpView> {
    const metadata = row.discoveredMetadata as DiscoveredMetadata;
    let testedBy: string | null = null;
    if (row.testedByUserId) {
      const user = await this.prisma.user.findUnique({
        where: { id: row.testedByUserId },
        select: { displayName: true, email: true },
      });
      // Display name, never the id — the 024/031 identity guardrail.
      testedBy = user?.displayName ?? user?.email?.split('@')[0] ?? null;
    }
    return {
      id: row.id,
      displayName: row.displayName,
      issuer: row.issuer,
      clientId: row.clientId,
      scopes: row.scopes,
      status: row.status as TenantIdpView['status'],
      lastVerifiedAt: row.lastVerifiedAt?.toISOString() ?? null,
      testedAt: row.testedAt?.toISOString() ?? null,
      testedBy,
      endpoints: {
        authorization: metadata.authorizationEndpoint,
        token: metadata.tokenEndpoint,
        jwks: metadata.jwksUri,
        userinfo: metadata.userinfoEndpoint ?? null,
      },
    };
  }
}
