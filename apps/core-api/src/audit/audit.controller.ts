import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { AuditLogEntry } from '@landfall/contracts';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { AuditQueryService } from './audit-query.service';

/**
 * Tenant audit-log query endpoint (US9/T082). Guarded by the native session;
 * owner/admin authorization and tenant scoping are enforced in
 * {@link AuditQueryService}.
 */
@Controller()
export class AuditController {
  constructor(private readonly audit: AuditQueryService) {}

  /**
   * `GET /o/:slug/audit` — the tenant's audit entries, optionally filtered by
   * `actorId`, `actorType`, `incidentId` and an `occurredAt` window
   * (`from`/`to`, ISO-8601). Owner/admin only; never returns another
   * tenant's entries.
   *
   * `actorType`/`incidentId` (feature 20260823-105523, SC-002) exist so a
   * reviewer can find "every agent-initiated proxied call for this
   * incident" without downloading the whole log and filtering client-side.
   */
  @Get('o/:slug/audit')
  @UseGuards(SessionAuthGuard)
  async list(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('incidentId') incidentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<AuditLogEntry[]> {
    return this.audit.query(req.user!.sub, slug, {
      actorId: actorId || undefined,
      actorType: actorType || undefined,
      incidentId: incidentId || undefined,
      from: this.audit.parseDate(from, 'from'),
      to: this.audit.parseDate(to, 'to'),
    });
  }
}
