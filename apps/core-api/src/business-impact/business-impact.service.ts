// business-impact.service.ts — specs/20261017-business-process-impact.
//
// The catalog of business processes (administrators), the per-incident "this process is affected" report
// (members), and the computation that turns an incident into the list of processes it touches.
//
// The computation is the pure `computeBusinessImpact` in @landfall/architecture-map. This service only
// gathers its inputs (two tenant-scoped reads plus the incident's own timeline) and holds no state, so any
// replica gives the same answer.
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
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
  type ImpactLevel,
  type ArchitectureElement,
  type ArchitectureMapStore,
  type BusinessImpact,
  type ProcessProfile,
} from '@landfall/architecture-map';
import { isUuid } from '../common/is-uuid';
import { IncidentsService } from '../incidents/incidents.service';

export const QUESTIONNAIRE_LIMITS = { maxAnswers: 10, maxLinesPerAnswer: 20, maxLines: 50, maxTitle: 120, maxQuestion: 200 } as const;

export interface ProcessView {
  id: string;
  title: string;
  summary: string;
  /** `established` once documented or confirmed by an administrator; `unconfirmed` while inferred. */
  confidence: ArchitectureElement['confidence'];
  profile: ProcessProfile;
  links: Array<{ id: string; toElementId: string; toTitle: string; confidence: ArchitectureElement['confidence'] }>;
}

export interface IncidentBusinessImpact {
  impact: BusinessImpact;
  /** Processes the signed-in member has reported as affected, so the widget can offer Withdraw. */
  myReports: string[];
  /** The level of each of the member's own reports (`null`: no level stated). specs/20261017-business-impact-v2. */
  myLevels: Record<string, ImpactLevel | null>;
}

interface TimelineRow {
  type: string;
  payload?: Record<string, unknown> | null;
  seq?: number;
  occurredAt?: string | Date | null;
}

const redact = (s: string): string => redactText(s).value;

async function requireTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const id = await resolveTenantIdBySlug(prisma, slug);
  if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
  return id;
}

@Injectable()
export class BusinessImpactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    @Inject(ARCHITECTURE_MAP_STORE) private readonly store: ArchitectureMapStore,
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
    return { impact, myReports: mine.map((r) => r.processId), myLevels: Object.fromEntries(mine.map((r) => [r.processId, r.level])) };
  }

  // ── a member reports (or withdraws) impact ───────────────────────────────

  async reportImpact(
    slug: string,
    incidentId: string,
    input: { processId: string; withdrawn?: boolean; level?: ImpactLevel },
    member: { id: string; displayName: string },
  ): Promise<void> {
    if (!isUuid(input.processId)) throw new NotFoundException('process not found');
    const tenantId = await requireTenantId(this.prisma, slug);
    const process = await this.store.getElement(tenantId, input.processId);
    if (!process || process.elementType !== 'business_process' || process.status !== 'active') throw new NotFoundException('process not found');

    for (let attempt = 0; attempt < 6; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      const mine = projectImpactReports(timeline as unknown as TimelineRow[]).find((r) => r.processId === process.id && r.reportedBy === member.id);
      // At most once per state: the same report twice, or withdrawing nothing, is a no-op, not a second event.
      // A report at a different level is a new state (specs/20261017-business-impact-v2).
      if (input.withdrawn ? !mine : mine && mine.level === (input.level ?? null)) return;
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
            },
          },
          'business-impact',
        );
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
    const [elements, relationships, profiles] = await Promise.all([
      this.store.listActiveElements(tenantId, { includeProcesses: true }),
      this.store.listActiveRelationships(tenantId, { includeProcesses: true }),
      this.store.listProcessProfiles(tenantId),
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
      }));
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
