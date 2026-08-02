import {
  BadRequestException,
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
  ListIncidentsQuerySchema,
  type AppendEvent,
  type IncidentState,
  type ListIncidentsQuery,
  type TimelineEvent,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { decodeCursor } from './incident-cursor';
import { IncidentsService, type IncidentView } from './incidents.service';

const DEFAULT_PAGE_SIZE = 50;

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

  /**
   * List the tenant's incidents, keyset-paginated by `number` descending
   * (feature 047/#122; 019c explorer). `?limit` (default 50, max 200) and
   * `?cursor` (opaque, as returned in a previous response's `nextCursor`) are
   * both malformed-input-rejecting (400), never silently substituted or
   * falling back to page one.
   */
  @Get()
  async list(
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(ListIncidentsQuerySchema)) query: ListIncidentsQuery,
  ): Promise<{ items: IncidentView[]; nextCursor: string | null }> {
    const cursorNumber = query.cursor === undefined ? undefined : decodeCursorOr400(query.cursor);
    return this.incidents.listIncidents(slug, {
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursorNumber,
    });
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

/**
 * Decodes a listing cursor as a 400, never a silent fallback to page one
 * (FR-019) — a paging client that mis-encodes a cursor would otherwise loop
 * over page one forever, and the loop is far harder to diagnose than the 400
 * that prevents it.
 */
function decodeCursorOr400(raw: string): number {
  try {
    return decodeCursor(raw);
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
}
