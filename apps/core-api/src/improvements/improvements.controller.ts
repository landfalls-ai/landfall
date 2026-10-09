// improvements.controller.ts: contracts/rest.md section 4
// (specs/20261002-second-brain-learning-cycle, FR-023). The Improvements list
// of the second brain: what the learning reviews recommended, and what the
// team has done about each.
//
// Member-gated for both routes, deliberately: an improvement is the team's
// own to-do list, and anyone taking part in incidents marks one done, gives
// it an owner or links it to their tracker (spec.md Assumptions: "Retiring is
// for administrators; improvements are editable by members"). The same guard
// chain as the memory controllers.
//
// There is no route that carries an improvement out, and there must not be
// one: Landfall tracks, a person acts (Constitution V).
import { Body, Controller, Get, NotFoundException, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService } from '@landfall/persistence';
import { ImprovementStatusFilterSchema, PatchImprovementSchema, type Improvement, type PatchImprovement } from '@landfall/contracts';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { isUuid } from '../common/is-uuid';
import { resolveActorDisplayName } from '../org-memory/org-memory-admin.controller';
import { ImprovementsService } from './improvements.service';

@Controller('o/:slug/improvements')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class ImprovementsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly improvements: ImprovementsService,
  ) {}

  /** GET /o/:slug/improvements?status=open|done|dismissed|all (default open).
   * An unknown status reads as the default rather than as an error: the
   * filter narrows a list, it does not authorize anything. */
  @Get()
  async list(@OrgTenantId() tenantId: string, @Query('status') status?: string): Promise<{ improvements: Improvement[] }> {
    const parsed = ImprovementStatusFilterSchema.safeParse(status ?? 'open');
    return { improvements: await this.improvements.list(tenantId, parsed.success ? parsed.data : 'open') };
  }

  /** PATCH /o/:slug/improvements/:id: status, owner, priority, link. Who
   * changed the status is recorded by display name, resolved the same way an
   * admin's hand-written memory entry is attributed. */
  @Patch(':id')
  async patch(
    @OrgTenantId() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PatchImprovementSchema)) body: PatchImprovement,
    @Req() req: SessionRequest,
  ): Promise<{ improvement: Improvement }> {
    if (!isUuid(id)) throw new NotFoundException();
    const actorName = await resolveActorDisplayName(this.prisma, req.user!.sub, req.user!.issuer);
    const improvement = await this.improvements.patch(tenantId, id, body, actorName);
    if (!improvement) throw new NotFoundException();
    return { improvement };
  }
}
