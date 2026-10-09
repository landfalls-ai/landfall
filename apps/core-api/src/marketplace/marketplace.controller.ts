// marketplace.controller.ts, 20260906-204144-data-source-sdk (US5, T065;
// contracts/platform-api.md "Marketplace"). Members may read the listing; install and
// uninstall are admin writes (`RequirePermission('admin')` on the method wins over the
// class-level `member`, the `getAllAndOverride` rule `PoliciesGuard` applies). The web tab
// (`apps/web/src/api/marketplace.ts`) calls exactly these three routes.
import { Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { InstallResult, MarketplaceListingsResponse } from '@landfall/contracts';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MarketplaceService } from './marketplace.service';

@Controller('o/:slug/marketplace')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class MarketplaceController {
  constructor(private readonly marketplace: MarketplaceService) {}

  @Get()
  list(@Param('slug') slug: string): Promise<MarketplaceListingsResponse> {
    return this.marketplace.list(slug);
  }

  @Post(':id/install')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  install(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest): Promise<InstallResult> {
    return this.marketplace.install(slug, id, req.user?.sub ?? 'unknown');
  }

  @Post(':id/uninstall')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  uninstall(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest): Promise<InstallResult> {
    return this.marketplace.uninstall(slug, id, req.user?.sub ?? 'unknown');
  }
}
