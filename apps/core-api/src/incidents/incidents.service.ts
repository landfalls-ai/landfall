import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  PrismaService,
  withTenant,
  type DbClient,
  type TimelineEvent as TimelineRow,
} from '@landfall/persistence';
import { OpenFgaService } from '@landfall/auth';
import { OutboxService, type DomainEvent } from '@landfall/events';
import type {
  ActorType,
  AppendEvent,
  IncidentState as IncidentStateDto,
  TimelineEvent as TimelineEventDto,
} from '@landfall/contracts';
import { randomUUID } from 'node:crypto';
import { computeOrgMetrics, type IncidentTimeline, type OrgMetrics } from '@landfall/org-metrics';
import { buildDemoIncidents } from '@landfall/simulation';
import { projectState, type ProjectableEvent } from './incident-events';
import { formatIncidentDisplayId } from './incident-display-id';
import { RealtimePublisher } from '../realtime/realtime.publisher';

/** The projected incident record returned by create / reads. */
export interface IncidentView {
  id: string;
  createdAt: string;
  /** Feature 031: stable, per-org human-readable number (never a raw uuid). */
  number: number;
  /** Feature 031: "{org name} {number}" — the id shown to users. */
  displayId: string;
  title: string | null;
  status: string | null;
  severity: string | null;
}

/**
 * The incident event backbone (US7, T070–T072).
 *
 * An incident is an append-only stream of {@link TimelineEvent} rows, totally
 * ordered per incident by `seq` and guarded by a UNIQUE(incident_id, seq)
 * constraint. That stream is the source of truth (FR-016/FR-031): the incident's
 * current state — and any historical state — is a pure fold over its events. On
 * every append we (1) enforce optimistic concurrency via the caller's
 * `expectedSeq`, (2) refresh the denormalized read-model columns from the fold,
 * and (3) enqueue a domain event on the transactional outbox — all in one
 * transaction so they commit atomically.
 */
@Injectable()
export class IncidentsService {
  private readonly logger = new Logger(IncidentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly openfga: OpenFgaService,
    private readonly realtime: RealtimePublisher,
  ) {}

  /**
   * Creates an incident with an empty timeline under the org identified by
   * `slug`. Writes a best-effort OpenFGA tuple linking the incident to its
   * parent organization so incident-scoped policy checks can inherit org roles.
   */
  async create(slug: string, actor: string): Promise<IncidentView> {
    const org = await this.resolveOrg(slug);
    const tenantId = org.id;

    const incident = await withTenant(this.prisma, tenantId, async (tx) => {
      // Feature 031: allocate the next per-org number atomically. The row-locked
      // increment on the org row serializes concurrent creations within the org
      // (distinct numbers, no read-then-write race — FR-002/FR-006); orgs are
      // independent, so numbering is tenant-isolated (FR-004).
      const bumped = await tx.organization.update({
        where: { id: tenantId },
        data: { incidentCounter: { increment: 1 } },
        select: { incidentCounter: true },
      });
      return tx.incident.create({
        data: { tenantId, number: bumped.incidentCounter },
      });
    });

    // Best-effort: a down FGA never breaks incident creation (mirrors org
    // creation). `incident:<id> parent organization:<tenantId>`.
    await this.openfga.writeTuples([
      {
        user: this.openfga.orgObject(tenantId),
        relation: 'parent',
        object: this.openfga.incidentObject(incident.id),
      },
    ]);

    this.logger.debug(`Incident ${incident.id} created (actor=${actor})`);
    return this.toIncidentView(incident, org.name);
  }

  /**
   * Appends an event to an incident's timeline with optimistic concurrency.
   *
   * `expectedSeq` is the next seq the caller believes is free; it is written
   * verbatim. A concurrent writer that already took that seq trips the
   * UNIQUE(incident_id, seq) constraint (Prisma P2002) and we translate that to
   * a 409 so the caller re-reads and retries. In the same transaction we refold
   * the read-model and enqueue the outbox event, so state, read-model and event
   * all commit together (FR-018/FR-036).
   */
  async appendEvent(
    slug: string,
    incidentId: string,
    dto: AppendEvent,
    actor: string,
  ): Promise<TimelineEventDto> {
    return this.appendInternal(slug, incidentId, dto, 'human', actor);
  }

  /**
   * Appends a **system-actor** event to an incident's timeline (feature 002).
   * Same append-only, optimistic-concurrency, refold + outbox + realtime path as
   * {@link appendEvent}, but records `actorType=system` and `actorId=<source>`
   * (e.g. `datadog`/`cloudwatch`/a user id) so machine-originated timeline
   * entries (trigger, threshold, change) are attributed distinctly from humans.
   */
  async appendSystemEvent(
    slug: string,
    incidentId: string,
    dto: AppendEvent,
    actorId: string,
  ): Promise<TimelineEventDto> {
    return this.appendInternal(slug, incidentId, dto, 'system', actorId);
  }

  /** Shared append core for {@link appendEvent} / {@link appendSystemEvent}. */
  private async appendInternal(
    slug: string,
    incidentId: string,
    dto: AppendEvent,
    actorType: ActorType,
    actorId: string,
  ): Promise<TimelineEventDto> {
    const tenantId = await this.resolveTenantId(slug);

    let appended: TimelineEventDto;
    try {
      appended = await withTenant(this.prisma, tenantId, async (tx) => {
        const existing = await tx.incident.findUnique({
          where: { id: incidentId },
          select: { id: true, number: true },
        });
        if (!existing) {
          throw new NotFoundException(`Incident not found: ${incidentId}`);
        }

        // Feature 031: stamp the stable per-org number into the `incident.opened`
        // payload so the id is event-sourced/replayable (Principle IV). Callers
        // need not know the number — it is authoritative on the incident row.
        const payload: Record<string, unknown> =
          dto.type === 'incident.opened'
            ? { ...dto.payload, number: existing.number }
            : dto.payload;

        const created = await tx.timelineEvent.create({
          data: {
            tenantId,
            incidentId,
            seq: BigInt(dto.expectedSeq),
            type: dto.type,
            actorType,
            actorId,
            payload: payload as Prisma.InputJsonValue,
          },
        });

        // Refresh the denormalized read-model by refolding the full stream
        // (including the event just appended) — authoritative from the stream.
        await this.refreshReadModel(tx, incidentId);

        const event: DomainEvent = {
          id: randomUUID(),
          tenantId,
          type: dto.type,
          streamKey: `incident:${incidentId}`,
          seq: dto.expectedSeq,
          actorType,
          actorId,
          payload: { incidentId, ...payload },
          occurredAt: created.occurredAt.toISOString(),
        };
        await this.outbox.enqueue(tx, event);

        return this.toTimelineDto(created);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('expectedSeq stale, retry');
      }
      throw error;
    }

    // Fan out the committed event to realtime subscribers (US8, FR-033/FR-034).
    // Best-effort: the publisher swallows its own errors, so a realtime failure
    // never fails the append that already committed.
    this.realtime.publishIncidentEvent(tenantId, incidentId, appended);

    return appended;
  }

  /**
   * Returns the incident's timeline ordered by `seq`, optionally truncated to
   * events with `seq <= throughSeq` (for replay).
   */
  async getTimeline(
    slug: string,
    incidentId: string,
    throughSeq?: number,
  ): Promise<TimelineEventDto[]> {
    const tenantId = await this.resolveTenantId(slug);

    const rows = await withTenant(this.prisma, tenantId, async (tx) => {
      await this.assertIncidentExists(tx, incidentId);
      return this.loadTimeline(tx, incidentId, throughSeq);
    });

    return rows.map((row) => this.toTimelineDto(row));
  }

  /**
   * Returns the incident's projected state — the fold over its timeline. With
   * `throughSeq` it returns the historical state as-of that point (FR-031),
   * authoritative from the stream rather than the denormalized columns.
   */
  async getState(
    slug: string,
    incidentId: string,
    throughSeq?: number,
  ): Promise<IncidentStateDto> {
    const org = await this.resolveOrg(slug);
    const { rows, number } = await withTenant(this.prisma, org.id, async (tx) => {
      const incident = await tx.incident.findUnique({
        where: { id: incidentId },
        select: { id: true, number: true },
      });
      if (!incident) {
        throw new NotFoundException(`Incident not found: ${incidentId}`);
      }
      return {
        rows: await this.loadTimeline(tx, incidentId, throughSeq),
        number: incident.number,
      };
    });

    const state = projectState(rows.map(toProjectable));
    // Feature 031: surface the stable number + human-readable id so the web
    // header shows "{org name} {number}" and never a raw uuid (FR-001/FR-021).
    // Prefer the event-sourced number; fall back to the authoritative column.
    const resolvedNumber = state.number ?? number;
    return {
      incidentId,
      throughSeq,
      state: {
        ...state,
        number: resolvedNumber,
        displayId: formatIncidentDisplayId(org.name, resolvedNumber),
      },
    };
  }

  /**
   * Seeds a set of demo incidents for the tenant (feature 019c) so the org
   * dashboard is explorable on day one. Writes through the normal create/append
   * path (each event is a real, ordered, audited timeline append) — the demos are
   * indistinguishable from real incidents to every read model. Best-effort per
   * incident: a failure on one does not abort the rest. Returns the created ids.
   */
  async seedDemoIncidents(slug: string, actorUserId: string): Promise<string[]> {
    const demos = buildDemoIncidents();
    const created: string[] = [];
    for (const demo of demos) {
      try {
        const incident = await this.create(slug, actorUserId);
        let seq = 0;
        for (const ev of demo.events) {
          await this.appendEvent(slug, incident.id, { type: ev.type, expectedSeq: seq, payload: ev.payload }, actorUserId);
          seq += 1;
        }
        created.push(incident.id);
      } catch (err) {
        this.logger.warn(`demo-seed: skipped an incident for ${slug}: ${(err as Error).message}`);
      }
    }
    return created;
  }

  /**
   * Lists the tenant's incidents (feature 019c) as projected views, newest first.
   * Read-only over the denormalized read-model columns (kept in sync from the fold
   * on every append); no timeline replay needed for a listing.
   */
  async listIncidents(slug: string): Promise<IncidentView[]> {
    const org = await this.resolveOrg(slug);
    const rows = await withTenant(this.prisma, org.id, (tx) =>
      tx.incident.findMany({
        select: {
          id: true,
          createdAt: true,
          number: true,
          title: true,
          status: true,
          severity: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
    return rows.map((r) => this.toIncidentView(r, org.name));
  }

  /**
   * Org operational-metrics rollup (feature 019b): MTTR/MTTA + incident counts,
   * a READ-ONLY fold over every incident's timeline for the tenant. No new store
   * and no mutation — the event stream stays the source of truth (constitution IV).
   * Events are passed to the pure calculator in per-incident seq order.
   */
  async getOrgMetrics(slug: string): Promise<OrgMetrics> {
    const tenantId = await this.resolveTenantId(slug);
    const { incidents, events } = await withTenant(this.prisma, tenantId, async (tx) => {
      const incidents = await tx.incident.findMany({ select: { id: true } });
      const events = await tx.timelineEvent.findMany({
        select: { incidentId: true, type: true, payload: true, occurredAt: true },
        orderBy: [{ incidentId: 'asc' }, { seq: 'asc' }],
      });
      return { incidents, events };
    });

    // Build a seq-ordered timeline per incident (include incidents with no events
    // so totalIncidents reflects every incident, not only those with lifecycle events).
    const byIncident = new Map<string, IncidentTimeline>();
    for (const inc of incidents) byIncident.set(inc.id, { incidentId: inc.id, events: [] });
    for (const ev of events) {
      const t = byIncident.get(ev.incidentId) ?? { incidentId: ev.incidentId, events: [] };
      t.events.push({
        type: ev.type,
        occurredAt: ev.occurredAt.toISOString(),
        payload: (ev.payload as Record<string, unknown>) ?? {},
      });
      byIncident.set(ev.incidentId, t);
    }
    // Feature 036 FR-013: the ONE first-run guided demo incident is excluded from
    // every org-level metric, unconditionally — no "unless explicitly included"
    // exception. Detected the same way any other reader distinguishes it: a
    // `demo.marked` event with `synthetic: true` on its timeline.
    //
    // Feature 040 FR-015: self-monitoring incidents (`selfmon.marked`) are
    // excluded from the SAME metrics, for a DIFFERENT reason. The demo incident
    // is excluded because it never happened; a self-monitoring incident really
    // happened — just to Landfall's own infrastructure, not to the customer's.
    // Counting our own alarms as the customer's incident volume would distort
    // exactly the numbers (MTTR, incident count) the org dashboard exists to
    // report.
    //
    // Crucially they are excluded from METRICS ONLY. Unlike the demo incident, a
    // self-monitoring incident STAYS in the incident list and in postmortems
    // (data-model.md §3's table) — hiding a real incident because it is
    // inconvenient to count would be worse than counting it.
    const excluded = (t: IncidentTimeline): boolean =>
      t.events.some(
        (e) =>
          (e.type === 'demo.marked' &&
            (e.payload as Record<string, unknown>)?.['synthetic'] === true) ||
          (e.type === 'selfmon.marked' &&
            (e.payload as Record<string, unknown>)?.['selfMonitoring'] === true),
      );
    const real = [...byIncident.values()].filter((t) => !excluded(t));
    return computeOrgMetrics(real);
  }

  /** Loads timeline rows ordered by seq, optionally truncated at throughSeq. */
  private loadTimeline(
    tx: DbClient,
    incidentId: string,
    throughSeq?: number,
  ): Promise<TimelineRow[]> {
    return tx.timelineEvent.findMany({
      where: {
        incidentId,
        ...(throughSeq !== undefined
          ? { seq: { lte: BigInt(throughSeq) } }
          : {}),
      },
      orderBy: { seq: 'asc' },
    });
  }

  /** Refolds the full timeline and writes the read-model columns back. */
  private async refreshReadModel(
    tx: DbClient,
    incidentId: string,
  ): Promise<void> {
    const rows = await this.loadTimeline(tx, incidentId);
    const state = projectState(rows.map(toProjectable));
    await tx.incident.update({
      where: { id: incidentId },
      data: {
        title: state.title,
        status: state.status,
        severity: state.severity,
      },
    });
  }

  /** Throws 404 when no incident with `incidentId` exists in the tenant. */
  private async assertIncidentExists(
    tx: DbClient,
    incidentId: string,
  ): Promise<void> {
    const incident = await tx.incident.findUnique({
      where: { id: incidentId },
      select: { id: true },
    });
    if (!incident) {
      throw new NotFoundException(`Incident not found: ${incidentId}`);
    }
  }

  /** Resolves the tenant id for a workspace slug (404 if unknown). */
  async resolveTenantId(slug: string): Promise<string> {
    return (await this.resolveOrg(slug)).id;
  }

  /** Resolves the org id (= tenant id) and current name for a slug (404 if unknown). */
  private async resolveOrg(slug: string): Promise<{ id: string; name: string }> {
    const org = await this.prisma.organization.findUnique({
      where: { slug },
      select: { id: true, name: true },
    });
    if (!org) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return org;
  }

  private toIncidentView(
    incident: {
      id: string;
      createdAt: Date;
      number: number;
      title: string | null;
      status: string | null;
      severity: string | null;
    },
    orgName: string,
  ): IncidentView {
    return {
      id: incident.id,
      createdAt: incident.createdAt.toISOString(),
      number: incident.number,
      displayId: formatIncidentDisplayId(orgName, incident.number),
      title: incident.title,
      status: incident.status,
      severity: incident.severity,
    };
  }

  private toTimelineDto(row: TimelineRow): TimelineEventDto {
    return {
      id: row.id,
      incidentId: row.incidentId,
      seq: Number(row.seq),
      type: row.type,
      actorType: row.actorType,
      actorId: row.actorId,
      payload: row.payload as Record<string, unknown>,
      occurredAt: row.occurredAt.toISOString(),
    };
  }
}

/**
 * Narrows a persisted timeline row to the {@link ProjectableEvent} the fold
 * needs, coercing the JSON `payload` (which Prisma types as possibly-null /
 * non-object) to a plain record.
 */
function toProjectable(row: TimelineRow): ProjectableEvent {
  const payload = row.payload;
  return {
    type: row.type,
    payload:
      payload !== null && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {},
  };
}
