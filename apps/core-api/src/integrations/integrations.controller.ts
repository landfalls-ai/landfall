// integrations.controller.ts — the Integrations REST surface (feature 018b). Org
// admins list providers and run a provider health check with wizard-entered config;
// the UI shows connected ✓ (approve) / failed ✗ (deny). Real APIs are only reached
// with the user's own config at request time — never by the autopilot.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { IntegrationsService } from './integrations.service';
import { AwsOnboardingInfoService, type AwsOnboardingInfo } from './aws-onboarding-info.service';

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

@Controller('o/:slug/integrations')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly awsOnboarding: AwsOnboardingInfoService,
  ) {}

  @Get()
  list(@Param('slug') slug: string, @Query('capability') capability?: string) {
    return this.integrations.listProviders(slug, capability);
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
