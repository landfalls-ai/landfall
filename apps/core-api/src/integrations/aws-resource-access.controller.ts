// aws-resource-access.controller.ts — 604-aws-iam-onboarding (Story 5 / issue
// #609, contracts/aws-resource-access-diagnostic.md).
//
// Deliberately a SEPARATE controller/module from `IntegrationsController`/
// `IntegrationsModule` — see `aws-resource-access.module.ts`'s header for why:
// `AwsResourceAccessService` needs `TenantPluginRegistry`, whose owning module
// (`TenantSignalsModule`) already imports `IntegrationsModule`; importing it
// back INTO `IntegrationsModule` would close the exact
// `IntegrationsModule` <-> `SignalsModule`/`TenantSignalsModule` cycle that
// module's own header documents (and that `architecture.module.ts` already
// worked around the identical way, for the identical reason).
import { Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsService } from './integrations.service';
import { AwsResourceAccessService, type ResourceAccessCheckResult } from './aws-resource-access.service';

@Controller('o/:slug/integrations/aws/connections')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class AwsResourceAccessController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly resourceAccess: AwsResourceAccessService,
  ) {}

  /**
   * Story 5 (FR-022..FR-026): an on-demand, additive check of whether an
   * already-authenticated role-mode AWS connection's policy actually reaches
   * CloudWatch metrics and CloudWatch logs. Never gates the connection's own
   * authentication status (FR-025) and never runs automatically.
   */
  @Post(':connectionId/resource-access-check')
  @HttpCode(200)
  async check(
    @Param('slug') slug: string,
    @Param('connectionId') connectionId: string,
  ): Promise<ResourceAccessCheckResult> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    return this.resourceAccess.check(tenantId, connectionId);
  }
}
