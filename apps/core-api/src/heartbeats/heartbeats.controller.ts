// heartbeats.controller.ts — specs/066-tenant-heartbeats (epic #199, story #224). CRUD routes
// under `/o/:slug/heartbeats`. No class-level `@RequirePermission` — each method declares its
// own, per-method (research.md R4), matching `maintenance-windows.controller.ts`'s convention:
// `member` for reads, `admin` for writes (spec.md FR-004 only gates register/update/delete).
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  HeartbeatCreateSchema,
  HeartbeatUpdateSchema,
  type HeartbeatCreate,
  type HeartbeatUpdate,
  type HeartbeatView,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { HeartbeatsService } from './heartbeats.service';

@Controller('o/:slug/heartbeats')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class HeartbeatsController {
  constructor(private readonly heartbeats: HeartbeatsService) {}

  /** FR-001/US1 Scenario 1 — every heartbeat for the org, including its `lastSeenAt`. */
  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  list(@Param('slug') slug: string): Promise<HeartbeatView[]> {
    return this.heartbeats.list(slug);
  }

  @Get(':name')
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  findOne(@Param('slug') slug: string, @Param('name') name: string): Promise<HeartbeatView> {
    return this.heartbeats.findOne(slug, name);
  }

  @Post()
  @HttpCode(201)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  create(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(HeartbeatCreateSchema)) body: HeartbeatCreate,
    @Req() req: SessionRequest,
  ): Promise<HeartbeatView> {
    return this.heartbeats.create(slug, req.user!.sub, body);
  }

  @Patch(':name')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  update(
    @Param('slug') slug: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(HeartbeatUpdateSchema)) body: HeartbeatUpdate,
    @Req() req: SessionRequest,
  ): Promise<HeartbeatView> {
    return this.heartbeats.update(slug, name, req.user!.sub, body);
  }

  @Delete(':name')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async remove(@Param('slug') slug: string, @Param('name') name: string, @Req() req: SessionRequest): Promise<void> {
    await this.heartbeats.remove(slug, name, req.user!.sub);
  }
}
