import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import type { AuditLogEntry, AuditLogPage } from '@landfall/contracts';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { AuditQueryService, type AuditQueryFilter } from './audit-query.service';
import { toCsv } from './audit-csv';

/**
 * Tenant audit-log endpoints (US9/T082; feature 20260904-091743 adds the paged
 * view and the export). Guarded by the native session; owner/admin
 * authorization and tenant scoping are enforced in {@link AuditQueryService}
 * against the RESOLVED user id (the session subject is not the `User.id` for a
 * Keycloak-issued session; `MeController.listOrganizations` resolves the same way).
 */
@Controller()
export class AuditController {
  constructor(
    private readonly audit: AuditQueryService,
    private readonly me: MeService,
  ) {}

  /**
   * Without `limit`/`cursor`: the original bare array, oldest first (existing
   * callers). With either: `{ items, nextCursor }`, newest first, with display
   * names for human actors.
   */
  @Get('o/:slug/audit')
  @UseGuards(SessionAuthGuard)
  async list(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('incidentId') incidentId?: string,
    @Query('outcome') outcome?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
    @Query('routine') routine?: string,
  ): Promise<AuditLogEntry[] | AuditLogPage> {
    const userId = await this.resolve(req);
    const filter = this.filter({ actorId, actorType, incidentId, outcome, from, to, routine });
    if (limit === undefined && cursor === undefined) {
      return this.audit.query(userId, slug, filter);
    }
    const parsedLimit = limit === undefined ? undefined : Number(limit);
    if (parsedLimit !== undefined && (!Number.isInteger(parsedLimit) || parsedLimit < 1)) {
      throw new BadRequestException('limit must be a positive integer');
    }
    return this.audit.queryPage(userId, slug, filter, { limit: parsedLimit, cursor: cursor || undefined });
  }

  /** CSV or JSON, newest first, capped; the export itself is recorded. */
  @Get('o/:slug/audit/export')
  @UseGuards(SessionAuthGuard)
  async exportFile(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
    @Res({ passthrough: true }) response: ServerResponse,
    @Query('format') format?: string,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('incidentId') incidentId?: string,
    @Query('outcome') outcome?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('routine') routine?: string,
  ): Promise<string> {
    const fmt = format === 'json' ? 'json' : format === 'csv' || format === undefined ? 'csv' : null;
    if (!fmt) throw new BadRequestException('format must be csv or json');
    const userId = await this.resolve(req);
    const { rows, capped } = await this.audit.exportRows(userId, slug, this.filter({ actorId, actorType, incidentId, outcome, from, to, routine }), fmt);
    const date = new Date().toISOString().slice(0, 10);
    response.setHeader('Content-Type', fmt === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="audit-${slug}-${date}.${fmt}"`);
    if (capped) response.setHeader('X-Landfall-Export-Capped', 'true');
    return fmt === 'csv' ? toCsv(rows) : JSON.stringify(rows);
  }

  private async resolve(req: SessionRequest): Promise<string> {
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (!userId) throw new NotFoundException('User not found');
    return userId;
  }

  private filter(q: {
    actorId?: string;
    actorType?: string;
    incidentId?: string;
    outcome?: string;
    from?: string;
    to?: string;
    routine?: string;
  }): AuditQueryFilter {
    if (q.outcome !== undefined && q.outcome !== '' && q.outcome !== 'allowed' && q.outcome !== 'denied') {
      throw new BadRequestException('outcome must be allowed or denied');
    }
    // specs/20261018-ui-overhaul (R7): optional; absent keeps every row, as before.
    if (q.routine !== undefined && q.routine !== '' && q.routine !== 'hide') {
      throw new BadRequestException('routine must be hide');
    }
    return {
      actorId: q.actorId || undefined,
      actorType: q.actorType || undefined,
      incidentId: q.incidentId || undefined,
      outcome: q.outcome === 'allowed' || q.outcome === 'denied' ? q.outcome : undefined,
      routine: q.routine === 'hide' ? 'hide' : undefined,
      from: this.audit.parseDate(q.from || undefined, 'from'),
      to: this.audit.parseDate(q.to || undefined, 'to'),
    };
  }
}
