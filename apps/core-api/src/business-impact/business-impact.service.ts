// business-impact.service.ts — specs/20261017-business-process-impact.
//
// The catalog of business processes (administrators), the per-incident "this process is affected" report
// (members), and the computation that turns an incident into the list of processes it touches.
//
// The computation is the pure `computeBusinessImpact` in @landfall/architecture-map. This service only
// gathers its inputs (two tenant-scoped reads plus the incident's own timeline) and holds no state, so any
// replica gives the same answer.
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AppConfigService } from '@landfall/config';
import { BUSINESS_IMPACT_UPDATE_RULE, isHumanOnlyChannel } from '@landfall/comms';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { redactText } from '@landfall/edge-redaction';
import { projectWidgets } from '@landfall/widget-catalog';
import {
  ARCHITECTURE_MAP_STORE,
  PROCESS_IMPACT_REPORTED,
  computeBusinessImpact,
  findObservedElement,
  normalizeElementKey,
  normalizeProcessProfile,
  projectImpactReports,
  projectImpactWindows,
  businessUpdateMessage,
  businessUpdateState,
  triggerEntityOf,
  rollUpLevel,
  catalogFindings,
  type CatalogFinding,
  projectPeakLevels,
  projectSloBurnEvidence,
  sloBurnCrossing,
  PROCESS_SLO_BURN_OBSERVED,
  type ImpactLevel,
  type ArchitectureElement,
  type ArchitectureMapStore,
  type BusinessImpact,
  type ProcessProfile,
} from '@landfall/architecture-map';
import { isUuid } from '../common/is-uuid';
import { IncidentsService } from '../incidents/incidents.service';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';
import { ProcessSloBindingsRepository } from './process-slo-bindings.repository';
import { ProcessSubscriptionsRepository } from './process-subscriptions.repository';
import { CommsService } from '../comms/comms.service';
import type { BusinessImpactRecordSection } from '@landfall/scribe';

export const QUESTIONNAIRE_LIMITS = { maxAnswers: 10, maxLinesPerAnswer: 20, maxLines: 50, maxTitle: 120, maxQuestion: 200 } as const;

export interface ProcessView {
  id: string;
  title: string;
  summary: string;
  /** `established` once documented or confirmed by an administrator; `unconfirmed` while inferred. */
  confidence: ArchitectureElement['confidence'];
  profile: ProcessProfile;
  links: Array<{ id: string; toElementId: string; toTitle: string; confidence: ArchitectureElement['confidence'] }>;
  /** specs/20261017-business-impact-v2 slice 2: the SLOs that measure this process. */
  slos: Array<{ sloId: string; name: string; authoritative: boolean }>;
  /** slice 4: what would make this process less useful in an incident (suggestions; nothing is changed). */
  findings: CatalogFinding[];
  /** slice 6: channels that get an automatic update when this process is confirmed affected or works again. */
  subscriptions: string[];
}

export interface IncidentBusinessImpact {
  impact: BusinessImpact;
  /** Processes the signed-in member has reported as affected, so the widget can offer Withdraw. */
  myReports: string[];
  /** The level of each of the member's own reports (`null`: no level stated). specs/20261017-business-impact-v2. */
  myLevels: Record<string, ImpactLevel | null>;
  /** slice 3: the organization's other processes, so a member can report one that no link reached. */
  otherProcesses: Array<{ id: string; title: string }>;
}

/** slice 3: how a process's predictions held up across recent closed incidents. */
export interface ProcessCalibration {
  processId: string;
  title: string;
  /** Closed incidents in which it was shown at risk and never reported affected. */
  predictedNotHurt: number;
  /** Closed incidents in which it was shown affected through a link. */
  hurtMapped: number;
  /** Closed incidents in which it was reported affected although no link reached it. */
  hurtUnmapped: number;
  /** A suggestion for an administrator; nothing is changed automatically. */
  review: 'soft-dependency' | 'missing-link' | null;
}

/** slice 5: one process across every open incident. */
export interface BusinessStatusEntry {
  processId: string;
  title: string;
  tier: number | null;
  owner: string | null;
  /** `affected` when shown affected in at least one open incident; otherwise `at-risk`. */
  state: 'affected' | 'at-risk';
  /** The worst current level across the incidents that show it affected (`null`: not stated). */
  level: ImpactLevel | null;
  /** True when at least one incident shows it affected AND established. */
  established: boolean;
  incidents: Array<{ incidentId: string; displayId: string; title: string | null; label: 'observed' | 'at-risk'; level: ImpactLevel | null }>;
}

export interface BusinessStatusView {
  openIncidents: number;
  processes: BusinessStatusEntry[];
}

export interface CalibrationView {
  incidentsConsidered: number;
  processes: ProcessCalibration[];
}

interface TimelineRow {
  type: string;
  payload?: Record<string, unknown> | null;
  seq?: number;
  occurredAt?: string | Date | null;
}

const redact = (s: string): string => redactText(s).value;

/** The system actor automatic business-impact updates are drafted and sent under. */
export const BUSINESS_IMPACT_ACTOR = 'business-impact';

/**
 * A subscribed channel, checked before any row is written: trimmed, 1 to 200 characters, no whitespace or control
 * characters inside, and never a channel only a person's own approval may open (constitution v2.3.2 and v2.3.3).
 */
function cleanChannel(raw: string): string {
  const channel = typeof raw === 'string' ? raw.trim() : '';
  if (!channel || channel.length > 200) throw new BadRequestException('channel must be 1 to 200 characters');
  if (/[\s\u0000-\u001f\u007f]/.test(channel)) throw new BadRequestException('channel must not contain spaces or control characters');
  if (isHumanOnlyChannel(channel)) throw new BadRequestException('a paging or work-tracker channel needs a person to approve every message, so it cannot be subscribed');
  return channel;
}

/** How far before the incident was opened a member may say the impact began (harm often precedes detection). */
export const MAX_BACKDATE_BEFORE_OPEN_MS = 24 * 60 * 60_000;

/**
 * A member's "it began at" time, checked against the incident: a real time, not in the future (a minute of clock
 * skew allowed), and no more than MAX_BACKDATE_BEFORE_OPEN_MS before the incident was opened. Anything else is a 400,
 * because a wrong start time silently moves the recovery clock that a manager reads.
 */
function validStartedAt(raw: string, timeline: readonly TimelineRow[]): string {
  const t = Date.parse(raw);
  if (Number.isNaN(t)) throw new BadRequestException('startedAt is not a time');
  if (t > Date.now() + 60_000) throw new BadRequestException('startedAt is in the future');
  const opened = timeline.reduce<number | null>((min, e) => {
    const at = e.occurredAt ? Date.parse(e.occurredAt instanceof Date ? e.occurredAt.toISOString() : e.occurredAt) : NaN;
    return Number.isNaN(at) ? min : min === null ? at : Math.min(min, at);
  }, null);
  if (opened !== null && t < opened - MAX_BACKDATE_BEFORE_OPEN_MS) throw new BadRequestException('startedAt is more than a day before the incident opened');
  return new Date(t).toISOString();
}

/** How many of an organization's most recent closed incidents calibration reads. */
export const CALIBRATION_INCIDENTS = 30;
/** Predicted at risk this many times, never hurt: suggest reviewing the link as a possibly soft dependency. */
export const SOFT_DEPENDENCY_THRESHOLD = 3;

/** The record's words for one piece of evidence; the same wording family as the brief and the room. */
function recordEvidenceText(e: BusinessImpact['entries'][number]['evidence'][number]): string {
  if (e.kind === 'member-report') return `reported by ${e.by}`;
  if (e.kind === 'slo-burn') return `${e.slo} error budget burned ${e.burnMultiple}x faster than allowed`;
  return 'noted in a finding in the room';
}

/** How many of an organization's newest open incidents an SLO burn is checked against. */
export const OPEN_INCIDENT_SCAN = 25;

async function requireTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const id = await resolveTenantIdBySlug(prisma, slug);
  if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
  return id;
}

@Injectable()
export class BusinessImpactService {
  private readonly logger = new Logger(BusinessImpactService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    @Inject(ARCHITECTURE_MAP_STORE) private readonly store: ArchitectureMapStore,
    // specs/20261017-business-impact-v2 slice 2. Optional so a test that does not exercise SLO bindings can omit it.
    @Optional() private readonly sloBindings?: ProcessSloBindingsRepository,
    // slice 6: subscriptions and the comms gate. CommsService is resolved lazily through ModuleRef (the repo's idiom
    // for an optional feature) so this module takes no constructor edge to comms. All optional for focused tests.
    @Optional() private readonly subscriptions?: ProcessSubscriptionsRepository,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly config?: AppConfigService,
  ) {}

  // ── the computation ──────────────────────────────────────────────────────

  /** Pure given the timeline: used by the manager brief (which already read the timeline) and the widget route. */
  async computeFromTimeline(tenantId: string, events: readonly TimelineRow[], opts: { asOf?: string } = {}): Promise<BusinessImpact> {
    const [elements, relationships, profiles] = await Promise.all([
      this.store.listActiveElements(tenantId, { includeProcesses: true }),
      this.store.listActiveRelationships(tenantId, { includeProcesses: true }),
      this.store.listProcessProfiles(tenantId),
    ]);

    // What the incident touches: the entities of its canvas widgets, resolved to map elements by key then title.
    const technical = elements.filter((e) => e.elementType !== 'business_process');
    const widgetEvents = events.map((e) => ({ seq: e.seq, type: e.type, payload: e.payload ?? {} }));
    const affected = new Set<string>();
    for (const w of projectWidgets(widgetEvents as never)) {
      if (w.status === 'failed' || !w.entity) continue;
      const hit = findObservedElement(technical, { key: w.entity.id, title: w.entity.label ?? w.entity.id });
      if (hit) affected.add(hit.id);
    }
    // specs/20261017-business-impact-v2: and the resource the triggering alert named, resolved the same way.
    const trigger = triggerEntityOf(events);
    if (trigger) {
      const hit = findObservedElement(technical, { key: trigger.id, title: trigger.label ?? trigger.id });
      if (hit) affected.add(hit.id);
    }

    return computeBusinessImpact({
      elements,
      relationships,
      affectedElementIds: [...affected],
      // Evidence is shown by the reporter's name, so that is what the traversal is handed as `reportedBy`.
      reports: projectImpactReports(events).map((r) => ({ processId: r.processId, reportedBy: r.reportedByName, ...(r.level ? { level: r.level } : {}) })),
      // specs/20261017-business-impact-v2: when each process's reported impact started and ended. The manager
      // brief passes no `asOf`, so its output stays a pure function of the timeline; the room passes now.
      windows: projectImpactWindows(events),
      ...(opts.asOf ? { asOf: opts.asOf } : {}),
      // slice 2: bound SLOs the server saw burning fast during this incident, recorded as timeline events.
      signals: projectSloBurnEvidence(events),
      // v1: no claim carries a typed process entity yet, so claim evidence is not wired (research.md R4).
      claims: [],
      profiles,
    });
  }

  async forIncident(slug: string, incidentId: string, memberId: string): Promise<IncidentBusinessImpact> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const events = await this.incidents.getTimeline(slug, incidentId);
    const impact = await this.computeFromTimeline(tenantId, events as unknown as TimelineRow[], { asOf: new Date().toISOString() });
    const mine = projectImpactReports(events as unknown as TimelineRow[]).filter((r) => r.reportedBy === memberId);
    const shown = new Set(impact.entries.map((e) => e.processId));
    const otherProcesses =
      impact.state === 'not-known'
        ? []
        : (await this.store.listActiveElements(tenantId, { includeProcesses: true }))
            .filter((e) => e.elementType === 'business_process' && !shown.has(e.id))
            .map((e) => ({ id: e.id, title: e.title }))
            .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
    return { impact, myReports: mine.map((r) => r.processId), myLevels: Object.fromEntries(mine.map((r) => [r.processId, r.level])), otherProcesses };
  }

  // ── after the incident (specs/20261017-business-impact-v2 slice 3) ────────

  /**
   * The Business impact section of the post-incident record, from the same projections the room uses. No current
   * time is passed, so it is a pure function of the timeline and the catalog; an impact still open when the record is
   * built says so instead of being judged against a clock.
   */
  async recordSection(slug: string, events: readonly TimelineRow[]): Promise<BusinessImpactRecordSection | null> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const impact = await this.computeFromTimeline(tenantId, events);
    if (impact.state === 'not-known') return null;
    const peaks = projectPeakLevels(events);
    // When the incident was opened: the earliest event. An impact that began before it was noticed late.
    const opened = events.reduce<number | null>((min, ev) => {
      const at = ev.occurredAt ? Date.parse(ev.occurredAt instanceof Date ? ev.occurredAt.toISOString() : ev.occurredAt) : NaN;
      return Number.isNaN(at) ? min : min === null ? at : Math.min(min, at);
    }, null);
    const affected = impact.entries
      .filter((e) => e.label === 'observed')
      .map((e) => {
        const w = e.impactWindow ?? null;
        const minutes = w?.endedAt ? Math.max(0, Math.round((Date.parse(w.endedAt) - Date.parse(w.startedAt)) / 60_000)) : undefined;
        return {
          title: e.title,
          peakLevel: peaks.get(e.processId) ?? null,
          restored: e.level === 'restored',
          established: e.established,
          ...(w ? { startedAt: w.startedAt } : {}),
          ...(w?.endedAt ? { endedAt: w.endedAt } : {}),
          ...(typeof minutes === 'number' && Number.isFinite(minutes) ? { durationMinutes: minutes } : {}),
          ...(typeof e.rtoMinutes === 'number' ? { rtoMinutes: e.rtoMinutes } : {}),
          ...(e.recovery ? { recovery: e.recovery.state === 'running' ? ('open' as const) : e.recovery.state } : {}),
          ...(w && opened !== null && Date.parse(w.startedAt) < opened ? { detectedAfterMinutes: Math.round((opened - Date.parse(w.startedAt)) / 60_000) } : {}),
          evidence: e.evidence.map(recordEvidenceText),
          mapped: e.mapped !== false,
        };
      });
    return {
      affected,
      predictedNotHurt: impact.entries.filter((e) => e.label === 'at-risk').map((e) => e.title),
      unmapped: impact.entries.filter((e) => e.mapped === false).map((e) => e.title),
    };
  }

  /**
   * How each process's predictions held up across the organization's most recent closed incidents (at most
   * CALIBRATION_INCIDENTS), computed against the CURRENT catalog. A process predicted at risk several times and never
   * reported hurt is suggested for review as a possibly soft dependency; one reported hurt without a link is
   * suggested for a missing link. Suggestions only: no link is changed or deleted by this.
   */
  async calibration(slug: string): Promise<CalibrationView> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const closed = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incident.findMany({
        where: { tenantId, status: { in: ['resolved', 'closed', 'archived'] } },
        orderBy: { createdAt: 'desc' },
        take: CALIBRATION_INCIDENTS,
        select: { id: true },
      }),
    );
    const counts = new Map<string, { title: string; predictedNotHurt: number; hurtMapped: number; hurtUnmapped: number }>();
    const processes = (await this.store.listActiveElements(tenantId, { includeProcesses: true })).filter((e) => e.elementType === 'business_process');
    for (const p of processes) counts.set(p.id, { title: p.title, predictedNotHurt: 0, hurtMapped: 0, hurtUnmapped: 0 });

    let considered = 0;
    for (const incident of closed) {
      const events = (await this.incidents.getTimeline(slug, incident.id)) as unknown as TimelineRow[];
      const impact = await this.computeFromTimeline(tenantId, events);
      if (impact.state === 'not-known') continue;
      considered++;
      for (const e of impact.entries) {
        const c = counts.get(e.processId);
        if (!c) continue;
        if (e.label === 'at-risk') c.predictedNotHurt++;
        else if (e.mapped === false) c.hurtUnmapped++;
        else c.hurtMapped++;
      }
    }
    return {
      incidentsConsidered: considered,
      processes: [...counts.entries()]
        .map(([processId, c]) => ({
          processId,
          ...c,
          review:
            c.hurtUnmapped > 0
              ? ('missing-link' as const)
              : c.predictedNotHurt >= SOFT_DEPENDENCY_THRESHOLD && c.hurtMapped === 0
                ? ('soft-dependency' as const)
                : null,
        }))
        .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : a.processId < b.processId ? -1 : 1)),
    };
  }

  /**
   * slice 5: the business status of the organization right now. Every process shown affected or at risk in any of
   * the OPEN_INCIDENT_SCAN newest open incidents, with the worst current level across them and the rooms to open.
   * Read-only, and the same projection the room uses, so the two can never disagree.
   */
  async businessStatus(slug: string): Promise<BusinessStatusView> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const [org, open] = await Promise.all([
      withTenant(this.prisma, tenantId, (tx) => tx.organization.findUnique({ where: { id: tenantId }, select: { name: true } })),
      withTenant(this.prisma, tenantId, (tx) =>
        tx.incident.findMany({
          where: { tenantId, OR: [{ status: null }, { status: { notIn: ['resolved', 'closed', 'archived'] } }] },
          orderBy: { createdAt: 'desc' },
          take: OPEN_INCIDENT_SCAN,
          select: { id: true, number: true, title: true },
        }),
      ),
    ]);
    const byProcess = new Map<string, BusinessStatusEntry>();
    for (const incident of open) {
      const events = (await this.incidents.getTimeline(slug, incident.id)) as unknown as TimelineRow[];
      const impact = await this.computeFromTimeline(tenantId, events);
      for (const e of impact.entries) {
        const cur =
          byProcess.get(e.processId) ??
          ({ processId: e.processId, title: e.title, tier: e.tier, owner: e.owner, state: 'at-risk', level: null, established: false, incidents: [] } as BusinessStatusEntry);
        const level = e.label === 'observed' ? (e.level ?? null) : null;
        cur.incidents.push({ incidentId: incident.id, displayId: formatIncidentDisplayId(org?.name ?? '', incident.number), title: incident.title, label: e.label, level });
        if (e.label === 'observed' && e.level !== 'restored') {
          cur.state = 'affected';
          cur.established = cur.established || e.established;
          cur.level = rollUpLevel([cur.level, level].filter((l): l is ImpactLevel => l !== null));
        }
        byProcess.set(e.processId, cur);
      }
    }
    const rank = (p: BusinessStatusEntry): number => (p.state === 'affected' ? 0 : 10) + (p.level === 'full' ? 0 : p.level === 'partial' ? 1 : p.level === 'degraded' ? 2 : 3);
    return {
      openIncidents: open.length,
      processes: [...byProcess.values()].sort(
        (a, b) => rank(a) - rank(b) || (a.tier ?? 9) - (b.tier ?? 9) || (a.title < b.title ? -1 : a.title > b.title ? 1 : a.processId < b.processId ? -1 : 1),
      ),
    };
  }

  // ── a member reports (or withdraws) impact ───────────────────────────────

  async reportImpact(
    slug: string,
    incidentId: string,
    input: { processId: string; withdrawn?: boolean; level?: ImpactLevel; startedAt?: string },
    member: { id: string; displayName: string },
  ): Promise<void> {
    if (!isUuid(input.processId)) throw new NotFoundException('process not found');
    const tenantId = await requireTenantId(this.prisma, slug);
    const process = await this.store.getElement(tenantId, input.processId);
    if (!process || process.elementType !== 'business_process' || process.status !== 'active') throw new NotFoundException('process not found');

    for (let attempt = 0; attempt < 6; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      const startedAt = input.startedAt && !input.withdrawn && input.level !== 'restored' ? validStartedAt(input.startedAt, timeline as unknown as TimelineRow[]) : undefined;
      const mine = projectImpactReports(timeline as unknown as TimelineRow[]).find((r) => r.processId === process.id && r.reportedBy === member.id);
      // At most once per state: the same report twice, or withdrawing nothing, is a no-op, not a second event.
      // A report at a different level, or one that says when it began, is a new state (specs/20261017-business-impact-v2).
      if (input.withdrawn ? !mine : mine && mine.level === (input.level ?? null) && !startedAt) return;
      const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          {
            type: PROCESS_IMPACT_REPORTED,
            expectedSeq,
            payload: {
              processId: process.id,
              processTitle: process.title,
              reportedBy: member.id,
              reportedByName: member.displayName,
              ...(input.withdrawn ? { withdrawn: true } : input.level ? { level: input.level } : {}),
              ...(startedAt ? { startedAt } : {}),
            },
          },
          'business-impact',
        );
        await this.notifySubscribers(slug, incidentId);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not record the report after retries');
  }

  // ── the catalog ──────────────────────────────────────────────────────────

  async listProcesses(slug: string): Promise<ProcessView[]> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const [elements, relationships, profiles, bindings, sloNames, subs] = await Promise.all([
      this.store.listActiveElements(tenantId, { includeProcesses: true }),
      this.store.listActiveRelationships(tenantId, { includeProcesses: true }),
      this.store.listProcessProfiles(tenantId),
      this.sloBindings ? this.sloBindings.list(tenantId) : Promise.resolve([]),
      this.sloBindings ? this.sloNames(tenantId) : Promise.resolve(new Map<string, string>()),
      this.subscriptions ? this.subscriptions.list(tenantId) : Promise.resolve([]),
    ]);
    const byId = new Map(elements.map((e) => [e.id, e] as const));
    return elements
      .filter((e) => e.elementType === 'business_process')
      .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : a.id < b.id ? -1 : 1))
      .map((p) => ({
        id: p.id,
        title: p.title,
        summary: p.summary,
        confidence: p.confidence,
        profile: profiles[p.id] ?? { owner: null, criticalityTier: null, rtoMinutes: null, workaround: null, affectedWho: null },
        links: relationships
          .filter((r) => r.fromElementId === p.id && byId.has(r.toElementId))
          .map((r) => ({ id: r.id, toElementId: r.toElementId, toTitle: byId.get(r.toElementId)!.title, confidence: r.confidence }))
          .sort((a, b) => (a.toTitle < b.toTitle ? -1 : a.toTitle > b.toTitle ? 1 : 0)),
        slos: bindings
          .filter((b) => b.elementId === p.id && sloNames.has(b.sloId))
          .map((b) => ({ sloId: b.sloId, name: sloNames.get(b.sloId)!, authoritative: b.authoritative }))
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
      }))
      .map((v) => ({
        ...v,
        findings: catalogFindings({ profile: v.profile, links: v.links }),
        subscriptions: subs.filter((x) => x.elementId === v.id).map((x) => x.channel),
      }));
  }

  // ── subscriptions (specs/20261017-business-impact-v2 slice 6) ────────────

  /**
   * Administrators: subscribe a channel to a process. The subscription is the approved rule (constitution v2.3.3),
   * so a channel that only a person's own approval may open (PagerDuty, Opsgenie, Jira) is refused here, before any
   * row exists.
   */
  async subscribe(slug: string, processId: string, rawChannel: string, userId: string): Promise<{ added: boolean }> {
    if (!this.subscriptions) throw new NotFoundException('not available');
    const channel = cleanChannel(rawChannel);
    const { tenantId, element } = await this.requireProcess(slug, processId);
    return { added: await this.subscriptions.add(tenantId, element.id, channel, isUuid(userId) ? userId : null) };
  }

  async unsubscribe(slug: string, processId: string, rawChannel: string): Promise<void> {
    if (!this.subscriptions) throw new NotFoundException('subscription not found');
    const { tenantId, element } = await this.requireProcess(slug, processId);
    if (!(await this.subscriptions.remove(tenantId, element.id, rawChannel.trim()))) throw new NotFoundException('subscription not found');
  }

  /**
   * After anything that can change what a process's subscribers should hear (a member report, an SLO burn), send
   * each subscribed channel ONE update per state change of each established, observed process: confirmed affected
   * at a level, a different level, or working again. The draft is at most once per (incident, process, channel,
   * state), so a retry or a second replica never sends twice; it is approved under the named rule and sent through
   * the one comms gate (which keeps a practice room and an organization without real egress simulated). Never
   * throws: a failed update is logged, and the report that triggered it still stands.
   */
  async notifySubscribers(slug: string, incidentId: string): Promise<number> {
    if (!this.subscriptions || !this.moduleRef) return 0;
    try {
      const tenantId = await requireTenantId(this.prisma, slug);
      const subs = await this.subscriptions.list(tenantId);
      if (subs.length === 0) return 0;
      const events = (await this.incidents.getTimeline(slug, incidentId)) as unknown as TimelineRow[];
      const impact = await this.computeFromTimeline(tenantId, events);
      const due = impact.entries.filter((e) => businessUpdateState(e) !== null && subs.some((x) => x.elementId === e.processId));
      if (due.length === 0) return 0;
      const comms = this.moduleRef.get(CommsService, { strict: false });
      const displayId = await this.incidents.getDisplayId(slug, incidentId);
      const base = this.config?.webBaseUrl?.replace(/\/$/, '');
      const roomUrl = base ? `${base}/o/${slug}/incidents/${incidentId}` : undefined;
      let sent = 0;
      for (const e of due) {
        const state = businessUpdateState(e)!;
        const body = businessUpdateMessage({ incidentDisplayId: displayId, entry: e, ...(roomUrl ? { roomUrl } : {}) });
        if (!body) continue;
        for (const sub of subs.filter((x) => x.elementId === e.processId)) {
          try {
            const drafted = await comms.draftOnce(slug, incidentId, {
              idempotencyKey: `business-impact:${e.processId}:${sub.channel}:${state}`,
              channel: sub.channel,
              body,
              kind: 'business-impact-update',
              extra: { processId: e.processId, state },
              actor: { type: 'system', id: BUSINESS_IMPACT_ACTOR },
            });
            if (drafted.status !== 'drafted') continue; // already announced (or in flight on another replica)
            await comms.approveByRule(slug, incidentId, drafted.messageId, drafted.version, BUSINESS_IMPACT_UPDATE_RULE);
            const r = await comms.send(slug, incidentId, BUSINESS_IMPACT_ACTOR, drafted.messageId);
            if (r.status === 'sent') sent++;
          } catch (err) {
            this.logger.warn(`business impact update not sent to a subscriber: ${(err as Error).message}`);
          }
        }
      }
      return sent;
    } catch (err) {
      this.logger.warn(`business impact updates not evaluated: ${(err as Error).message}`);
      return 0;
    }
  }

  // ── SLO evidence (specs/20261017-business-impact-v2 slice 2) ─────────────

  private async sloNames(tenantId: string): Promise<Map<string, string>> {
    const rows = await withTenant(this.prisma, tenantId, (tx) => tx.sloDefinition.findMany({ where: { tenantId }, select: { id: true, name: true } }));
    return new Map(rows.map((r) => [r.id, r.name] as const));
  }

  /** Administrators: bind a process to one of the organization's SLOs (or change whether the binding is authoritative). */
  async bindSlo(slug: string, processId: string, sloId: string, authoritative: boolean): Promise<void> {
    if (!this.sloBindings) throw new NotFoundException('not available');
    const { tenantId, element } = await this.requireProcess(slug, processId);
    if (!isUuid(sloId) || !(await this.sloNames(tenantId)).has(sloId)) throw new NotFoundException('SLO not found');
    await this.sloBindings.upsert(tenantId, { elementId: element.id, sloId, authoritative });
  }

  async unbindSlo(slug: string, processId: string, sloId: string): Promise<void> {
    const tenantId = await requireTenantId(this.prisma, slug);
    if (!this.sloBindings || !isUuid(processId) || !isUuid(sloId)) throw new NotFoundException('binding not found');
    if (!(await this.sloBindings.remove(tenantId, processId, sloId))) throw new NotFoundException('binding not found');
  }

  /**
   * Called by the SLO evaluator after each evaluation. When a bound SLO crosses a fast-burn threshold, append one
   * `process.slo_burn_observed` to every open incident (newest first, at most OPEN_INCIDENT_SCAN) that reaches a
   * process bound to it, once per (process, SLO) per incident. From then on the burn is an ordinary fact in that
   * incident's timeline, which is what keeps the brief a pure projection. Never throws into the evaluator.
   */
  async onSloEvaluated(tenantId: string, slo: { id: string; name: string }, windows: readonly { label: string; burnMultiple: number | null }[]): Promise<number> {
    if (!this.sloBindings) return 0;
    const crossing = sloBurnCrossing(windows);
    if (!crossing) return 0;
    const bindings = await this.sloBindings.listForSlo(tenantId, slo.id);
    if (bindings.length === 0) return 0;

    const org = await withTenant(this.prisma, tenantId, (tx) => tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }));
    if (!org) return 0;
    const open = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incident.findMany({
        where: { tenantId, OR: [{ status: null }, { status: { notIn: ['resolved', 'closed', 'archived'] } }] },
        orderBy: { createdAt: 'desc' },
        take: OPEN_INCIDENT_SCAN,
        select: { id: true },
      }),
    );

    let appended = 0;
    for (const incident of open) {
      try {
        const added = await this.recordBurn(org.slug, tenantId, incident.id, slo, crossing, bindings);
        appended += added;
        if (added > 0) await this.notifySubscribers(org.slug, incident.id);
      } catch (e) {
        this.logger.warn(`SLO burn not recorded on an incident: ${(e as Error).message}`);
      }
    }
    return appended;
  }

  private async recordBurn(
    slug: string,
    tenantId: string,
    incidentId: string,
    slo: { id: string; name: string },
    crossing: { window: 'fast' | 'slow'; burnMultiple: number },
    bindings: readonly { elementId: string; authoritative: boolean }[],
  ): Promise<number> {
    let appended = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      const timeline = (await this.incidents.getTimeline(slug, incidentId)) as unknown as TimelineRow[];
      const impact = await this.computeFromTimeline(tenantId, timeline);
      const reached = new Map(impact.entries.map((e) => [e.processId, e.title] as const));
      const already = new Set(projectSloBurnEvidence(timeline).filter((g) => g.sloId === slo.id).map((g) => g.processId));
      const due = bindings.filter((b) => reached.has(b.elementId) && !already.has(b.elementId));
      if (due.length === 0) return appended;
      const b = due[0];
      const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          {
            type: PROCESS_SLO_BURN_OBSERVED,
            expectedSeq,
            payload: {
              processId: b.elementId,
              processTitle: reached.get(b.elementId),
              sloId: slo.id,
              sloName: slo.name,
              burnMultiple: crossing.burnMultiple,
              window: crossing.window,
              authoritative: b.authoritative,
            },
          },
          'business-impact',
        );
        appended++;
        attempt = -1; // one event per binding; re-read and look for the next due binding
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
      }
    }
    return appended;
  }

  async createProcess(slug: string, input: { title?: unknown; summary?: unknown; profile?: unknown }, userId: string): Promise<ProcessView> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const title = cleanTitle(input.title);
    const summary = typeof input.summary === 'string' ? redact(input.summary.trim().slice(0, 1000)) : '';
    const profile = normalizeProcessProfile(input.profile, redact);
    if (!profile.ok) throw new BadRequestException(profile.reason);

    const key = normalizeElementKey(title);
    const existing = await this.store.findElementByKey(tenantId, 'business_process', key);
    if (existing && existing.status !== 'deleted') throw new ConflictException('a process with this name already exists');

    const { element, conflict } = await this.store.upsertElement(tenantId, { elementType: 'business_process', elementKey: key, title, summary, confidence: 'established' }, `user:${userId}`, null);
    if (conflict) throw new ConflictException('a conflicting process already exists');
    await this.store.correctElement(tenantId, element.id, { createdByUserId: userId }, userId);
    await this.store.setProcessProfile(tenantId, element.id, profile.profile, `user:${userId}`);
    return this.oneProcess(slug, element.id);
  }

  async updateProcess(slug: string, processId: string, input: { title?: unknown; summary?: unknown; profile?: unknown }, userId: string): Promise<ProcessView> {
    const { tenantId } = await this.requireProcess(slug, processId);
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) {
      patch.title = cleanTitle(input.title);
      patch.elementKey = normalizeElementKey(patch.title as string);
    }
    if (input.summary !== undefined) patch.summary = typeof input.summary === 'string' ? redact(input.summary.trim().slice(0, 1000)) : '';
    if (Object.keys(patch).length) await this.store.correctElement(tenantId, processId, patch, userId);
    if (input.profile !== undefined) {
      const profile = normalizeProcessProfile(input.profile, redact);
      if (!profile.ok) throw new BadRequestException(profile.reason);
      await this.store.setProcessProfile(tenantId, processId, profile.profile, `user:${userId}`);
    }
    return this.oneProcess(slug, processId);
  }

  /** An administrator vouches for an inferred process. It never goes back to unconfirmed on its own. */
  async confirmProcess(slug: string, processId: string, userId: string): Promise<ProcessView> {
    const { tenantId } = await this.requireProcess(slug, processId);
    await this.store.correctElement(tenantId, processId, { confidence: 'established' }, userId);
    return this.oneProcess(slug, processId);
  }

  async createLink(slug: string, input: { processId?: unknown; dependsOnElementId?: unknown }, userId: string): Promise<{ id: string }> {
    if (!isUuid(input.processId) || !isUuid(input.dependsOnElementId)) throw new BadRequestException('processId and dependsOnElementId must be ids');
    if (input.processId === input.dependsOnElementId) throw new BadRequestException('a process cannot depend on itself');
    const { tenantId } = await this.requireProcess(slug, input.processId);
    const target = await this.store.getElement(tenantId, input.dependsOnElementId);
    if (!target || target.status !== 'active') throw new NotFoundException('the resource to depend on was not found');
    const { relationship, conflict } = await this.store.upsertRelationship(
      tenantId,
      { fromElementId: input.processId, toElementId: input.dependsOnElementId, relationshipType: 'depends_on', confidence: 'established' },
      `user:${userId}`,
      null,
    );
    if (conflict) throw new ConflictException('a conflicting link already exists');
    await this.store.correctRelationship(tenantId, relationship.id, { createdByUserId: userId }, userId);
    return { id: relationship.id };
  }

  async confirmLink(slug: string, linkId: string, userId: string): Promise<void> {
    const tenantId = await this.requireProcessLink(slug, linkId);
    await this.store.correctRelationship(tenantId, linkId, { confidence: 'established' }, userId);
  }

  async deleteLink(slug: string, linkId: string, userId: string): Promise<void> {
    const tenantId = await this.requireProcessLink(slug, linkId);
    await this.store.correctRelationship(tenantId, linkId, { status: 'deleted' }, userId);
  }

  /**
   * The fixed-question intake (research.md R7): each answer line becomes ONE candidate process, `unconfirmed`.
   * No model call, so it cannot invent a process the person did not type. Names already in the catalog are skipped.
   */
  async importQuestionnaire(slug: string, input: { answers?: unknown }, userId: string): Promise<{ created: string[]; skipped: string[] }> {
    const tenantId = await requireTenantId(this.prisma, slug);
    if (!Array.isArray(input.answers)) throw new BadRequestException('answers must be a list');
    if (input.answers.length > QUESTIONNAIRE_LIMITS.maxAnswers) throw new BadRequestException(`at most ${QUESTIONNAIRE_LIMITS.maxAnswers} answers`);

    const created: string[] = [];
    const skipped: string[] = [];
    let total = 0;
    for (const a of input.answers as Array<{ question?: unknown; lines?: unknown }>) {
      const question = typeof a?.question === 'string' ? redact(a.question.trim().slice(0, QUESTIONNAIRE_LIMITS.maxQuestion)) : '';
      const lines = Array.isArray(a?.lines) ? (a.lines as unknown[]).slice(0, QUESTIONNAIRE_LIMITS.maxLinesPerAnswer) : [];
      for (const raw of lines) {
        if (typeof raw !== 'string' || !raw.trim()) continue;
        if (++total > QUESTIONNAIRE_LIMITS.maxLines) throw new BadRequestException(`at most ${QUESTIONNAIRE_LIMITS.maxLines} lines in total`);
        const title = redact(raw.trim().slice(0, QUESTIONNAIRE_LIMITS.maxTitle));
        const key = normalizeElementKey(title);
        const existing = await this.store.findElementByKey(tenantId, 'business_process', key);
        if (existing && existing.status !== 'deleted') {
          skipped.push(title);
          continue;
        }
        const { element } = await this.store.upsertElement(
          tenantId,
          { elementType: 'business_process', elementKey: key, title, summary: question ? `Suggested from: ${question}` : '', confidence: 'unconfirmed' },
          `user:${userId}`,
          null,
        );
        created.push(element.title);
      }
    }
    return { created, skipped };
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private async requireProcess(slug: string, processId: string): Promise<{ tenantId: string; element: ArchitectureElement }> {
    if (!isUuid(processId)) throw new NotFoundException('process not found');
    const tenantId = await requireTenantId(this.prisma, slug);
    const element = await this.store.getElement(tenantId, processId);
    // A process of another tenant is invisible to this tenant's read, so it is the same 404 as an unknown id.
    if (!element || element.elementType !== 'business_process' || element.status === 'deleted') throw new NotFoundException('process not found');
    return { tenantId, element };
  }

  private async requireProcessLink(slug: string, linkId: string): Promise<string> {
    if (!isUuid(linkId)) throw new NotFoundException('link not found');
    const tenantId = await requireTenantId(this.prisma, slug);
    const link = await this.store.getRelationship(tenantId, linkId);
    if (!link || link.status === 'deleted') throw new NotFoundException('link not found');
    const from = await this.store.getElement(tenantId, link.fromElementId);
    if (!from || from.elementType !== 'business_process') throw new NotFoundException('link not found');
    return tenantId;
  }

  private async oneProcess(slug: string, processId: string): Promise<ProcessView> {
    const found = (await this.listProcesses(slug)).find((p) => p.id === processId);
    if (!found) throw new NotFoundException('process not found');
    return found;
  }
}

function cleanTitle(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new BadRequestException('title is required');
  const title = redact(raw.trim());
  if (title.length > QUESTIONNAIRE_LIMITS.maxTitle) throw new BadRequestException(`title is longer than ${QUESTIONNAIRE_LIMITS.maxTitle} characters`);
  return title;
}
