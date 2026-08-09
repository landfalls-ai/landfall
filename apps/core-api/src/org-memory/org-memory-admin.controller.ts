// org-memory-admin.controller.ts — Story 6: an org admin can view every
// current entry (including conflicted/downgraded — FR-012, Story 6 scenario
// 4), correct one (also resolves a conflict back to `active`), or delete one.
// Admin-gated exactly like every other admin-only mutation surface in this
// platform (contracts/admin-api.md) — no new permission tier (R11).
import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, UseGuards, Req } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { resolveTenantIdBySlug, PrismaService } from '@landfall/persistence';
import { CorrectMemoryEntrySchema, type CorrectMemoryEntry } from '@landfall/contracts';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { OrgMemoryReadService } from './org-memory-read.service';
import { OrgMemoryRepository } from './org-memory.repository';

@Controller('o/:slug/memory')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class OrgMemoryAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: OrgMemoryReadService,
    private readonly repo: OrgMemoryRepository,
  ) {}

  /** GET /o/:slug/memory — every entry, any status (FR-012, Story 6 scenario 4). */
  @Get()
  async list(@Param('slug') slug: string) {
    const tenantId = await this.resolveTenantId(slug);
    const entries = await this.read.listAllForAdmin(tenantId);
    return { entries };
  }

  /** PATCH /o/:slug/memory/:entryId — correct; also resolves a conflict. */
  @Patch(':entryId')
  async correct(
    @Param('slug') slug: string,
    @Param('entryId') entryId: string,
    @Body(new ZodValidationPipe(CorrectMemoryEntrySchema)) body: CorrectMemoryEntry,
    @Req() req: SessionRequest,
  ) {
    const tenantId = await this.resolveTenantId(slug);
    return this.repo.correct(tenantId, entryId, req.user!.sub, body);
  }

  /** DELETE /o/:slug/memory/:entryId — event-sourced; row retained, excluded
   * from every retrieval path from this point on (FR-014). */
  @Delete(':entryId')
  @HttpCode(204)
  async remove(@Param('slug') slug: string, @Param('entryId') entryId: string, @Req() req: SessionRequest): Promise<void> {
    const tenantId = await this.resolveTenantId(slug);
    await this.repo.delete(tenantId, entryId, req.user!.sub);
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
    return id;
  }
}
