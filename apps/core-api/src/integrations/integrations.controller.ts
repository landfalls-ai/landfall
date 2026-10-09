// integrations.controller.ts — the Integrations REST surface (feature 018b). Org
// admins list providers and run a provider health check with wizard-entered config;
// the UI shows connected ✓ (approve) / failed ✗ (deny). Real APIs are only reached
// with the user's own config at request time — never by the autopilot.
import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { buildPermissionPolicy, buildTrustPolicy, type AddonId } from '@landfall/integrations';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { IntegrationsService, type PagingProviderId } from './integrations.service';
import { AwsOnboardingInfoService, type AwsOnboardingInfo } from './aws-onboarding-info.service';
import { AwsRoleDraftService, type AwsRoleDraft } from './aws-role-draft.service';
import { DEFAULT_CONNECTION_ID } from './secrets-backend.port';

/**
 * The acting account id for analytics attribution (2026-08-17), or null.
 *
 * For every Landfall-minted credential (native, tenant-OIDC, API key) the
 * session `sub` IS the account id (see MeService.findUser's issuer-keyed
 * lookup). A DIRECT Keycloak bearer token's `sub` is an external subject, not an
 * account id; resolving it needs MeService, and importing OnboardingModule here
 * would close the module cycle integrations.module.ts documents. So that rare
 * case (Landfall personnel presenting a raw Keycloak token) degrades to an
 * anonymous event rather than pseudonymizing a non-account subject, which would
 * split one person into two analytics people.
 */
function analyticsActor(req: SessionRequest): string | null {
  const user = req.user;
  if (!user?.sub) return null;
  return user.issuer === 'keycloak' ? null : user.sub;
}

interface HealthCheckBody {
  config?: Record<string, unknown>;
  /** Feature 046 (FR-021): which connection this configure/check is for.
   * Omitted means the reserved `'default'` — so every pre-046 caller keeps
   * updating the single connection in place rather than silently creating a
   * second one beside it. */
  connectionId?: string;
  /** Human label, so an administrator can tell two AWS accounts apart (FR-022). */
  label?: string;
}

/**
 * 604-aws-iam-onboarding (Story 4, research.md R6/S5/S6): the wizard's final
 * step's request body — `POST .../aws/role-setup/complete`
 * (data-model.md §6). `externalId` is round-tripped ONLY to be compared
 * against the tenant's current draft; the value actually stored always comes
 * from re-reading the draft server-side, never from this field (FR-004).
 */
interface AwsRoleSetupCompleteBody {
  roleArn?: string;
  externalId?: string;
  region?: string;
  logGroupArns?: string[];
  addons?: AddonId[];
  label?: string;
}

@Controller('o/:slug/integrations')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly awsOnboarding: AwsOnboardingInfoService,
    private readonly awsRoleDraft: AwsRoleDraftService,
  ) {}

  @Get()
  list(@Param('slug') slug: string, @Query('capability') capability?: string) {
    return this.integrations.listProviders(slug, capability);
  }

  /**
   * 195-paging-sync (S2/FR-015): a war-room MEMBER — not only an admin — needs
   * to know whether PD/OG writes are enabled, to decide whether to render the
   * paging action buttons at all. A method-level override of this controller's
   * admin-only default, exactly the `escalation-config.controller.ts` GET
   * pattern. Deliberately its OWN narrow route rather than widening the
   * admin-only `GET /o/:slug/integrations` listing above (which stays
   * admin-only, and separately gains the same booleans for admin display).
   */
  @Get('paging-writes')
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  pagingWriteStatus(@Param('slug') slug: string) {
    return this.integrations.getPagingWriteStatus(slug);
  }

  /** Admin-only, audited (global AuditInterceptor) enable/disable of PagerDuty
   * writes (FR-004/FR-016). `writeAsEmail` required + resolved to a real PD user
   * id when enabling (M7); refused when the tenant has 2+ PD connections (S1). */
  @Post('pagerduty/write-enable')
  @HttpCode(200)
  setPagerDutyWriteEnabled(@Param('slug') slug: string, @Body() body: { enabled?: boolean; writeAsEmail?: string }) {
    return this.integrations.setPagingWriteEnabled(slug, 'pagerduty', Boolean(body?.enabled), body?.writeAsEmail);
  }

  /** Admin-only, audited enable/disable of Opsgenie writes — same shape, no
   * `writeAsEmail` (Opsgenie needs no equivalent field). */
  @Post('opsgenie/write-enable')
  @HttpCode(200)
  setOpsgenieWriteEnabled(@Param('slug') slug: string, @Body() body: { enabled?: boolean }) {
    return this.integrations.setPagingWriteEnabled(slug, 'opsgenie' as PagingProviderId, Boolean(body?.enabled));
  }

  /**
   * Feature 081 (issue #1168): the platform principal a customer's role trust
   * policy must name, derived from this deployment's own runtime identity —
   * self-serve for `landfall connect aws` and the docs, instead of "ask your
   * Landfall contact". Read-only, secretless; a deployment with no cloud
   * identity answers `{available:false, reason}` at 200 (an honest capability
   * answer, distinct from the 403 a non-admin gets from this controller's
   * gate). Declared BEFORE the `:id/...` routes so the static segment wins.
   */
  @Get('aws/onboarding-info')
  awsOnboardingInfo(): Promise<AwsOnboardingInfo> {
    return this.awsOnboarding.info();
  }

  // ---- 604-aws-iam-onboarding: the guided AWS IAM-role onboarding wizard
  // (Stories 1-4, contracts/aws-role-draft.md, aws-trust-policy.md,
  // aws-permission-policy.md). All declared BEFORE the `:id/...` routes, same
  // reasoning as `aws/onboarding-info` above. ----

  /** Story 1: start (or restart) a role-mode draft — always a FRESH external
   * id, overwriting any existing draft for this tenant (research.md R2). */
  @Post('aws/role-setup')
  @HttpCode(201)
  async startAwsRoleSetup(@Param('slug') slug: string): Promise<AwsRoleDraft> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    return this.awsRoleDraft.start(tenantId);
  }

  /** Story 1: read back the current draft (if any). The wizard client calls
   * this on EVERY mount before ever calling POST (senior design review S6) —
   * a 404 here means "never started", not "in progress but stale". */
  @Get('aws/role-setup')
  async getAwsRoleSetup(@Param('slug') slug: string): Promise<AwsRoleDraft> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    const draft = await this.awsRoleDraft.get(tenantId);
    if (!draft) throw new NotFoundException('this organization has never started an AWS role-setup draft');
    return draft;
  }

  /**
   * Story 1: a "start over"/cancel affordance. Per the M1 fix (research.md
   * R1), this performs the IDENTICAL overwrite `start()` does — never a real
   * `ConfigStore.remove()` — so the reserved draft secret is never scheduled
   * for AWS deletion. The response shape is unchanged for the client: the
   * external id the administrator was looking at is invalidated either way.
   */
  @Delete('aws/role-setup')
  @HttpCode(200)
  async abandonAwsRoleSetup(@Param('slug') slug: string): Promise<{ removed: true }> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    await this.awsRoleDraft.start(tenantId);
    return { removed: true };
  }

  /**
   * Story 2 (issue #606): the trust-policy document for this tenant's current
   * draft, naming Landfall's real current-environment principal
   * (`AwsOnboardingInfoService`, feature 081, completely unchanged) and the
   * draft's external id. `{available:false, reason}` on a deployment with no
   * cloud identity — the same honesty contract that service already applies.
   */
  @Get('aws/role-setup/trust-policy')
  async awsTrustPolicy(
    @Param('slug') slug: string,
  ): Promise<{ available: false; reason: string } | { available: true; principalArn: string; document: object }> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    const draft = await this.awsRoleDraft.get(tenantId);
    if (!draft) throw new NotFoundException('this organization has never started an AWS role-setup draft');
    const info = await this.awsOnboarding.info();
    if (!info.available) return { available: false, reason: info.reason };
    return { available: true, principalArn: info.principalArn, document: buildTrustPolicy(info.principalArn, draft.externalId) };
  }

  /**
   * Story 3 (issue #607): the least-privilege permission-policy document. A
   * pure function of its query params — no draft/tenant data is read at all,
   * so this route needs no draft to exist and no per-connection state.
   * `logGroupArns`/`addons` are comma-separated; an unrecognized addon id is
   * ignored, not a 400 (forward-compatible — contracts/aws-permission-policy.md).
   */
  @Get('aws/role-setup/permission-policy')
  awsPermissionPolicy(@Query('logGroupArns') logGroupArns?: string, @Query('addons') addons?: string) {
    return buildPermissionPolicy({
      logGroupArns: splitCommaList(logGroupArns),
      addons: splitCommaList(addons) as AddonId[] | undefined,
    });
  }

  /**
   * Story 4 (issue #608, research.md R6/S5/S6): the wizard's actual final
   * step — a DEDICATED route, never a reuse of `configure()`/`addConnection()`
   * directly, so the shared `configureForTenant()` path (every other
   * provider's own configure route) stays genuinely untouched.
   */
  @Post('aws/role-setup/complete')
  @HttpCode(201)
  async completeAwsRoleSetup(
    @Param('slug') slug: string,
    @Body() body: AwsRoleSetupCompleteBody,
    @Req() req: SessionRequest,
  ) {
    const tenantId = await this.integrations.resolveTenantId(slug);
    const draft = await this.awsRoleDraft.get(tenantId);
    if (!draft) throw new NotFoundException('this organization has never started an AWS role-setup draft');
    // S6: a stale browser tab's external id must never be silently used to
    // AssumeRole with the WRONG value — refuse before attempting it at all.
    if (body.externalId !== draft.externalId) {
      throw new ConflictException(
        'this draft was regenerated since you loaded this page — reload and try again',
      );
    }

    const config = {
      authMode: 'role',
      roleArn: body.roleArn,
      region: body.region,
      // Always the draft's OWN value, never the client-supplied one (FR-004) —
      // the body's `externalId` exists only for the comparison above.
      externalId: draft.externalId,
    };
    // The same rule `addConnection()` already applies: the reserved default id
    // for a first AWS connection, else a label-derived one.
    const existing = await this.integrations.listConnections(slug, 'aws');
    const connectionId = existing.connections.length === 0 ? DEFAULT_CONNECTION_ID : slugifyConnectionId(body.label);

    const result = await this.integrations.configure(slug, 'aws', config, {
      connectionId,
      label: body.label,
      actorUserId: analyticsActor(req),
    });

    // On success, overwrite the draft with a fresh, unseen external id — never
    // `store.remove()` (M1 fix, research.md R1). On a `configure()` failure
    // (thrown above and never reached here), the draft is left untouched, so
    // the administrator can retry without losing what was already shown.
    await this.awsRoleDraft.start(tenantId);
    return result;
  }

  @Post(':id/health-check')
  @HttpCode(200)
  healthCheck(@Param('slug') slug: string, @Param('id') id: string, @Body() body: HealthCheckBody) {
    return this.integrations.healthCheck(slug, id, body.config ?? {}, body.connectionId);
  }

  /**
   * Persist a provider's config (secrets partitioned away; never returned, and
   * never a database column — FR-032).
   *
   * Feature 046: for a telemetry/cloud provider the credentials are VERIFIED
   * against the provider first, and a set that cannot authenticate is refused
   * with the provider's own message (FR-027). Nothing is written on failure.
   */
  @Post(':id/configure')
  @HttpCode(201)
  configure(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() body: HealthCheckBody,
    @Req() req: SessionRequest,
  ) {
    return this.integrations.configure(slug, id, body.config ?? {}, {
      connectionId: body.connectionId,
      label: body.label,
      actorUserId: analyticsActor(req),
    });
  }

  // ---- feature 046 (FR-021/FR-022/FR-024): several connections per provider ----

  /** The organization's configured connections for one provider. Never a secret value. */
  @Get(':id/connections')
  listConnections(@Param('slug') slug: string, @Param('id') id: string) {
    return this.integrations.listConnections(slug, id);
  }

  /** Add a connection — e.g. a second AWS account. Same validate → verify →
   * store path as `configure`; a connection id is generated from the label when
   * the caller does not supply one. */
  @Post(':id/connections')
  @HttpCode(201)
  addConnection(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() body: HealthCheckBody,
    @Req() req: SessionRequest,
  ) {
    const connectionId = body.connectionId ?? slugifyConnectionId(body.label);
    return this.integrations.configure(slug, id, body.config ?? {}, {
      connectionId,
      label: body.label,
      actorUserId: analyticsActor(req),
    });
  }

  /**
   * Feature 20260818 (research D11): a merge-preserving partial update to a
   * connection's non-secret config — never a whole-config overwrite. See
   * `IntegrationsService.patchConfig`'s own comment for why `configure()`
   * cannot safely serve this (it would drop `installationId`/`orgLogin` for a
   * caller that only wants to update `repoMappings`).
   */
  @Patch(':id/connections/:connectionId/config')
  @HttpCode(200)
  patchConfig(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Param('connectionId') connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.integrations.patchConfig(slug, id, connectionId, body);
  }

  /**
   * FR-024: remove a connection. Its secrets go with it, and reads that named it
   * fail closed afterwards rather than being silently repointed at a different
   * account — the spec calls that the worst outcome available here.
   */
  @Delete(':id/connections/:connectionId')
  @HttpCode(200)
  removeConnection(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Param('connectionId') connectionId: string,
  ) {
    return this.integrations.removeConnection(slug, id, connectionId);
  }
}

/** 604-aws-iam-onboarding: a comma-separated query param → a trimmed, non-empty
 * string array, or `undefined` when the param itself is absent/blank. */
function splitCommaList(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  const items = value
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  return items.length > 0 ? items : undefined;
}

/** A stable, path-safe connection id from a human label. Falls back to a random
 * suffix so two unlabelled connections cannot collide — an id collision would
 * silently overwrite one AWS account's configuration with another's. */
function slugifyConnectionId(label: string | undefined): string {
  const base = (label ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `conn-${Math.random().toString(36).slice(2, 10)}`;
}
