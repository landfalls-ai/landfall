// instructions.controller.ts — `GET/PUT /o/:slug/instructions` and
// `GET …/versions` (specs/20260921-101054-war-room-chat-context, FR-025,
// research.md R9, contracts/http.md). The read is a MEMBER read on purpose: the
// document is what every agent's brief carries, and a member's own agent
// reads it through the frame, so hiding it from the member who runs that
// agent would be theatre. The write and the version list are admin-gated with
// the governance-settings guard stack (OpenFGA `admin` on the organization).
import { Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  InstructionsPutSchema,
  type InstructionsPut,
  type InstructionsView,
  type InstructionsVersionSummary,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { InstructionsService } from './instructions.service';

@Controller('o/:slug/instructions')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class InstructionsController {
  constructor(private readonly instructions: InstructionsService) {}

  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async get(@Param('slug') slug: string): Promise<InstructionsView> {
    const tenantId = await this.instructions.requireTenantId(slug);
    return this.instructions.current(tenantId);
  }

  @Put()
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async put(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(InstructionsPutSchema)) body: InstructionsPut,
    @Req() req: { user?: { sub?: string } },
  ): Promise<InstructionsView> {
    const tenantId = await this.instructions.requireTenantId(slug);
    return this.instructions.save(tenantId, req.user?.sub ?? 'unknown', body);
  }

  @Get('versions')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async versions(@Param('slug') slug: string): Promise<InstructionsVersionSummary[]> {
    const tenantId = await this.instructions.requireTenantId(slug);
    return this.instructions.versions(tenantId);
  }
}
