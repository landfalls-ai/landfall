// room-context.controller.ts — the room-scope routes (feature 20260921-101054,
// `contracts/http.md`): `GET …/context/sources` for the roster strip. The
// `POST …/context/attachments` route that validates and appends a
// `context.attached` row lands here in Phase 3 — same guard stack, same
// service, appending through `IncidentsService.appendEvent`.
//
// Member-gated on the organization, like every other incident-scoped read
// (`governance-settings.controller.ts`'s pattern, member instead of admin);
// audited by the global AuditInterceptor.
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { RoomContextService, type RoomSources } from './room-context.service';

@Controller('o/:slug/incidents/:incidentId/context')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class RoomContextController {
  constructor(private readonly context: RoomContextService) {}

  @Get('sources')
  sources(@Param('slug') slug: string, @Param('incidentId') incidentId: string): Promise<RoomSources> {
    return this.context.sources(slug, incidentId);
  }
}
