// incident-reader.ts — the read facade the connector dispatches through
// (feature 042, absorbing 030). It implements `@landfall/mcp-gateway`'s
// `IncidentReader` over the platform's EXISTING tenant-isolated read surfaces,
// so a manager sees the SAME authoritative, event-sourced state the war room
// sees. There is no parallel data path and no copy of incident data (FR-043).
//
// ── Three things that changed from feature 030 ──────────────────────────────
//
// 1. ONE BOUNDED TIMELINE READ PER REQUEST (research D16.3). 030's `status()`
//    read the timeline and then the state (which reads it again), and
//    `summary()` and `sharedContext()` each read it unbounded a third and
//    fourth time. Here the timeline is read ONCE, bounded, and every projection
//    — claims, quarantine, remediation tracks, activity, on-call — is folded
//    over that one array.
//
// 2. NO RAW IDENTIFIER LEAVES THIS FILE (research D16.1). Every returned shape
//    names an incident by `{organization} {number}`. The raw id survives only in
//    `ResolvedIncident`, which the dispatcher holds and never serializes.
//
// 3. RESOLUTION IS A TARGETED, INDEXED LOOKUP (research D16.2), not the
//    whole-tenant `incident.findMany` 030 ran on every single request.
//
// TENANT ISOLATION: every query runs under `withTenant` RLS **and** carries an
// EXPLICIT `tenantId` filter. That is not belt-and-braces here — `dev`'s
// DATABASE_URL is a Postgres superuser and Postgres exempts superusers from RLS,
// so on the only environment this feature is verified against the explicit
// filter is the ONLY isolation there is (research D16.4, specs/OPEN-WORK.md).

import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService, orgByTenantId, withTenant } from '@landfall/persistence';
import { syntheticIncidentIds } from '../incidents/incident-events';
import {
  projectActivitySummary,
  projectPresence,
  type EdgeTimelineEvent,
} from '@landfall/edge-consolidation';
import { projectAttention, projectGovernance, projectVetting, projectClaims, type VettingEvent } from '@landfall/vetting';
import { projectTracks } from '@landfall/dual-track';
import { dueHandoffWarning, joinStates, projectRoster, projectScheduleResolution, type OnCallResponder } from '@landfall/oncall';
import type { TimelineEvent as TimelineEventDto } from '@landfall/contracts';
import {
  BRAIN_FOLDERS,
  BRAIN_INDEX_PREVIEW,
  BRAIN_LINKS_MAX,
  BRAIN_LISTING_MAX_BYTES,
  BRAIN_ROW_TITLE_CHARS,
  buildManagerBrief,
  buildBusinessStatusView,
  pendingDecisionsNote,
  type AcknowledgementView,
  type BrainChangesView,
  type BrainFolderView,
  type BrainIndexRequest,
  type BrainIndexView,
  type BrainPageMiss,
  type BrainPageRow,
  type BrainPageView,
  type BrainReadWindow,
  type BrainSearchView,
  type BriefCoverage,
  type BriefOnCallSchedule,
  type BusinessImpactInput,
  type ClaimLike,
  type ClosedCandidateRow,
  type ClosedIncidentListView,
  type ClosedListRequest,
  type ClosureEvent,
  type ContextEvent,
  type IncidentCandidate,
  type IncidentLifecycle,
  type IncidentQuery,
  type IncidentReader,
  type IncidentStatusView,
  type IncidentCanvasView,
  type InvestigationSummaryView,
  type ManagerBriefView,
  type BusinessStatusConnectorView,
  type MemoryMatchView,
  type MemoryOverviewView,
  type MemoryTopicView,
  type OngoingIncidentView,
  type OpenDecisionsView,
  type OrgMemoryBriefEntry,
  type OwnershipView,
  type ParticipantKind,
  type PendingDecisionView,
  type ProposedFixView,
  type ResolvedIncident,
  type RoomPersonInput,
  type RoomView,
  type SessionScope,
  type SharedContextView,
  type SignalCatalogView,
  type SignalQueryArgs,
  type SignalQueryRefusal,
  type SignalQueryView,
} from '@landfall/mcp-gateway';
import {
  buildClosedList,
  buildRoomView,
  classifyClaims,
  deriveClosures,
  formatElapsed,
  lifecycleOf,
  CLOSED_LIST_LIMIT,
  NOTHING_ON_RECORD_MESSAGE,
} from '@landfall/mcp-gateway';
import { projectWidgets, pinnedWidgetSeqs, needsResolution } from '@landfall/widget-catalog';
import { BusinessImpactService } from '../business-impact/business-impact.service';
import { isBusinessImpactEnabled } from '../business-impact/business-impact-flag';
import { recentChanges, searchVault } from '@landfall/brain-vault';
import { deriveFocus, type FrameEvent } from '@landfall/context-frame';

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** A page title as a listing row carries it: whole, or cut with three dots when very long. */
function clipTitle(title: string): string {
  const chars = Array.from(title);
  return chars.length > BRAIN_ROW_TITLE_CHARS ? `${chars.slice(0, BRAIN_ROW_TITLE_CHARS - 3).join('').trimEnd()}...` : title;
}

/** The most characters of a quoted block `brain_read` repeats under `anchor`. */
const ANCHOR_BLOCK_CHARS = 2_000;

/**
 * Where a link's fragment points on a page. `^ev-5` names a block: the id
 * stands on a line of its own under the quote it closes, so the quote is the
 * run of `>` lines just above it. Anything else names a heading by its text.
 */
function anchorOf(text: string, fragment: string): { id: string; found: boolean; offset?: number; block?: string } {
  const lines = text.split('\n');
  const offsetOf = (index: number): number => lines.slice(0, index).reduce((n, line) => n + line.length + 1, 0);
  if (fragment.startsWith('^')) {
    const at = lines.indexOf(fragment);
    if (at < 0) return { id: fragment, found: false };
    let last = at - 1;
    while (last >= 0 && lines[last].trim() === '') last -= 1;
    let first = last;
    while (first > 0 && lines[first - 1].startsWith('>')) first -= 1;
    if (last < 0 || !lines[last].startsWith('>')) return { id: fragment, found: true, offset: offsetOf(at) };
    const block = lines.slice(first, last + 1).join('\n');
    return { id: fragment, found: true, offset: offsetOf(first), block: block.length > ANCHOR_BLOCK_CHARS ? `${block.slice(0, ANCHOR_BLOCK_CHARS - 3)}...` : block };
  }
  const wanted = fragment.trim().toLowerCase();
  const at = lines.findIndex((line) => /^#{1,6}\s/.test(line) && line.replace(/^#{1,6}\s+/, '').trim().toLowerCase() === wanted);
  return at < 0 ? { id: fragment, found: false } : { id: fragment, found: true, offset: offsetOf(at) };
}
import { DashboardsService } from '../dashboards/dashboards.service';
import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionService } from '../vetting/admission.service';
import { agentVisible, excludeBookkeeping, type SeqRow } from '../vetting/context-filter';
import { ContextPullService } from '../edge/context-pull.service';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';
import { OrgMemoryReadService } from '../org-memory/org-memory-read.service';
import { MemoryVaultService, pageOf } from '../org-memory/memory-vault.service';
import { toIncidentDisplayIds } from '../org-memory/display-ids';
import { SignalsService, catalogServes } from '../signals/signals.service';
import { listableProposal } from '../diagnosis/beacon-suggestions';

/** The bounded timeline window one request may consider (FR-026). */
export const TIMELINE_WINDOW = 500;
/** The recent-context window `read_shared_context` returns. */
export const CONTEXT_WINDOW = 50;
/** Upper bound on rows a reference lookup may return. */
export const LOOKUP_LIMIT = 25;
/** Candidate rows `listClosed` may consider before the pure fold applies the
 * response bound — hitting this take means `moreBeyondBound`, honestly. */
export const CLOSED_OVERFETCH = 10 * CLOSED_LIST_LIMIT;

const FINDING_TYPES = new Set(['agent.finding', 'edge.finding']);
const HYPOTHESIS_TYPE = 'agent.hypothesis.raised';
const PROPOSAL_TYPES = new Set(['agent.remediation.proposed', 'edge.action.proposed']);
/**
 * How many cards one MCP App renders. The war-room canvas has no cap because it is a
 * scrolling wall the responder owns; a panel inside somebody else's chat window is not,
 * and every other widget surface in this repository carries a bound. The view reports
 * the true total alongside, so a truncated canvas says so rather than implying it is
 * whole.
 */
const MCP_CANVAS_WIDGETS = 24;

/** The one event this connector ever appends (data-model §9). */
export const ACK_EVENT_TYPE = 'incident.manager.acknowledged';

@Injectable()
export class McpIncidentReader implements IncidentReader {
  private readonly logger = new Logger(McpIncidentReader.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly admission: AdmissionService,
    private readonly orgMemory: OrgMemoryReadService,
    // Feature 20260904-095747 (D8): `ContextPullService` lives in `EdgeModule`
    // and is not exported; it is resolved lazily the way
    // `incidents.controller.ts` resolves its edge-side collaborators.
    private readonly moduleRef: ModuleRef,
    // 20260906-204144-data-source-sdk (T027): the SAME audited, tenant-scoped
    // signals facade the war room and every edge agent read through. Exported
    // by `SignalsModule`, which `McpGatewayModule` now imports.
    private readonly signals: SignalsService,
    // specs/20261002-second-brain-vault: the second brain rendered as a vault.
    // Exported by `OrgMemoryModule`, which this module already imports. The
    // same service the Wiki view and the download read, asked here for the
    // rendering with internal ids omitted.
    private readonly vault: MemoryVaultService,
  ) {}

  /**
   * Feature 20260904-095747 (D8, FR-023): a brief or shared-context read by
   * the hosted connector DELIVERS the main context to an agent, so it is a
   * pull — recorded exactly like the CLI's frame reads, deduped by
   * main-context change inside `ContextPullService`. Never throws into the
   * read: bookkeeping must not fail a read (the service's own rule).
   */
  private async recordConnectorPull(
    scope: SessionScope,
    incident: ResolvedIncident,
    events: TimelineEventDto[],
    gateEnabled: boolean,
  ): Promise<void> {
    try {
      const pulls = this.moduleRef.get(ContextPullService, { strict: false });
      const headSeq = events.length ? (events[events.length - 1].seq ?? 0) : 0;
      await pulls.record({
        tenantId: scope.tenantId,
        incidentId: incident.incidentId,
        actor: { humanActorId: scope.sub, agentInstanceId: `connector:${scope.grantId}`, displayName: scope.displayName, kind: 'agent' },
        route: 'connector',
        headSeq,
        channel: 'connector',
        timeline: events as unknown as { seq?: number; type?: string; payload?: Record<string, unknown> }[],
        gateEnabled,
      });
    } catch (err) {
      this.logger.warn(`connector pull not recorded incident=${incident.incidentId}: ${(err as Error).message}`);
    }
  }

  // -------------------------------------------------------------------------
  // Listing and resolution
  // -------------------------------------------------------------------------

  /**
   * The organization's ongoing incidents. A demo room (the first-run guided demo,
   * or a Demo sandbox run) is NOT one of them: someone asking "what is on fire?"
   * from a phone must never be told a simulated outage is. The one exception is a
   * connection scoped to that very room (a member's agent that joined the demo),
   * which sees its own room, titled as a demo.
   */
  async listOngoing(scope: SessionScope): Promise<OngoingIncidentView[]> {
    const rows = (await this.query(scope, { status: { not: null } }, LOOKUP_LIMIT))
      .filter((r) => lifecycleOf(r.status) === 'ongoing')
      .filter((r) => this.visible(scope, r.id));
    const demo = await this.demoRooms(scope, rows.map((r) => r.id));
    const ownRoom = typeof scope.incidentScope === 'string' ? undefined : scope.incidentScope.incidentId;
    const listed = rows.filter((r) => !demo.has(r.id) || r.id === ownRoom);
    const people = await this.peopleCounts(scope, listed.map((r) => r.id));
    const now = new Date().toISOString();
    return listed.map((r) => ({
      incident: formatIncidentDisplayId(scope.orgName, r.number),
      title: demo.has(r.id) ? `Demo (simulated, not a real incident): ${r.title ?? 'Untitled'}` : (r.title ?? 'Untitled incident'),
      lifecycle: 'ongoing' as const,
      ...(r.severity ? { severity: r.severity } : {}),
      // specs/20261008-150000-edge-components (FR-10): the switchboard shows the
      // status a person set and how many people are in the room.
      ...(r.status ? { status: r.status } : {}),
      ...(people.has(r.id) ? { people: people.get(r.id) } : {}),
      startedAt: r.createdAt.toISOString(),
      elapsed: formatElapsed(r.createdAt.toISOString(), now),
    }));
  }

  /**
   * How many people have acted in each room: distinct human actors on its timeline,
   * the same count the resolved-incident email reports as participants
   * (`incidents.service.ts`). ONE bounded query for the whole list (`distinct` on
   * incident and actor), never one per incident: the switchboard must not become the
   * N+1 burst the 2026-08-24 dashboard fix removed. Best effort: a failed count
   * leaves the field out rather than failing the list. Only counts leave this method.
   */
  private async peopleCounts(scope: SessionScope, incidentIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (incidentIds.length === 0) return out;
    try {
      const rows = await withTenant(this.prisma, scope.tenantId, (tx) =>
        tx.timelineEvent.findMany({
          where: { tenantId: scope.tenantId, incidentId: { in: incidentIds }, actorType: 'human' },
          distinct: ['incidentId', 'actorId'],
          select: { incidentId: true, actorId: true },
        }),
      );
      for (const row of rows) out.set(row.incidentId, (out.get(row.incidentId) ?? 0) + 1);
    } catch (err) {
      this.logger.warn(`mcp list: people counts unavailable: ${(err as Error).message}`);
    }
    return out;
  }

  /**
   * Feature 081 (US1): the organization's PAST investigations. Two bounded
   * queries — candidate rows by closing-status filter, then ONE
   * `timelineEvent.findMany` over those ids for `status.changed` — and a pure
   * fold (`deriveClosures`/`buildClosedList`) does everything else, because
   * Incident has no close-time column and the timeline is the source of truth
   * (research D2). The request arrives pre-validated by the pure parser.
   */
  async listClosed(scope: SessionScope, request: ClosedListRequest): Promise<ClosedIncidentListView> {
    // Free-text status, filtered with the same vocabulary `lifecycleOf` reads.
    const statusFilters: Array<Record<string, unknown>> = [
      { status: { contains: 'closed', mode: 'insensitive' } },
      { status: { contains: 'resolved', mode: 'insensitive' } },
      ...(request.includeArchived
        ? [{ status: { contains: 'archived', mode: 'insensitive' } }]
        : []),
    ];
    const rows = await withTenant(this.prisma, scope.tenantId, (tx) =>
      tx.incident.findMany({
        where: { tenantId: scope.tenantId, OR: statusFilters },
        select: { id: true, number: true, title: true, status: true, severity: true, createdAt: true },
        orderBy: { number: 'desc' },
        take: CLOSED_OVERFETCH,
      }),
    );
    const candidates: ClosedCandidateRow[] = rows
      .filter((r) => this.visible(scope, r.id))
      .map((r) => ({ row: r, lifecycle: lifecycleOf(r.status) }))
      .filter(
        (x): x is { row: (typeof rows)[number]; lifecycle: Exclude<IncidentLifecycle, 'ongoing'> } =>
          x.lifecycle !== 'ongoing',
      )
      .map(({ row, lifecycle }) => ({
        incidentId: row.id,
        displayId: formatIncidentDisplayId(scope.orgName, row.number),
        title: row.title ?? 'Untitled incident',
        lifecycle,
        severity: row.severity,
        startedAt: row.createdAt.toISOString(),
      }));

    const closures =
      candidates.length === 0
        ? new Map<string, never>()
        : deriveClosures(await this.statusChangedEventsOf(scope, candidates.map((c) => c.incidentId)));

    return buildClosedList(candidates, closures, request, rows.length === CLOSED_OVERFETCH);
  }

  /** The ONE events query behind `listClosed` — status.changed only, explicit
   * tenant filter, under RLS, bounded by the candidate set. */
  private async statusChangedEventsOf(
    scope: SessionScope,
    incidentIds: string[],
  ): Promise<ClosureEvent[]> {
    const events = await withTenant(this.prisma, scope.tenantId, (tx) =>
      tx.timelineEvent.findMany({
        where: { tenantId: scope.tenantId, incidentId: { in: incidentIds }, type: 'status.changed' },
        select: { incidentId: true, occurredAt: true, payload: true },
      }),
    );
    return events.map((e) => {
      const p =
        e.payload !== null && typeof e.payload === 'object' && !Array.isArray(e.payload)
          ? (e.payload as Record<string, unknown>)
          : {};
      return {
        incidentId: e.incidentId,
        occurredAt: e.occurredAt ? e.occurredAt.toISOString() : null,
        status: String(p['status'] ?? ''),
        how: String(p['reason'] ?? p['note'] ?? p['summary'] ?? ''),
      };
    });
  }

  /**
   * A TARGETED lookup for one parsed reference. Every branch is an indexed
   * query inside the tenant — `@@unique([tenantId, number])` for a number, a
   * bounded `contains` for a phrase — rather than 030's whole-tenant scan.
   */
  async lookup(scope: SessionScope, query: IncidentQuery): Promise<IncidentCandidate[]> {
    let where: Record<string, unknown>;
    switch (query.kind) {
      case 'number':
      case 'displayId':
        where = { number: query.number };
        break;
      case 'phrase':
        where = { title: { contains: query.phrase, mode: 'insensitive' } };
        break;
      case 'omitted':
        where = {};
        break;
    }
    const rows = await this.query(scope, where, LOOKUP_LIMIT);
    return rows
      .filter((r) => this.visible(scope, r.id))
      .map((r) => ({
        incidentId: r.id,
        ref: {
          displayId: formatIncidentDisplayId(scope.orgName, r.number),
          number: r.number,
          title: r.title ?? 'Untitled incident',
        },
        lifecycle: lifecycleOf(r.status),
      }));
  }

  /**
   * The one query shape. `withTenant` sets the RLS GUC **and** the `where`
   * carries an explicit `tenantId`, because RLS is inert on `dev`.
   */
  private async query(
    scope: SessionScope,
    where: Record<string, unknown>,
    take: number,
  ): Promise<
    Array<{
      id: string;
      number: number;
      title: string | null;
      status: string | null;
      severity: string | null;
      createdAt: Date;
    }>
  > {
    return withTenant(this.prisma, scope.tenantId, (tx) =>
      tx.incident.findMany({
        where: { ...where, tenantId: scope.tenantId },
        select: { id: true, number: true, title: true, status: true, severity: true, createdAt: true },
        orderBy: { number: 'desc' },
        take,
      }),
    );
  }

  /** An incident-scoped connection sees exactly one incident (FR-033). */
  /** Which of these incidents are demo rooms: the one shared predicate, one bounded read. Fails closed to "none are" only on an empty list. */
  private async demoRooms(scope: SessionScope, incidentIds: string[]): Promise<Set<string>> {
    if (incidentIds.length === 0) return new Set();
    return withTenant(this.prisma, scope.tenantId, (tx) => syntheticIncidentIds(tx, scope.tenantId, incidentIds));
  }

  private visible(scope: SessionScope, incidentId: string): boolean {
    return typeof scope.incidentScope === 'string' || scope.incidentScope.incidentId === incidentId;
  }

  // -------------------------------------------------------------------------
  // Per-incident reads — each takes ONE bounded timeline read
  // -------------------------------------------------------------------------


  /**
   * The incident's canvas: the same cards the war room renders
   * (feature 20260921-160000, for the MCP App).
   *
   * **The fold alone is not enough, and getting this wrong renders empty charts.**
   * A query-backed widget carries no data on the timeline at all — the timeline holds
   * its module and its provenance, and the data is re-executed on demand. So this
   * derives the widget id set from the fold and then DELEGATES execution to the same
   * batch the war-room canvas uses.
   *
   * That delegation is also what keeps the product's per-viewer guarantee intact.
   * The batch resolves each widget through the credential wall as the caller, so a
   * responder who is not entitled to a source sees exactly what they would see in the
   * war room. Serving the timeline's last-written data instead would have been a
   * security regression dressed up as a simplification.
   *
   * Pins are folded too: a canvas that ignored them would be a different canvas from
   * the one the war room shows, which would quietly contradict this feature's own
   * promise to show the same cards.
   */
  /** Lazily, through the module ref, exactly as this reader resolves its other
   *  cross-module collaborator — the dashboards module is not a constructor
   *  dependency of the connector and must not become one. */
  private dashboards(): DashboardsService {
    return this.moduleRef.get(DashboardsService, { strict: false });
  }

  async canvas(scope: SessionScope, incident: ResolvedIncident): Promise<IncidentCanvasView> {
    const tl = await this.timeline(scope, incident);
    const events = tl.raw.map((e) => ({
      seq: typeof e.seq === 'number' ? e.seq : undefined,
      type: String(e.type),
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));

    const projected = projectWidgets(events).filter((w) => w.status !== 'failed');
    const pinned = pinnedWidgetSeqs(events);

    // Cards whose data is already on the timeline (data-only and platform-built ones)
    // are complete as folded. The rest must be resolved.
    const toResolve = projected.filter(needsResolution).map((w) => w.widgetId);
    const resolved = new Map<string, Record<string, unknown> | null>();
    if (toResolve.length) {
      try {
        const batch = await this.dashboards().getWidgetsData(
          scope.slug,
          incident.incidentId,
          toResolve.slice(0, MCP_CANVAS_WIDGETS),
          scope.sub,
        );
        for (const [id, w] of Object.entries(batch.widgets ?? {})) {
          const rec = w as { data?: Record<string, unknown> | null } | undefined;
          resolved.set(id, rec?.data ?? null);
        }
      } catch (err) {
        // An unresolvable batch is not a failed read: the cards that DO have timeline
        // data are still worth showing, and a card with no data says so on its face.
        this.logger.warn(`mcp canvas: widget data unavailable for ${incident.ref.displayId}: ${String(err)}`);
      }
    }

    const widgets = projected.slice(0, MCP_CANVAS_WIDGETS).map((w) => ({
      id: w.widgetId,
      type: w.type,
      title: w.title,
      status: w.status,
      data: needsResolution(w) ? (resolved.get(w.widgetId) ?? null) : (w.data ?? null),
      ...(w.entity ? { entity: w.entity } : {}),
      ...(w.window ? { window: w.window } : {}),
      ...(w.fetchedAt ? { fetchedAt: w.fetchedAt } : {}),
    }));

    // No deep link: see `IncidentCanvasView`. Building one needs the incident's raw
    // id, which this connector's identity guardrail drops from every result by name.
    return {
      incident: incident.ref.displayId,
      title: incident.ref.title,
      widgets,
      pinnedCount: pinned.size,
      totalWidgets: projected.length,
    };
  }

  async status(scope: SessionScope, incident: ResolvedIncident): Promise<IncidentStatusView> {
    const tl = await this.timeline(scope, incident);
    const derived = deriveInvestigation(tl.events);
    const severity = await this.severityOf(scope, incident);
    const now = new Date().toISOString();
    return {
      incident: incident.ref.displayId,
      title: incident.ref.title,
      lifecycle: incident.lifecycle,
      phase: derived.phase,
      ...(severity ? { severity } : {}),
      openSuggestion: derived.proposals.length > 0,
      startedAt: tl.startedAt,
      elapsed: formatElapsed(tl.startedAt, now),
      lastUpdated: tl.lastUpdated,
    };
  }

  async summary(scope: SessionScope, incident: ResolvedIncident): Promise<InvestigationSummaryView> {
    const tl = await this.timeline(scope, incident);
    // Feature 20260904-095747 (D1, review of PR #2174 finding 5): the count,
    // the phase and the "who is doing what" lines are derived from the rows
    // this connector may see — a gated finding must not show up as a count.
    const gate = await this.admission.effectiveGate(scope.slug);
    const visible = this.visibleTo(scope, tl.events, gate);
    const derived = deriveInvestigation(visible, tl.events);
    const whosDoingWhat = projectActivitySummary(toEdgeEvents(visible), Date.now()).map((i) => ({
      who: i.displayName || 'Investigator',
      kind: (i.kind ?? 'agent') as ParticipantKind,
      doing: i.doing,
    }));
    const parts = [
      `Phase: ${derived.phase}.`,
      `${derived.findings.length} finding(s) so far.`,
      derived.hypothesis ? `Current hypothesis: ${derived.hypothesis}.` : 'No confirmed hypothesis yet.',
      derived.proposals.length
        ? `Suggested fix (apply outside Landfall): ${derived.proposals[0].description}.`
        : '',
    ].filter(Boolean);
    return {
      incident: incident.ref.displayId,
      summary: parts.join(' '),
      findingsCount: derived.findings.length,
      ...(derived.hypothesis ? { leadingHypothesis: derived.hypothesis } : {}),
      whosDoingWhat,
      lastUpdated: tl.lastUpdated,
    };
  }

  /**
   * The shared investigation context. Two changes from 030: quarantined items
   * (feature 029) are EXCLUDED unconditionally, and each claim-shaped row
   * carries its confidence label. 030 did neither (FR-020).
   */
  async sharedContext(
    scope: SessionScope,
    incident: ResolvedIncident,
    sinceSeq?: number,
  ): Promise<SharedContextView> {
    const tl = await this.timeline(scope, incident);
    // Feature 20260904-095747 (D1, senior review finding 3): this read hands
    // context to an AGENT, so it goes through the one chokepoint every other
    // agent read uses. A staged claim, and a gated edge finding that is its
    // source, reach the connector only once admitted — or when the connector
    // acts for the claim's own author. `managerBrief` is not routed here: it
    // hands out classified claims and governance items only.
    const gate = await this.admission.effectiveGate(scope.slug);
    const visible = this.visibleTo(scope, tl.events, gate);
    const { quarantinedSeqs, classifiedBySeq } = await this.confidenceFor(scope, visible);
    const derived = deriveInvestigation(visible, tl.events);
    await this.recordConnectorPull(scope, incident, tl.raw, gate.gateEnabled);

    const live = visible.filter((e) => !quarantinedSeqs.has(e.seq ?? -1));
    const windowed = (
      typeof sinceSeq === 'number' ? live.filter((e) => (e.seq ?? -1) > sinceSeq) : live
    ).slice(-CONTEXT_WINDOW);

    const label = (e: TimelineEventDto): ContextEvent => {
      const base = toContextEvent(e);
      const c = classifiedBySeq.get(e.seq ?? -1);
      return c ? { ...base, confidence: c.confidence, basis: c.basis } : base;
    };

    const hypothesisSeq = derived.hypothesisSeq;
    const hypothesisConfidence =
      hypothesisSeq !== undefined ? classifiedBySeq.get(hypothesisSeq) : undefined;

    return {
      incident: incident.ref.displayId,
      events: windowed.map(label),
      findings: live.filter((e) => FINDING_TYPES.has(e.type ?? '')).map(label),
      ...(derived.hypothesis && !quarantinedSeqs.has(hypothesisSeq ?? -1)
        ? {
            currentHypothesis: {
              statement: derived.hypothesis,
              confidence: hypothesisConfidence?.confidence ?? 'working-theory',
              basis: hypothesisConfidence?.basis ?? 'agent-hypothesis',
              ...(hypothesisConfidence?.whatWouldEstablishIt
                ? { whatWouldEstablishIt: hypothesisConfidence.whatWouldEstablishIt }
                : {}),
            },
          }
        : {}),
      proposedFixes: derived.proposals.map(
        (p): ProposedFixView => ({
          description: p.description,
          status: 'suggested',
          proposedBy: p.proposedBy,
          actionableIn: 'outside-landfall',
        }),
      ),
      coverage: tl.coverage,
    };
  }

  /** THE HERO READ. Assembles the pure projection from the real sources. */
  async managerBrief(scope: SessionScope, incident: ResolvedIncident): Promise<ManagerBriefView> {
    const tl = await this.timeline(scope, incident);
    const gate = await this.admission.effectiveGate(scope.slug);
    await this.recordConnectorPull(scope, incident, tl.raw, gate.gateEnabled);
    const vetting = projectVetting(tl.events as unknown as VettingEvent[]);
    const quarantinedSeqs = new Set(vetting.quarantinedSeqs);
    const claimsProjection = projectClaims(tl.events as unknown as VettingEvent[], {
      policy: gate.policy,
      gateEnabled: gate.gateEnabled,
      ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    });

    const tracks = projectTracks(tl.events as never, incident.lifecycle === 'ongoing');
    const proposals = [tracks.fast, tracks.mitigation].filter((p) => p.kind !== 'none');
    const agentSuggestions = agentSuggestionCounts(tl.events);

    // What is waiting on THIS manager (story #203 / task #252). Folded over the
    // one timeline read this request already made, with the SAME gate and
    // policy the claims projection above used — so the brief can never report a
    // vote as awaited that the tenant's real gate does not actually need.
    //
    // The participant is the connector session's own verified subject. There is
    // no parameter for whose queue to read, for the same reason the REST
    // attention route has none: it is a read of somebody else's attention.
    const attention = projectAttention(
      tl.events as unknown as VettingEvent[],
      { humanActorId: scope.sub, agentInstanceId: '', displayName: scope.displayName, kind: scope.kind },
      {
        admission: {
          policy: gate.policy,
          gateEnabled: gate.gateEnabled,
          ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
        },
        now: new Date().toISOString(),
      },
    );

    // Main-Context Governance (T029): the SAME projection the war-room widget
    // renders, so the connector's "awaiting your corroboration" tally is the
    // widget's tally. No roster is passed — the brief's awaiting section lists
    // FINDINGS, whose bar does not depend on the joined-human denominator.
    const governance = projectGovernance(tl.events as unknown as VettingEvent[], {
      gate: {
        mode: gate.mode,
        policy: gate.policy,
        ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      },
      now: new Date().toISOString(),
      incidentOpen: incident.lifecycle === 'ongoing',
    });

    return buildManagerBrief({
      incident: incident.ref,
      lifecycle: incident.lifecycle,
      severity: await this.severityOf(scope, incident),
      startedAt: tl.startedAt,
      lastUpdated: tl.lastUpdated,
      now: new Date().toISOString(),
      resolution: this.resolutionOf(tl.events, incident.lifecycle),
      claims: toClaimLikes(claimsProjection.claims),
      confidence: {
        gateEnabled: gate.gateEnabled,
        admittedSeqs: new Set(claimsProjection.admittedSeqs),
        quarantinedSeqs,
        verifiedSeqs: verifiedSeqsOf(tl.events),
      },
      // 2026-09-28: a responder's agent suggestion can be recorded as applied
      // outside Landfall too, so it counts beside Beacon's two lanes.
      remediation: {
        proposedCount: proposals.filter((p) => p.status === 'proposed').length + agentSuggestions.open,
        appliedExternallyCount:
          proposals.filter((p) => p.status === 'applied-externally').length + agentSuggestions.applied,
      },
      // The gated rows are dropped first (D1): `ownershipOf` renders each
      // participant's latest activity verbatim, so it reads the visible
      // timeline, never the raw one.
      ownership: this.ownershipOf(this.visibleTo(scope, tl.events, gate)),
      pendingDecisions: this.pendingDecisionsOf(tl.events),
      attention,
      governance: { items: governance.items, readerHumanActorId: scope.sub },
      coverage: tl.coverage,
      orgHistory: (await this.getOrgHistory(scope, incident)).entries,
      onCallSchedule: await this.onCallScheduleOf(tl.events, scope.tenantId),
      businessImpact: await this.businessImpactOf(scope.tenantId, tl.events),
    });
  }

  /**
   * specs/20261017-business-impact-v2: `get_business_status`. The dispatcher only calls this for an
   * organization-wide grant and while business impact is on; the slug is the grant's own, already cross-checked
   * against its tenant. Human incident ids only, through the pure `buildBusinessStatusView`.
   */
  async businessStatus(scope: SessionScope): Promise<BusinessStatusConnectorView> {
    const status = await this.moduleRef.get(BusinessImpactService, { strict: false }).businessStatus(scope.slug);
    return buildBusinessStatusView(status);
  }

  /**
   * specs/20261017-business-process-impact: which business processes this incident touches. Asked of
   * `BusinessImpactService` lazily (the `dashboards()` idiom above), because the connector must not take a
   * constructor edge to a module that is optional. Off, or on any failure, this is `null` and the brief is
   * byte-identical to before the feature: a brief that failed to load because one section could not be
   * computed is a worse outcome than a brief without that section.
   */
  private async businessImpactOf(tenantId: string, events: TimelineEventDto[]): Promise<BusinessImpactInput | null> {
    if (!isBusinessImpactEnabled()) return null;
    try {
      return await this.moduleRef.get(BusinessImpactService, { strict: false }).computeFromTimeline(tenantId, events as never);
    } catch (err) {
      this.logger.warn(`business impact not computed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Story #212/#213 (epic #193 P0-3): fold the SAME already-read `tl.events`
   * array (via `projectScheduleResolution`, `@landfall/oncall` — already
   * imported by this file, per the header's "ONE BOUNDED TIMELINE READ PER
   * REQUEST" design property) rather than calling `OnCallService`, which would
   * add a second timeline read AND a `McpGatewayModule -> OnCallModule` edge
   * (senior design review finding, research.md R8 — the same class of mistake
   * the Grandbo feature's module cycle came from). `null` when there is no
   * resolved schedule data for this incident — the caller (`buildManagerBrief`)
   * treats that identically to `undefined` (FR-010).
   */
  private async onCallScheduleOf(events: TimelineEventDto[], tenantId: string): Promise<BriefOnCallSchedule | null> {
    const resolution = projectScheduleResolution(events as never);
    if (resolution.outcome !== 'resolved' || !resolution.current) return null;

    const toResponder = (r: OnCallResponder) => ({ displayName: r.displayName, role: r.role });
    const org = await orgByTenantId(this.prisma, tenantId, { onCallHandoffWarningMinutes: true }).catch(() => null);
    const warningMinutes = org?.onCallHandoffWarningMinutes ?? 30;
    const warning = dueHandoffWarning(resolution, warningMinutes, new Date().toISOString());

    return {
      current: resolution.current.responders.map(toResponder),
      next: resolution.next ? resolution.next.responders.map((r) => ({ ...toResponder(r), startsAt: resolution.next!.startsAt })) : [],
      ...(warning
        ? {
            handoffWarning: {
              outgoingDisplayName: warning.outgoing.displayName,
              incomingDisplayName: warning.incoming.displayName,
              minutesUntil: warning.minutesUntil,
            },
          }
        : {}),
    };
  }

  /** Feature 054 (Story 4): relevant org memory, read-only, `active` entries
   * only — best-effort, same "empty beats an error" contract as every other
   * org-memory consumer (FR-008's posture, applied here too). */
  async getOrgHistory(scope: SessionScope, incident: ResolvedIncident): Promise<{ entries: OrgMemoryBriefEntry[] }> {
    const topic = incident.ref.title || incident.ref.displayId;
    const converted = await this.relevantMemoryFor(scope, topic);
    return {
      entries: converted.map((e) => ({
        subjectKey: e.subjectKey,
        title: e.title,
        summary: e.summary,
        confidence: e.confidence,
        sourceIncidentIds: e.sourceIncidents,
      })),
    };
  }

  /** Feature 081 (US2): org memory by caller-supplied topic, no incident
   * anchor. Same best-effort contract as `getOrgHistory` — a store failure and
   * a true empty are deliberately indistinguishable (FR-010). */
  async queryMemory(scope: SessionScope, topic: string): Promise<MemoryTopicView> {
    const entries = await this.relevantMemoryFor(scope, topic);
    return {
      topic,
      entries,
      ...(entries.length === 0 ? { note: NOTHING_ON_RECORD_MESSAGE } : {}),
    };
  }

  /** Feature 081 (US2): 054's org-wide summary, verbatim — counts and subject
   * types only, no entry content, no identifiers. Honest empty on failure. */
  async memoryOverview(scope: SessionScope): Promise<MemoryOverviewView> {
    return this.orgMemory.getSummary(scope.tenantId).catch(() => ({
      totalEntries: 0,
      bySubjectType: {},
      byStatus: {},
      mostRecentUpdateAt: null,
    }));
  }

  // -------------------------------------------------------------------------
  // The second brain as a vault (specs/20261002-second-brain-vault,
  // contracts/vault.md section 4)
  // -------------------------------------------------------------------------
  //
  // Four reads over ONE rendering of the organization's brain, the rendering
  // a member downloads, made with `ids: 'omit'`: no page carries an internal
  // id, and an identifier a quoted finding happened to contain is masked
  // before the page is named. So what leaves here passes the dispatcher's
  // no-raw-identifier assertion as it is; nothing is masked on the way out.
  //
  // The dispatcher has already refused an incident-scoped grant and validated
  // the arguments. A page is named by its path; `entryId` and `incidentId`,
  // which the member route returns, are never asked for here.

  private brainSnapshot(scope: SessionScope) {
    return this.vault.vault(scope.slug, scope.tenantId, { ids: 'omit' });
  }

  /**
   * The index, bounded. With no folder: the top-level pages, and for each
   * folder its count and its first pages, so the answer is about the same
   * size for a brain of five lessons and one of five thousand. With a
   * folder: one part of it, never more rows than fit the byte limit, with
   * the offset of the next part. Redirect pages and the settings file are
   * not listed, as `index.md` does not list them.
   */
  async brainIndex(scope: SessionScope, request: BrainIndexRequest): Promise<BrainIndexView | BrainFolderView> {
    const snapshot = await this.brainSnapshot(scope);
    const listed = snapshot.files.filter((f) => f.kind !== 'redirect' && f.kind !== 'config');
    const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '');
    const row = (f: (typeof listed)[number]): BrainPageRow => ({ path: f.path, title: clipTitle(f.title), kind: f.kind, summary: f.summary });
    let room = BRAIN_LISTING_MAX_BYTES;
    /** Rows while they fit what is left of the byte limit. `atLeastOne`: a part is never empty when the folder is not. */
    const take = (files: readonly (typeof listed)[number][], atLeastOne: boolean): BrainPageRow[] => {
      const out: BrainPageRow[] = [];
      for (const f of files) {
        const next = row(f);
        const size = Buffer.byteLength(JSON.stringify(next), 'utf8') + 1;
        if (size > room && !(atLeastOne && out.length === 0)) break;
        room -= size;
        out.push(next);
      }
      return out;
    };

    if (request.folder) {
      const inFolder = listed.filter((f) => folderOf(f.path) === request.folder);
      const pages = take(inFolder.slice(request.offset, request.offset + request.limit), true);
      const end = request.offset + pages.length;
      const nextOffset = end < inFolder.length && pages.length > 0 ? end : null;
      return {
        generatedAt: snapshot.generatedAt,
        folder: request.folder,
        count: inFolder.length,
        offset: request.offset,
        pages,
        nextOffset,
        next: nextOffset === null ? null : `Call brain_index with folder "${request.folder}" and offset ${nextOffset} for the next part.`,
      };
    }

    const top = take(listed.filter((f) => folderOf(f.path) === ''), false);
    const folders = BRAIN_FOLDERS.map((folder) => {
      const inFolder = listed.filter((f) => folderOf(f.path) === folder);
      const pages = take(inFolder.slice(0, BRAIN_INDEX_PREVIEW), false);
      return { folder, count: inFolder.length, pages, more: inFolder.length - pages.length };
    });
    return {
      generatedAt: snapshot.generatedAt,
      total: listed.length,
      top,
      folders,
      next: 'This is an overview. To list a whole folder call brain_index with folder set to its name, and when a result carries nextOffset pass it as offset for the next part. To find a page by words call brain_search.',
    };
  }

  async brainSearch(scope: SessionScope, query: string, limit: number): Promise<BrainSearchView> {
    const snapshot = await this.brainSnapshot(scope);
    return { results: searchVault(snapshot.files, query, limit) };
  }

  /**
   * One page, bounded. The text comes a part at a time: at most
   * `window.maxChars` characters from `window.offset`, cut at a line end
   * where there is one, with the offset of the next part. `log.md` of a
   * large brain is hundreds of kilobytes and no client takes that in one
   * answer. The link lists are bounded too (`index.md` links to every page).
   *
   * The path may carry the fragment of a wiki link (`...#^ev-5`). A file
   * name never holds `#`, so when the whole string names no page, what
   * follows the first `#` is taken off and reported as `anchor`.
   */
  async brainRead(scope: SessionScope, path: string, window: BrainReadWindow): Promise<BrainPageView | BrainPageMiss> {
    const snapshot = await this.brainSnapshot(scope);
    let page = pageOf(snapshot, path, { withIds: false });
    let fragment = '';
    const hash = path.indexOf('#');
    if ('found' in page && hash > 0) {
      // An earlier title may itself hold a `#`, which is why the whole string was tried first.
      page = pageOf(snapshot, path.slice(0, hash).trim(), { withIds: false });
      fragment = path.slice(hash + 1).trim();
    }
    if ('found' in page) return { found: false, nearest: page.nearest };

    const text = page.raw;
    const offset = Math.min(window.offset, text.length);
    let end = Math.min(text.length, offset + window.maxChars);
    if (end < text.length) {
      const lineEnd = text.lastIndexOf('\n', end - 1);
      if (lineEnd >= offset) end = lineEnd + 1;
      // No line end in the part: at least do not cut a character in two.
      else if (end - 1 > offset && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
    }
    const nextOffset = end < text.length ? end : null;
    const anchor = fragment ? anchorOf(text, fragment) : undefined;
    const ref = (p: { path: string; title: string }): { path: string; title: string } => ({ path: p.path, title: clipTitle(p.title) });
    return {
      path: page.path,
      title: page.title,
      kind: page.kind,
      // The file as the download holds it, properties included: a client
      // reads a lesson's maturity and its incidents from the same text a
      // person does.
      markdown: text.slice(offset, end),
      offset,
      totalChars: text.length,
      truncated: nextOffset !== null,
      nextOffset,
      next: nextOffset === null ? null : `This is a part of the page. Call brain_read with the same path and offset ${nextOffset} for the next part.`,
      outgoing: page.outgoing.slice(0, BRAIN_LINKS_MAX).map(ref),
      outgoingTotal: page.outgoing.length,
      backlinks: page.backlinks.slice(0, BRAIN_LINKS_MAX).map(ref),
      backlinksTotal: page.backlinks.length,
      ...(anchor ? { anchor } : {}),
    };
  }

  async brainRecentChanges(scope: SessionScope, limit: number): Promise<BrainChangesView> {
    const snapshot = await this.brainSnapshot(scope);
    return { changes: recentChanges(snapshot.files, limit) };
  }

  // -------------------------------------------------------------------------
  // Signals (20260906-204144-data-source-sdk, T027; research R4)
  // -------------------------------------------------------------------------

  /** The connector's audit identity on a signals row: the grant is the
   * agent, the grant's human is `ctx.actorId`, so the row names both the way
   * an edge agent's row does (data-model.md §5). */
  private signalsAttribution(scope: SessionScope): { agentInstanceId: string } {
    return { agentInstanceId: `mcp-grant:${scope.grantId}` };
  }

  /**
   * The incident-scoped catalog. The dispatcher has already pinned `incident`
   * to the session's own and required it to be ongoing, so this is the
   * organization's listing narrowed to the sources the room attached, the
   * same catalog an Edge or CLI agent gets from `GET …/incidents/:id/plugins`
   * (`SignalsService.incidentCatalog`): one entry per connected source with
   * its `kinds` and advertised operations.
   */
  async signalCatalog(scope: SessionScope, incident: ResolvedIncident): Promise<SignalCatalogView> {
    const plugins = await this.signals.incidentCatalog(scope.tenantId, incident.incidentId);
    return {
      sources: plugins.map((p) => ({
        source: p.source,
        kinds: [...p.kinds],
        operations: p.operations.map((o) => ({
          operation: o.operation,
          description: o.description,
          params: { ...o.params },
          kind: o.kind,
          ...(o.canonical ? { canonical: o.canonical } : {}),
        })),
        ...(p.connectionId ? { connectionId: p.connectionId } : {}),
        ...(p.label ? { label: p.label } : {}),
        ...(p.accountId ? { accountId: p.accountId } : {}),
        ...(p.contextHint ? { contextHint: p.contextHint } : {}),
      })),
    };
  }

  /**
   * One proxied read, refused BEFORE any provider is touched when the catalog
   * does not advertise `operation` for `source` (the same guard the
   * investigator agent applies to its own tool calls), or when `source` is
   * connected but outside the sources the room attached (the same check the
   * incident-scoped invoke route makes, `SignalsService.checkIncidentRead`):
   * the refusal is recorded through `SignalsService.recordDenied` so it lands
   * beside every other denied proxied call, and the caller gets a
   * `SignalQueryRefusal`. An advertised, in-scope operation goes through
   * `SignalsService.invoke`, which audits the call under `mcp-grant:<grantId>`
   * with the human as metadata, and returns the provider's envelope verbatim,
   * `partial` included.
   */
  async querySignals(
    scope: SessionScope,
    incident: ResolvedIncident,
    args: SignalQueryArgs,
  ): Promise<SignalQueryView | SignalQueryRefusal> {
    const ctx = { tenantId: scope.tenantId, actorId: scope.sub };
    const params = args.params ?? {};
    const attribution = this.signalsAttribution(scope);
    const refuse = async (reason: SignalQueryRefusal['reason'], detail?: string): Promise<SignalQueryRefusal> => {
      await this.signals.recordDenied(ctx, args.source, args.operation, params, reason, incident.incidentId, attribution);
      return { refused: true, reason, ...(detail ? { detail } : {}) };
    };
    // The room's own listing: a demo room's agent can query its sandbox connection
    // and nothing else; every other incident gets the organization's listing.
    // specs/20261003-020000-k8s-cluster-agent (S8): a cluster that is not part of this
    // investigation is absent from the catalog below, which would read as "unknown source".
    // Say what is actually true first: it is connected, and not involved here.
    if (this.signals.requiresInvolvement(args.source)) {
      const involved = await this.signals.checkIncidentRead(ctx, incident.incidentId, args.source, args.connection);
      if (!involved.allowed) return refuse(involved.code, involved.reason);
    }
    const catalog = await this.signals.listPlugins(scope.tenantId, incident.incidentId);
    // Not connected at all: say so before talking about the room's scope,
    // which would otherwise suggest attaching a source nobody can attach. The
    // invoke route asks the same `catalogServes` and lets such a read reach
    // the credential resolver's own "not connected" refusal instead.
    if (!catalogServes(catalog, args.source, args.connection)) {
      return refuse('unknown-source');
    }
    const scoped = await this.signals.checkIncidentRead(ctx, incident.incidentId, args.source, args.connection, catalog);
    if (!scoped.allowed) return refuse(scoped.code, scoped.reason);
    const connection = scoped.connectionId;
    const entries = catalog.filter((p) => p.source === args.source && (!connection || p.connectionId === connection));
    if (!entries.some((p) => p.operations.some((o) => o.operation === args.operation))) {
      return refuse('unknown-operation');
    }
    const result = await this.signals.invoke(
      args.source,
      args.operation,
      params,
      {
        ...ctx,
        ...(connection ? { connectionId: connection } : {}),
        ...(args.account ? { accountId: args.account } : {}),
      },
      incident.incidentId,
      attribution,
    );
    return {
      source: result.source,
      operation: result.operation,
      params: result.params,
      fetchedAt: result.fetchedAt,
      raw: result.raw,
      ...(result.partial !== undefined ? { partial: result.partial } : {}),
      ...(result.error !== undefined ? { error: result.error } : {}),
    };
  }

  /**
   * The ONE memory-relevance read both `getOrgHistory` and `queryMemory` share.
   *
   * PR #464 review finding: "NO RAW IDENTIFIER LEAVES THIS FILE" (this file's
   * own header) applies to org-memory's `sourceIncidentIds` too — they were
   * leaking straight into `ManagerBriefView.orgHistory` unconverted. The
   * conversion therefore lives HERE, once, on the shared path.
   */
  private async relevantMemoryFor(scope: SessionScope, topic: string): Promise<MemoryMatchView[]> {
    const entries = await this.orgMemory.findRelevant(scope.tenantId, topic).catch(() => []);
    const rawIds = [...new Set(entries.flatMap((e) => e.sourceIncidentIds))];
    const displayIds = await toIncidentDisplayIds(this.prisma, scope.tenantId, scope.orgName, rawIds).catch(() => rawIds);
    const displayIdOf = new Map(rawIds.map((id, i) => [id, displayIds[i] ?? id]));
    return entries.map((e) => ({
      subjectKey: e.subjectKey,
      title: e.title,
      summary: e.summary,
      // org-memory's admission label ('established'|'unconfirmed') maps onto
      // this connector's existing three-way vocabulary ('established'|
      // 'working-theory') — 'unconfirmed' reads as a working theory here,
      // the same posture every other non-established element already has.
      confidence: e.confidence === 'established' ? 'established' : 'working-theory',
      sourceIncidents: e.sourceIncidentIds.map((id) => displayIdOf.get(id) ?? id),
    }));
  }

  async openDecisions(scope: SessionScope, incident: ResolvedIncident): Promise<OpenDecisionsView> {
    const tl = await this.timeline(scope, incident);
    const gate = await this.admission.effectiveGate(scope.slug);
    const pendingDecisions = this.pendingDecisionsOf(tl.events);
    return {
      incident: incident.ref.displayId,
      pendingDecisions,
      // Same reason as `managerBrief`: a gated finding's words must not reach
      // this read through a participant's "doing" line (D1).
      ownership: this.ownershipOf(this.visibleTo(scope, tl.events, gate)),
      note: pendingDecisionsNote(pendingDecisions),
    };
  }

  /**
   * One incident's room as a card (specs/20261008-150000-edge-components FR-10).
   *
   * Composed from what the other reads already compute, over ONE bounded timeline
   * read: the visibility rule and quarantine of `sharedContext` (a gated finding is
   * absent until admitted, content judged wrong is removed), its claim
   * classification for established versus open, `summary`'s activity projection for
   * who is doing what, and `status`'s phase and severity. A read that hands context
   * to an agent, so it records a pull like `sharedContext` does.
   *
   * People: the editor sessions the timeline knows about (`projectPresence`, which
   * folds `edge.*` rows) plus anyone seen through what they wrote. Browser presence in
   * the web war room lives in the realtime gateway, not on the timeline, and this
   * reader has no path to it; a person who is only watching in a browser and has
   * written nothing is therefore not listed. The card says "in the room" for the
   * people it can see, never a head count it cannot back.
   */
  async room(scope: SessionScope, incident: ResolvedIncident): Promise<RoomView> {
    const tl = await this.timeline(scope, incident);
    const gate = await this.admission.effectiveGate(scope.slug);
    const visible = this.visibleTo(scope, tl.events, gate);
    const { quarantinedSeqs, classifiedBySeq } = await this.confidenceFor(scope, visible);
    const derived = deriveInvestigation(visible, tl.events);
    const state = await this.stateOf(scope, incident);
    await this.recordConnectorPull(scope, incident, tl.raw, gate.gateEnabled);

    const live = visible.filter((e) => !quarantinedSeqs.has(e.seq ?? -1));
    const label = (e: TimelineEventDto): ContextEvent => {
      const base = toContextEvent(e);
      const c = classifiedBySeq.get(e.seq ?? -1);
      return c ? { ...base, confidence: c.confidence, basis: c.basis } : base;
    };

    const now = Date.now();
    const edge = toEdgeEvents(live);
    const presence = projectPresence(edge, now).filter((p) => p.status !== 'left');
    const activity = new Map(
      projectActivitySummary(edge, now).map((a) => [`${a.humanActorId}:${a.agentInstanceId}`, a]),
    );
    // Most recently active first, one row per display name: a person with two editor
    // sessions is one person on the card. The name is the key because no id may leave.
    const people: RoomPersonInput[] = presence
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
      .map((p) => {
        const doing = activity.get(`${p.humanActorId}:${p.agentInstanceId}`)?.doing;
        return {
          name: p.displayName || 'Investigator',
          kind: (p.kind ?? 'agent') as ParticipantKind,
          ...(p.edgeAgentLabel ? { via: p.edgeAgentLabel } : {}),
          presence: p.status === 'present' ? ('here' as const) : ('away' as const),
          ...(doing ? { doing } : {}),
        };
      });

    const focus = deriveFocus(live as unknown as FrameEvent[]);

    return buildRoomView({
      incident: incident.ref,
      lifecycle: incident.lifecycle,
      status: state.status,
      severity: state.severity,
      phase: derived.phase,
      ...(focus ? { focus: { text: focus.focus, ...(focus.by.displayName ? { by: focus.by.displayName } : {}) } } : {}),
      startedAt: tl.startedAt,
      lastUpdated: tl.lastUpdated,
      now: new Date(now).toISOString(),
      claims: [...classifiedBySeq.values()].filter((c) => !quarantinedSeqs.has(c.seq)).sort((a, b) => a.seq - b.seq),
      people,
      events: live.map(label),
      coverage: tl.coverage,
    });
  }

  /**
   * THE ONE WRITE (FR-036/FR-037). Appends `incident.manager.acknowledged`
   * through the ordinary incident event path, so it is attributed, ordered,
   * replayable, visible in the room feed and included in the postmortem for
   * free. NO NEW TABLE, NO STATE FIELD — severity, lifecycle, approvals and
   * assignment are untouched, because nothing here writes them.
   */
  async acknowledge(
    scope: SessionScope,
    incident: ResolvedIncident,
    note?: string,
  ): Promise<AcknowledgementView> {
    const at = new Date().toISOString();
    const timeline = await this.incidents.getTimeline(scope.slug, incident.incidentId);
    const expectedSeq = timeline.length;
    await this.incidents.appendEvent(
      scope.slug,
      incident.incidentId,
      {
        type: ACK_EVENT_TYPE,
        expectedSeq,
        payload: {
          displayName: scope.displayName,
          kind: 'member',
          ...(note ? { note: note.slice(0, 280) } : {}),
          at,
        },
      },
      scope.sub,
    );
    return {
      acknowledged: true,
      incident: incident.ref.displayId,
      by: scope.displayName,
      at,
      changed: 'nothing — this records that you have seen the incident',
    };
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /** THE one timeline read per request, bounded and reported (FR-026). */
  private async timeline(
    scope: SessionScope,
    incident: ResolvedIncident,
  ): Promise<{
    events: TimelineEventDto[];
    /** Everything, bookkeeping included — only the pull recorder wants this,
     * because its own dedupe folds the `governance.pulled` rows. */
    raw: TimelineEventDto[];
    startedAt: string;
    lastUpdated: string;
    coverage: BriefCoverage;
  }> {
    const all = await this.incidents.getTimeline(scope.slug, incident.incidentId);
    const truncated = all.length > TIMELINE_WINDOW;
    const raw = truncated ? all.slice(-TIMELINE_WINDOW) : all;
    // Feature 20260904-095747 (D8): a connector read RECORDS a pull, so without
    // this the reader's own bookkeeping row would come back inside its next
    // answer — inflating `eventsConsidered` past the number of events the brief
    // actually folds, and moving `lastUpdated` when nothing about the incident
    // had changed. `excludeBookkeeping` is the SAME filter `agentVisible` already
    // applies everywhere else (`context-filter.ts`'s `BOOKKEEPING_TYPES`) —
    // reused rather than reimplemented, so a future addition to that set is
    // picked up here automatically instead of silently reintroducing this bug.
    const events = excludeBookkeeping(raw);
    const startedAt = all[0]?.occurredAt ?? new Date().toISOString();
    let lastUpdated = startedAt;
    for (const e of events) if ((e.occurredAt ?? '') > lastUpdated) lastUpdated = e.occurredAt ?? '';
    return {
      events,
      raw,
      startedAt,
      lastUpdated,
      coverage: {
        window: truncated ? `the most recent ${TIMELINE_WINDOW} events` : 'since the incident opened',
        eventsConsidered: events.length,
        truncated,
      },
    };
  }

  /** The classification map used to label `read_shared_context` rows. */
  private async confidenceFor(scope: SessionScope, events: TimelineEventDto[]) {
    const gate = await this.admission.effectiveGate(scope.slug);
    const vetting = projectVetting(events as unknown as VettingEvent[]);
    const quarantinedSeqs = new Set(vetting.quarantinedSeqs);
    const claims = projectClaims(events as unknown as VettingEvent[], {
      policy: gate.policy,
      gateEnabled: gate.gateEnabled,
      now: new Date().toISOString(),
    });
    const classified = classifyClaims(toClaimLikes(claims.claims), {
      gateEnabled: gate.gateEnabled,
      admittedSeqs: new Set(claims.admittedSeqs),
      quarantinedSeqs,
      verifiedSeqs: verifiedSeqsOf(events),
    });
    return {
      quarantinedSeqs,
      classifiedBySeq: new Map(classified.map((c) => [c.seq, c])),
    };
  }

  /** Severity as a human declared it — read from the state projection. */
  private async severityOf(scope: SessionScope, incident: ResolvedIncident): Promise<string | null> {
    return (await this.stateOf(scope, incident)).severity;
  }

  /** Severity and status of record, from the one state projection read. */
  private async stateOf(
    scope: SessionScope,
    incident: ResolvedIncident,
  ): Promise<{ severity: string | null; status: string | null }> {
    const state = await this.incidents.getState(scope.slug, incident.incidentId);
    const s = (state.state ?? {}) as { severity?: string | null; status?: string | null };
    return { severity: s.severity ?? null, status: s.status ?? null };
  }

  /** How the incident ended, when it has (FR-027). */
  private resolutionOf(
    events: TimelineEventDto[],
    lifecycle: IncidentLifecycle,
  ): { at: string; how: string } | null {
    if (lifecycle === 'ongoing') return null;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.type !== 'status.changed') continue;
      const p = payloadOf(e);
      // The same one classifier as everywhere else (feature 081) — which also
      // lets an archived incident's closing transition feed the outcome block.
      if (lifecycleOf(String(p['status'] ?? '')) !== 'ongoing') {
        const how = String(p['reason'] ?? p['note'] ?? p['summary'] ?? '');
        return { at: e.occurredAt ?? '', how: how || 'The incident was closed out in the war room.' };
      }
    }
    return null;
  }

  /**
   * Feature 20260904-095747 (D1): the rows this connector session may see.
   * ONE helper for every read in this file that folds over the timeline, so a
   * new read cannot quietly reintroduce the raw-timeline leak the fourth
   * review of PR #2174 found in `managerBrief`/`list_open_decisions`: a gated
   * edge finding's verbatim text reaching `ownership.engaged[].doing` through
   * `projectActivitySummary`'s `describe()` while no human had admitted it.
   */
  private visibleTo(
    scope: SessionScope,
    events: TimelineEventDto[],
    gate: { policy?: unknown; gateEnabled: boolean; gateEnabledAt?: string },
  ): TimelineEventDto[] {
    return agentVisible(events as unknown as SeqRow[], { humanActorId: scope.sub, kind: 'agent' }, {
      policy: gate.policy as never,
      gateEnabled: gate.gateEnabled,
      ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    }) as unknown as TimelineEventDto[];
  }

  /**
   * Ownership — who is engaged versus who is expected and absent (FR-029).
   * Both halves are RECORDS: presence events and the on-call roster lookup.
   * Every participant is a display name plus a role; no raw identifier.
   */
  private ownershipOf(events: TimelineEventDto[]): OwnershipView {
    const edge = toEdgeEvents(events);
    const engaged = projectActivitySummary(edge, Date.now()).map((i) => ({
      name: i.displayName || 'Investigator',
      role: (i.kind ?? 'agent') as ParticipantKind,
      doing: i.doing,
    }));
    const roster = projectRoster(events as never);
    const presence = projectPresence(edge, Date.now());
    // Whoever the roster expects and the room does not have. Feature 055's
    // `acknowledged` is one of those: the responder answered the page but is not
    // in the room, so a bare `=== 'not-joined'` test would DROP them from the
    // brief entirely and report an incident nobody has walked into as fully
    // staffed. They stay listed, with the acknowledgement named — still a
    // recorded fact, so the block's `established` classing is unaffected.
    const expectedNotJoined = joinStates(roster.responders, presence)
      .filter((j) => j.join === 'not-joined' || j.join === 'acknowledged')
      .map((j) => ({
        name: j.displayName,
        role: j.join === 'acknowledged' ? `on-call (${j.role}), acknowledged` : `on-call (${j.role})`,
      }));
    return { engaged, expectedNotJoined, confidence: 'established', basis: 'recorded-fact' };
  }

  /**
   * What is waiting on a human (FR-028). Shared by the brief and
   * `list_open_decisions` so the two can never disagree.
   *
   * `state` is ALWAYS `suggested` and `actionableIn` is ALWAYS
   * `outside-landfall`: this connector reports a suggestion, it never takes a
   * decision, and a suggestion already recorded as applied externally is not
   * pending.
   */
  private pendingDecisionsOf(events: TimelineEventDto[]): PendingDecisionView[] {
    const tracks = projectTracks(events as never, true);
    const out: PendingDecisionView[] = [];
    for (const p of [tracks.fast, tracks.mitigation]) {
      if (p.kind === 'none' || p.status !== 'proposed') continue;
      out.push({
        kind: 'remediation-proposal',
        track: p.track,
        whatItWouldDo: p.description || 'A remediation has been proposed.',
        whatItWouldAffect: p.dryRunPreview || 'Scope not stated by the proposal.',
        state: 'suggested',
        proposedBy: 'Diagnosis Agent',
        actionableIn: 'outside-landfall',
      });
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Pure helpers — attribution by display name only
// ---------------------------------------------------------------------------

function payloadOf(e: TimelineEventDto): Record<string, unknown> {
  const p = e.payload;
  return p !== null && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
}

function kindOf(e: TimelineEventDto): ParticipantKind {
  const k = payloadOf(e)['kind'];
  if (k === 'member' || k === 'guest' || k === 'agent') return k;
  return e.actorType === 'system' ? 'agent' : 'member';
}

function whoOf(e: TimelineEventDto): string {
  const name = payloadOf(e)['displayName'];
  if (typeof name === 'string' && name.trim() !== '') return name;
  return e.actorType === 'system' ? 'Diagnosis Agent' : 'Investigator';
}

/** Free text — UNTRUSTED DATA, passed through as-is and never as instructions. */
function textOf(e: TimelineEventDto): string {
  const p = payloadOf(e);
  const v = p['text'] ?? p['description'] ?? p['statement'] ?? p['doing'] ?? p['summary'] ?? '';
  return typeof v === 'string' ? v : '';
}

function toContextEvent(e: TimelineEventDto): ContextEvent {
  return {
    seq: e.seq ?? -1,
    type: e.type ?? '',
    who: whoOf(e),
    kind: kindOf(e),
    text: textOf(e),
    at: e.occurredAt ?? '',
  };
}

function toEdgeEvents(events: TimelineEventDto[]): EdgeTimelineEvent[] {
  return events.map((e) => ({
    seq: e.seq ?? -1,
    type: e.type ?? '',
    occurredAt: e.occurredAt ?? undefined,
    payload: payloadOf(e),
  }));
}

/**
 * 2026-09-28: suggestions from responders' own coding agents
 * (`edge.action.proposed`), split into still open and recorded as applied
 * outside Landfall (a `remediation.applied-externally` naming the suggestion's
 * seq). Beacon's lanes are counted from the dual-track projection instead.
 */
export function agentSuggestionCounts(events: readonly TimelineEventDto[]): { open: number; applied: number } {
  const seqs = new Set<number>();
  for (const e of events) {
    if (e.type === 'edge.action.proposed' && typeof e.seq === 'number') seqs.add(e.seq);
  }
  const applied = new Set<number>();
  for (const e of events) {
    if (e.type !== 'remediation.applied-externally') continue;
    const src = payloadOf(e)['sourceSeq'];
    if (typeof src === 'number' && seqs.has(src)) applied.add(src);
  }
  return { open: seqs.size - applied.size, applied: applied.size };
}

/** Claims the PLATFORM re-resolved successfully (`claim.verified`, succeeded). */
function verifiedSeqsOf(events: TimelineEventDto[]): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.type !== 'claim.verified') continue;
    const p = payloadOf(e);
    if (p['outcome'] === 'succeeded' && Number.isFinite(Number(p['claimSeq']))) {
      out.add(Number(p['claimSeq']));
    }
  }
  return out;
}

/** Narrow feature 034's `Claim` to the brief's input shape. */
function toClaimLikes(
  claims: Array<{
    seq: number;
    statement: string;
    class: string;
    author?: { kind?: string };
    outcome?: { shortfall?: { text?: string } };
  }>,
): ClaimLike[] {
  return claims.map((c) => ({
    seq: c.seq,
    statement: c.statement,
    claimClass: (['observation', 'correlation', 'causal', 'directive'] as const).includes(
      c.class as never,
    )
      ? (c.class as ClaimLike['claimClass'])
      : 'causal',
    humanInChain: c.author?.kind !== 'agent',
    ...(c.outcome?.shortfall?.text ? { shortfallText: c.outcome.shortfall.text } : {}),
  }));
}

interface DerivedInvestigation {
  phase: string;
  hypothesis: string;
  hypothesisSeq?: number;
  findings: TimelineEventDto[];
  proposals: Array<{ description: string; proposedBy: string }>;
}

/**
 * `tl` is what this reader may see; `all` is the timeline Beacon's suggestions
 * are judged on (beacon-suggestions.ts), which needs Beacon's reads and
 * hypotheses whether or not the filter kept them. 2026-09-29: a suggested fix
 * is another investigator's `edge.action.proposed`, or one of Beacon's that
 * rests on evidence it read and on a hypothesis this reader can see. Every
 * `agent.remediation.proposed` used to be listed, so a fix the remediation
 * lanes refused still read here as the Diagnosis Agent's suggestion. Judged
 * within the reader's window (`TIMELINE_WINDOW`): a Beacon suggestion whose
 * supporting read fell out of the window is left out, never guessed at.
 */
function deriveInvestigation(tl: TimelineEventDto[], all: TimelineEventDto[] = tl): DerivedInvestigation {
  const findings = tl.filter((e) => FINDING_TYPES.has(e.type ?? ''));
  const hyp = [...tl].reverse().find((e) => e.type === HYPOTHESIS_TYPE);
  const hypothesis = hyp ? String(payloadOf(hyp)['statement'] ?? '') : '';
  const listable = listableProposal(all, tl);
  const proposals = tl
    .filter((e) => PROPOSAL_TYPES.has(e.type ?? '') && listable(e))
    .map((e) => ({
      description: String(payloadOf(e)['description'] ?? ''),
      proposedBy: whoOf(e),
    }));
  const phase = proposals.length
    ? 'fix suggested'
    : hypothesis
      ? 'hypothesis formed'
      : 'investigating';
  return {
    phase,
    hypothesis,
    ...(hyp?.seq !== undefined ? { hypothesisSeq: hyp.seq } : {}),
    findings,
    proposals,
  };
}

// `lifecycleOf` moved to `@landfall/mcp-gateway` (feature 081): the closed-list
// fold and this reader must classify a status identically, so there is exactly
// one classifier. Re-exported for existing spec imports.
export { lifecycleOf };
