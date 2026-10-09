// vendor-status.controller.ts — contracts/http-api.md.
//
// Same guard chain as the Architecture Map's own controller (SessionAuthGuard + PoliciesGuard),
// since both are org-config-shaped, `:slug`-scoped surfaces. Class-level default is `member`
// (read-level, US5 scenario 1: the provider catalog stays visible without the entitlement);
// mutating routes override to `admin` at the method level.
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { VendorStatusService, type UpsertSubscriptionInput } from './vendor-status.service';

@Controller('o/:slug/vendor-status')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class VendorStatusController {
  constructor(private readonly service: VendorStatusService) {}

  @Get('providers')
  listProviders(@Param('slug') slug: string) {
    return this.service.listProviders(slug).then((providers) => ({ providers }));
  }

  @Put('providers/:provider')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async upsertProvider(
    @Param('slug') slug: string,
    @Param('provider') provider: string,
    @Body() body: UpsertSubscriptionInput,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.service.upsertSubscription(slug, provider, body, req.user!.sub);
  }

  @Delete('providers/:provider')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async unsubscribe(@Param('slug') slug: string, @Param('provider') provider: string, @Req() req: SessionRequest): Promise<void> {
    await this.service.unsubscribe(slug, provider, req.user!.sub);
  }

  @Get('matches')
  listMatches(@Param('slug') slug: string, @Query('outcome') outcome?: string) {
    return this.service.listMatches(slug, outcome ?? 'notified').then((matches) => ({ matches }));
  }

  /** Admin OR member — declaring an incident is already a normal member action elsewhere in the
   * product (contracts/http-api.md). The class-level `member` default already covers this; no
   * per-route override needed. */
  @Post('matches/:id/declare')
  async declare(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest) {
    return this.service.declare(slug, id, req.user!.sub);
  }
}
