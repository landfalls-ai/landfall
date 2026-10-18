// postmortems.controller.ts — specs/20260911-153730-org-signin-dashboard
// (contracts/core-api-endpoints.md §3).
import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { ListPostmortemsQuerySchema, type ListPostmortemsQuery } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { decodeCursor } from '../incidents/incident-cursor';
import { PostmortemsService, type PostmortemSummary } from './postmortems.service';

const DEFAULT_PAGE_SIZE = 50;

/**
 * Org-wide postmortems list (research.md R5a). Same guard stack as
 * `IncidentsController`: any org member may read. A guest `/j/<code>`
 * edge-ticket is refused before OpenFGA is even reached, by
 * `SessionAuthGuard`'s own incidentId-param check (research.md R5's
 * authorization note) — this route carries no `incidentId` param.
 */
@Controller('o/:slug/postmortems')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class PostmortemsController {
  constructor(private readonly postmortems: PostmortemsService) {}

  @Get()
  async list(
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(ListPostmortemsQuerySchema)) query: ListPostmortemsQuery,
  ): Promise<{ items: PostmortemSummary[]; nextCursor: string | null }> {
    const cursorNumber = query.cursor === undefined ? undefined : decodeCursorOr400(query.cursor);
    return this.postmortems.listPostmortems(slug, {
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursorNumber,
    });
  }
}

/** Same "malformed cursor is a client error" discipline as
 * `IncidentsController`'s own `decodeCursorOr400`. */
function decodeCursorOr400(raw: string): number {
  try {
    return decodeCursor(raw);
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
}
