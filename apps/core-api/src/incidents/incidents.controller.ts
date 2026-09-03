import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Logger,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  AppendEventSchema,
  isHumanOnlyEventType,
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
import {
  agentVisible,
  shadowExclusions,
  type SeqRow,
  type ViewerRef,
} from '../vetting/context-filter';
import { logShadowExclusions } from '../vetting/shadow-report';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { ContextPullService, channelFromHeaders } from '../edge/context-pull.service';
import { EdgeService } from '../edge/edge.service';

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
  private readonly logger = new Logger(IncidentsController.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly gate: AdmissionGateService,
    // Main-Context Governance (FR-014, T038): the pull recorder and the grant
    // check live in EdgeModule, and EdgeModule imports THIS module — so neither
    // `ContextPullService` nor `EdgeService` can be a constructor dependency
    // without closing a module cycle (the same reason `AdmissionGateService`
    // is provided directly rather than imported, see incidents.module.ts). They
    // are resolved lazily through `ModuleRef` at request time instead, and a
    // container that has no EdgeModule (a test module) simply records nothing.
    private readonly moduleRef: ModuleRef,
  ) {}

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
    // Feature 20260817-095429: resolution / pin / applied-externally are human
    // decisions. An edge- or guest-scoped principal (feature 021/024 share
    // ticket) reaches this route for its own incident, so "no MCP tool exposes
    // it" is not enough — refuse the human-only types here, default-deny.
    if (req.user?.edge && isHumanOnlyEventType(body.type)) {
      throw new ForbiddenException('human-only event type');
    }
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
    @Req() req: SessionRequest,
    @Query('throughSeq') throughSeq?: string,
    @Query('sinceSeq') sinceSeq?: string,
    @Query('agentInstanceId') agentInstanceId?: string,
  ): Promise<TimelineEvent[]> {
    const events = await this.incidents.getTimeline(slug, id, parseThroughSeq(throughSeq));
    const visible = await this.visibleTo(req.user, slug, events, id);
    const since = parseThroughSeq(sinceSeq);
    const served = since === undefined ? visible : visible.filter((e) => (e.seq ?? -1) > since);
    await this.recordPull(req, slug, id, agentInstanceId, events);
    return served;
  }

  /**
   * Main-Context Governance (FR-014, research.md R4 "Attribution per route"):
   * an EDGE principal that names a verified `agentInstanceId` is an agent
   * receiving the main context, and records a pull with `route: 'events'`.
   * Absent the query it is a human read (a guest's browser session is
   * byte-identical to an agent's — `participant-actor.service.ts`) and records
   * nothing; a web session NEVER records, whatever it sends. Best-effort: a
   * refused grant or a failed append is logged, and the read is unaffected.
   */
  private async recordPull(
    req: SessionRequest,
    slug: string,
    incidentId: string,
    agentInstanceId: string | undefined,
    events: TimelineEvent[],
  ): Promise<void> {
    const user = req.user;
    const instance = typeof agentInstanceId === 'string' ? agentInstanceId.trim() : '';
    if (!user?.edge || !instance) return;
    try {
      const pulls = this.moduleRef.get(ContextPullService, { strict: false });
      const edge = this.moduleRef.get(EdgeService, { strict: false });
      const [actor, gate, tenantId] = await Promise.all([
        edge.resolveAgentActor(slug, incidentId, user.sub, instance),
        this.gate.effectiveGate(slug),
        this.incidents.resolveTenantId(slug),
      ]);
      const headSeq = events.reduce((max, e) => (typeof e.seq === 'number' && e.seq > max ? e.seq : max), -1);
      await pulls.record({
        tenantId,
        incidentId,
        actor,
        route: 'events',
        headSeq,
        channel: channelFromHeaders(req.headers),
        timeline: events,
        gateEnabled: gate.gateEnabled,
      });
    } catch (e) {
      this.logger.warn(`governance.pull (events) skipped incident=${incidentId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * THE THIRD agent-context assembly boundary (feature 029 SC-001, feature 034
   * SC-001) — and the one that was missing.
   *
   * `diagnosis.service.ts` and `chat-reaction.service.ts` filter the timeline
   * before it reaches the two central agents. The edge bridge's `get_brief` /
   * `get_updates` / `read_timeline` all read THIS endpoint, raw, so content the
   * room had voted wrong still flowed into an edge Claude Code session.
   *
   * Keyed on the PRINCIPAL, not on the route: an edge/guest-scoped token
   * (`EdgeScope`, features 021/024) gets the filtered projection; a web session
   * keeps the raw view byte-identical, because the war-room UI renders the
   * quarantine badges and needs the rows to render them on.
   *
   * Same chokepoint as every other agent-facing read: `agentVisible` (bookkeeping,
   * then quarantine, then admission, in that order). The viewer is
   * the human who owns this edge session, so their own staged claims survive
   * (marked `staged`), mirroring the diagnosis-view ownership rule. Filtering
   * runs over the FULL timeline before any `sinceSeq` slice, because both
   * projections are folds over the whole stream.
   */
  private async visibleTo(
    user: SessionRequest['user'],
    slug: string,
    events: TimelineEvent[],
    incidentId = '',
  ): Promise<TimelineEvent[]> {
    if (!user?.edge) return events;

    const gate = await this.gate
      .effectiveGate(slug)
      .catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    const viewer: ViewerRef = { humanActorId: user.sub, kind: 'agent' };
    const filterOpts = {
      ...('policy' in gate ? { policy: gate.policy } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt
        ? { gateEnabledAt: gate.gateEnabledAt }
        : {}),
      now: new Date().toISOString(),
    };
    const timeline = events as unknown as SeqRow[];
    const rows = agentVisible(timeline, viewer, filterOpts);
    // #253 — shadow mode reports what an enforcing gate would have withheld from
    // this edge agent's read, and withholds nothing. No-op unless the tenant is
    // in shadow.
    logShadowExclusions(
      this.logger,
      { slug, incidentId, boundary: 'edge-timeline', viewerKind: 'agent' },
      shadowExclusions(timeline, viewer, { ...filterOpts, shadow: 'mode' in gate && gate.mode === 'shadow' }),
    );
    return rows as unknown as TimelineEvent[];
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
