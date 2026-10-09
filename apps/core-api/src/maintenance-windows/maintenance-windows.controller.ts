// maintenance-windows.controller.ts — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230). CRUD routes under `/o/:slug/maintenance-windows`. No class-level
// `@RequirePermission` — each method declares its own (contracts.md §1's note on why this is safe:
// `PoliciesGuard` resolves via `reflector.getAllAndOverride`, so a method-level decorator already
// overrides any class-level one).
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  MaintenanceWindowCreateSchema,
  MaintenanceWindowUpdateSchema,
  type MaintenanceWindowCreate,
  type MaintenanceWindowUpdate,
  type MaintenanceWindowView,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MaintenanceWindowsService } from './maintenance-windows.service';

@Controller('o/:slug/maintenance-windows')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class MaintenanceWindowsController {
  constructor(private readonly windows: MaintenanceWindowsService) {}

  /** FR-001/US1 AC1/AC3 — every window for the org, including its computed `active` state. */
  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  list(@Param('slug') slug: string): Promise<MaintenanceWindowView[]> {
    return this.windows.list(slug);
  }

  @Post()
  @HttpCode(201)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  create(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(MaintenanceWindowCreateSchema)) body: MaintenanceWindowCreate,
    @Req() req: SessionRequest,
  ): Promise<MaintenanceWindowView> {
    return this.windows.create(slug, req.user!.sub, body);
  }

  @Patch(':id')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  update(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MaintenanceWindowUpdateSchema)) body: MaintenanceWindowUpdate,
    @Req() req: SessionRequest,
  ): Promise<MaintenanceWindowView> {
    return this.windows.update(slug, id, req.user!.sub, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async remove(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest): Promise<void> {
    await this.windows.remove(slug, id, req.user!.sub);
  }
}
