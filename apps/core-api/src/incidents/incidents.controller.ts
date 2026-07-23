import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  AppendEventSchema,
  type AppendEvent,
  type IncidentState,
  type TimelineEvent,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { IncidentsService, type IncidentView } from './incidents.service';

/**
 * Incident event-backbone endpoints (US7, T072).
 *
 * Two guards run in order: {@link SessionAuthGuard} verifies the native session
 * JWT and attaches `request.user = { sub, email }`; {@link PoliciesGuard} then
 * asks OpenFGA whether `user:<sub>` holds `member` on `organization:<tenantId>`
 * (tenant resolved from the `:slug` param). Any org member may work an incident.
 */
@Controller('o/:slug/incidents')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  /** Create an incident with an empty ordered timeline. */
  @Post()
  @HttpCode(201)
  async create(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<IncidentView> {
    return this.incidents.create(slug, req.user!.sub);
  }

  /** List the tenant's incidents (projected views, newest first) — 019c explorer. */
  @Get()
  async list(@Param('slug') slug: string): Promise<IncidentView[]> {
    return this.incidents.listIncidents(slug);
  }

  /** Append an event to the incident's timeline (optimistic concurrency). */
  @Post(':id/events')
  @HttpCode(201)
  async appendEvent(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AppendEventSchema)) body: AppendEvent,
    @Req() req: SessionRequest,
  ): Promise<TimelineEvent> {
    return this.incidents.appendEvent(slug, id, body, req.user!.sub);
  }

  /**
   * Read the ordered timeline (optionally up to `throughSeq`, for replay, or
   * strictly after `sinceSeq` — the edge bridge's durable-cursor delta reads, 021).
   */
  @Get(':id/events')
  async getTimeline(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query('throughSeq') throughSeq?: string,
    @Query('sinceSeq') sinceSeq?: string,
  ): Promise<TimelineEvent[]> {
    const events = await this.incidents.getTimeline(slug, id, parseThroughSeq(throughSeq));
    const since = parseThroughSeq(sinceSeq);
    return since === undefined ? events : events.filter((e) => (e.seq ?? -1) > since);
  }

  /** Get the projected state (current, or as-of `throughSeq` for replay). */
  @Get(':id/state')
  async getState(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query('throughSeq') throughSeq?: string,
  ): Promise<IncidentState> {
    return this.incidents.getState(slug, id, parseThroughSeq(throughSeq));
  }
}

/** Parses the optional `throughSeq` query string to a non-negative integer. */
function parseThroughSeq(raw?: string): number | undefined {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}
