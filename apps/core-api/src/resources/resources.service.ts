// resources.service.ts — specs/20260921-112107-widget-resource-identity (T011,
// contracts/resources-api.md, research.md R3/R4). The organisation's read-only
// page for ONE entity: every incident whose validated widgets named it, every
// incident whose trigger named it, and the architecture element it matches.
//
// Bounded reads, never per-incident fan-out (FR-008): inside one `withTenant`,
// two `$queryRaw` row queries and two `COUNT(DISTINCT incident_id)` over
// `timeline_events`, all using the IDENTICAL `payload->>'entityKey'`
// expression migration 0068's partial index is built on (Prisma's Json `path`
// filter emits a form the planner cannot match, design review finding 2), then
// ONE `incident.findMany({ id: { in } })` for the incident refs. Lists hold at
// most RESOURCE_PAGE_INCIDENT_CAP incidents each, most recent first; `totals`
// carry the full distinct-incident counts. The architecture match is one
// `findElementByKeys` over both key forms (verbatim and normalized).
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  ARCHITECTURE_MAP_STORE,
  normalizeElementKey,
  type ArchitectureElement,
  type ArchitectureMapStore,
} from '@landfall/architecture-map';
import {
  parseEntityKey,
  RESOURCE_PAGE_INCIDENT_CAP,
  ResourcePageViewSchema,
  type IncidentRef,
  type ResourcePageView,
} from '@landfall/contracts';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';

const WIDGET_VALIDATED = 'agent.widget.validated';
const INCIDENT_TRIGGERED = 'incident.triggered';
/** Rows read per section before grouping; the cap is on distinct incidents. */
const ROW_LIMIT = 500;

interface EntityEventRow {
  incidentId: string;
  seq: number;
  occurredAt: Date;
  payload: Record<string, unknown> | null;
}

interface IncidentRow {
  id: string;
  number: number;
  title: string | null;
  status: string | null;
  severity: string | null;
  createdAt: Date;
}

@Injectable()
export class ResourcesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ARCHITECTURE_MAP_STORE) private readonly architecture: ArchitectureMapStore,
  ) {}

  async getResourcePage(slug: string, key: string): Promise<ResourcePageView> {
    const entity = parseEntityKey(key);
    if (!entity) throw new BadRequestException(`Malformed entity key: ${key}`);

    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);

    const { widgetRows, triggeredRows, totals, incidents, orgName } = await withTenant(this.prisma, tenantId, async (tx) => {
      const [widgetRows, triggeredRows, widgetsTotal, triggeredTotal] = await Promise.all([
        this.rowsFor(tx, tenantId, WIDGET_VALIDATED, key),
        this.rowsFor(tx, tenantId, INCIDENT_TRIGGERED, key),
        this.countFor(tx, tenantId, WIDGET_VALIDATED, key),
        this.countFor(tx, tenantId, INCIDENT_TRIGGERED, key),
      ]);
      const ids = unique([...widgetRows.map((r) => r.incidentId), ...triggeredRows.map((r) => r.incidentId)]);
      const [incidents, org] = await Promise.all([
        ids.length === 0
          ? Promise.resolve([] as IncidentRow[])
          : tx.incident.findMany({
              where: { id: { in: ids } },
              select: { id: true, number: true, title: true, status: true, severity: true, createdAt: true },
            }),
        tx.organization.findUnique({ where: { id: tenantId }, select: { name: true } }),
      ]);
      return { widgetRows, triggeredRows, totals: { widgets: widgetsTotal, triggered: triggeredTotal }, incidents, orgName: org?.name ?? slug };
    });

    const refs = new Map<string, IncidentRef>();
    for (const row of incidents) refs.set(row.id, toIncidentRef(row, orgName));

    // Rows arrive most-recent-first; the first appearance of an incident id
    // fixes its position, so grouping keeps that order and the cap takes the
    // most recent distinct incidents.
    const widgets: ResourcePageView['widgets'] = [];
    const byIncident = new Map<string, ResourcePageView['widgets'][number]>();
    for (const row of widgetRows) {
      const ref = refs.get(row.incidentId);
      if (!ref) continue;
      let group = byIncident.get(row.incidentId);
      if (!group) {
        if (byIncident.size >= RESOURCE_PAGE_INCIDENT_CAP) continue;
        group = { incident: ref, widgets: [] };
        byIncident.set(row.incidentId, group);
        widgets.push(group);
      }
      const p = row.payload ?? {};
      const widgetId = typeof p.widgetId === 'string' ? p.widgetId : null;
      if (!widgetId) continue;
      group.widgets.push({
        widgetId,
        title: typeof p.title === 'string' && p.title.length > 0 ? p.title : widgetId,
        type: typeof p.type === 'string' && p.type.length > 0 ? p.type : 'chart',
        builtAt: row.occurredAt.toISOString(),
      });
    }

    const triggered: IncidentRef[] = [];
    const seenTriggered = new Set<string>();
    for (const row of triggeredRows) {
      if (seenTriggered.has(row.incidentId)) continue;
      const ref = refs.get(row.incidentId);
      if (!ref) continue;
      seenTriggered.add(row.incidentId);
      triggered.push(ref);
      if (triggered.length >= RESOURCE_PAGE_INCIDENT_CAP) break;
    }

    const elements = await this.architecture.findElementByKeys(tenantId, unique([entity.id, normalizeElementKey(entity.id)]));
    const architecture = elements.length > 0 ? toArchitectureRef(elements[0]) : null;

    return ResourcePageViewSchema.parse({ entity, key, architecture, triggered, widgets, totals });
  }

  private rowsFor(tx: Prisma.TransactionClient, tenantId: string, type: string, key: string): Promise<EntityEventRow[]> {
    return tx.$queryRaw<EntityEventRow[]>(Prisma.sql`
      SELECT incident_id AS "incidentId", seq, occurred_at AS "occurredAt", payload
      FROM timeline_events
      WHERE tenant_id = ${tenantId}::uuid AND type = ${type} AND payload->>'entityKey' = ${key}
      ORDER BY occurred_at DESC
      LIMIT ${ROW_LIMIT}
    `);
  }

  private async countFor(tx: Prisma.TransactionClient, tenantId: string, type: string, key: string): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      SELECT COUNT(DISTINCT incident_id)::int AS n
      FROM timeline_events
      WHERE tenant_id = ${tenantId}::uuid AND type = ${type} AND payload->>'entityKey' = ${key}
    `);
    return Number(rows[0]?.n ?? 0);
  }
}

function toIncidentRef(row: IncidentRow, orgName: string): IncidentRef {
  return {
    id: row.id,
    number: row.number,
    displayId: formatIncidentDisplayId(orgName, row.number),
    title: row.title ?? '',
    status: row.status ?? '',
    severity: row.severity ?? '',
    createdAt: row.createdAt.toISOString(),
  };
}

function toArchitectureRef(el: ArchitectureElement): NonNullable<ResourcePageView['architecture']> {
  return {
    id: el.id,
    elementType: el.elementType,
    title: el.title,
    ...(el.summary ? { summary: el.summary } : {}),
    confidence: el.confidence,
  };
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}
