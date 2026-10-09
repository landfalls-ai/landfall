// suppressed-triggers.controller.ts — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230). Two read-only summary/history routes, split from
// `maintenance-windows.controller.ts`'s CRUD (plan.md's route-ownership nit fix).
//
// `/active` is member-gated (US3 — a non-admin responder needs to see what's covered).
// `/suppressed` is admin-gated (S3, senior design review — FR-007/SC-003 say, literally,
// "retrievable by an administrator"; an earlier draft put this at member, disagreeing with
// spec.md's own wording).
import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { ActiveWindowsResponse, SuppressedTriggersPage } from '@landfall/contracts';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MaintenanceWindowsService } from './maintenance-windows.service';

@Controller('o/:slug/maintenance-windows')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class SuppressedTriggersController {
  constructor(private readonly windows: MaintenanceWindowsService) {}

  /** FR-009/US3 — every currently-active window, minimal shape, for the dashboard banner. */
  @Get('active')
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async active(@Param('slug') slug: string): Promise<ActiveWindowsResponse> {
    return { windows: await this.windows.listActive(slug) };
  }

  /** FR-007/SC-003 — admin-only (S3). Keyset-paginated like `IncidentsController.list`/
   * `AuditQueryService.queryPage`. */
  @Get('suppressed')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async suppressed(
    @Param('slug') slug: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<SuppressedTriggersPage> {
    const limit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : undefined;
    if (limitRaw !== undefined && (!Number.isFinite(limit) || limit! < 1)) {
      throw new BadRequestException('Invalid limit');
    }
    return this.windows.listSuppressed(slug, { limit, cursor });
  }
}
