// aws-role-draft.service.ts — 604-aws-iam-onboarding (Story 1 / issue #605,
// research.md R1/R1b/R2/R13).
//
// A "draft" role-setup attempt is an ordinary `StoredIntegrationWithSecrets`
// row (`integrationId: 'aws'`, `configured: false`) at the reserved
// `AWS_ROLE_DRAFT_CONNECTION_ID` — exactly one per (tenant, `'aws'`) at any
// time. It exists only to hold a generated external id until an administrator
// either finishes the wizard (a role ARN is submitted and promoted into a real
// connection) or abandons it.
//
// CRITICAL (senior design review M1): `start()` is the ONLY write this service
// ever performs, and it always OVERWRITES the reserved row via
// `ConfigStore.save()` — it NEVER calls `ConfigStore.remove()`/
// `SecretsBackend.delete()` for this id. `PrismaConfigStore.save()` only
// reaches `SecretsBackend.delete()` when the new secret set is EMPTY
// (`keys.length === 0`); `start()` always writes a non-empty `{externalId}`
// set, so it always takes the `secrets.put()` (create-or-overwrite) branch.
// Both the wizard's "start over" (`DELETE /role-setup`) and a successful
// promotion (`POST /role-setup/complete`) call this SAME method again — an
// overwrite, never a delete — because a real `DeleteSecretCommand` against
// this reserved, per-tenant-FIXED secret name would (on every real deployment,
// where `NODE_ENV=production` is hardcoded — see CLAUDE.md) schedule deletion
// with a ~30-day AWS recovery window that RESERVES the name, permanently
// breaking the wizard for that organization the first time it was ever
// completed or cancelled. See research.md R1's "Revision: never delete the
// draft's secret" for the full incident analysis this fixes.
import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { generateExternalId, type ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from './config-store.token';
import { AWS_ROLE_DRAFT_CONNECTION_ID } from './secrets-backend.port';
// research.md R13 (nit, included for completeness): a tenant that uninstalled
// AWS from the marketplace should not be able to start (or resume) a wizard it
// would then fail to finish — `configureForTenant()` enforces this gate at
// promotion time regardless, so failing fast here is a usability nicety, not a
// safety requirement.
import { SourceInstallService } from '../marketplace/source-install.service';

/** The draft's wire shape — also `POST`/`GET /role-setup`'s response body
 * (contracts/aws-role-draft.md). */
export interface AwsRoleDraft {
  connectionId: string;
  externalId: string;
}

@Injectable()
export class AwsRoleDraftService {
  constructor(
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    // Optional for the same reason `IntegrationsService.installs` is: spec files
    // that construct this class positionally stay untouched, and a missing
    // marketplace module degrades to "every source counts as installed".
    @Optional() private readonly installs?: SourceInstallService,
  ) {}

  /**
   * Start (or restart) a role-mode draft for this tenant's AWS provider.
   * Always generates a FRESH external id and overwrites any existing draft
   * (research.md R2 — the reserved-id design IS the bound on abandoned
   * attempts: there is never more than one row, so nothing accumulates).
   *
   * Called for THREE distinct reasons, all identical in effect: a first visit
   * to the wizard, an explicit "start over"/cancel, and — internally, right
   * after a successful `POST /role-setup/complete` — invalidating the just-
   * promoted external id so a stale copy of it can never be replayed.
   */
  async start(tenantId: string): Promise<AwsRoleDraft> {
    if (this.installs && !(await this.installs.isInstalled(tenantId, 'aws'))) {
      throw new BadRequestException('"aws" is not installed for this organization; install it from the marketplace first');
    }

    // Defense in depth (M3): this should be structurally unreachable once
    // `configureForTenant()`'s reserved-id guard exists (research.md R1b) —
    // nothing can ever write a REAL, `configured:true` connection at this id.
    // A loud failure here, rather than silently overwriting a real connection's
    // secrets, is deliberate: it means the guard above was somehow bypassed.
    const existing = await this.store.get(tenantId, 'aws', AWS_ROLE_DRAFT_CONNECTION_ID);
    if (existing?.configured) {
      throw new Error(
        `invariant violated: "${AWS_ROLE_DRAFT_CONNECTION_ID}" is configured:true for tenant ${tenantId} — refusing to overwrite a real connection`,
      );
    }

    const externalId = generateExternalId();
    await this.store.save(tenantId, {
      integrationId: 'aws',
      connectionId: AWS_ROLE_DRAFT_CONNECTION_ID,
      configured: false,
      nonSecrets: { authMode: 'role' },
      secretKeys: ['externalId'],
      secrets: { externalId },
      configuredAt: new Date().toISOString(),
    });
    return { connectionId: AWS_ROLE_DRAFT_CONNECTION_ID, externalId };
  }

  /**
   * Read back the tenant's current draft, or `undefined` when this tenant's
   * AWS provider has never had a role-setup draft started at all (a real 404 —
   * research.md R1's revised, rarer meaning of "no draft found", now that
   * promotion/abandonment overwrite rather than remove).
   */
  async get(tenantId: string): Promise<AwsRoleDraft | undefined> {
    const entry = await this.store.get(tenantId, 'aws', AWS_ROLE_DRAFT_CONNECTION_ID);
    const externalId = entry?.secrets['externalId'];
    if (typeof externalId !== 'string' || !externalId) return undefined;
    return { connectionId: AWS_ROLE_DRAFT_CONNECTION_ID, externalId };
  }
}
