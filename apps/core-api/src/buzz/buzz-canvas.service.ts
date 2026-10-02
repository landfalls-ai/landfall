// buzz-canvas.service.ts — mirrors the incident dashboard into the Buzz
// channel canvas as markdown (feature 20260905-104436-buzz-acp-integration,
// research.md R10, FR-017).
//
// A dashboard change (`dashboard.version.created`, `widget.pinned`,
// `widget.unpinned`) schedules ONE republish per incident after a 30 s quiet
// period. The block is rendered from `DashboardsService.getDashboard` (which
// widgets) and `getWidgetsData` (their status), hashed, and skipped when the
// last canvas post carried the same hash — so an unchanged dashboard never
// republishes. The post itself is a comms message to `buzz:<channel>!canvas`;
// `BuzzCommsAdapter` reads the current document and replaces only the
// `<!-- landfall:start/end -->` block, so a team's own notes on the canvas are
// preserved byte for byte.
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { renderCanvasMarkdown, type CanvasIncidentSection, type CanvasWidgetLine } from '@landfall/buzz-bridge';
import { DashboardsService } from '../dashboards/dashboards.service';
import { BuzzConnectionService } from './buzz-connection.service';
import { BuzzDeliveryRepository } from './buzz-delivery.repository';
import { BuzzPostPipeline, payloadHashOf } from './buzz-post.pipeline';
import { warRoomUrl } from './war-room-url';
import { BUZZ_ACTOR } from './buzz.audit';
import { syntheticIncidentIds } from '../incidents/incident-events';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
export const CANVAS_DEBOUNCE_MS = 30_000;
/** How many open incidents the canvas block carries. */
const CANVAS_INCIDENTS = 5;
/** Extra rows read so that demo rooms, which are dropped, do not use up the block. */
const CANVAS_DEMO_HEADROOM = 5;
const CANVAS_TRIGGERS: ReadonlySet<string> = new Set(['dashboard.version.created', 'widget.pinned', 'widget.unpinned']);

@Injectable()
export class BuzzCanvasService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BuzzCanvasService.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** Injected for tests; production waits the real debounce. */
  debounceMs = CANVAS_DEBOUNCE_MS;

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly dashboards: DashboardsService,
    private readonly connections: BuzzConnectionService,
    private readonly deliveries: BuzzDeliveryRepository,
    private readonly pipeline: BuzzPostPipeline,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.runsBackgroundRole('reactors')) return;
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
    } catch (err) {
      this.logger.warn(`buzz canvas subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  onModuleDestroy(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** Public for unit tests. Debounced per incident. */
  async onEvent(event: DomainEvent): Promise<void> {
    if (!event?.streamKey?.startsWith('incident:') || !CANVAS_TRIGGERS.has(event.type)) return;
    if (!(await this.connections.channelFor(event.tenantId))) return;
    const incidentId = event.streamKey.slice('incident:'.length);
    const key = `${event.tenantId}:${incidentId}`;
    const prior = this.timers.get(key);
    if (prior) clearTimeout(prior);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.republish(event.tenantId, incidentId, event.seq, changedAtOf(event)).catch((e) => this.logger.warn(`buzz canvas republish failed: ${(e as Error).message}`));
      }, this.debounceMs),
    );
  }

  /** Render the tenant's open dashboards and post the block if it changed. */
  async republish(tenantId: string, incidentId: string, sourceSeq: number, changedAt: Date = new Date()): Promise<'posted' | 'unchanged' | 'skipped'> {
    const slug = await this.slugForTenant(tenantId);
    if (!slug) return 'skipped';
    const channel = await this.connections.channelFor(tenantId);
    if (!channel) return 'skipped';
    const sections = await this.sections(slug, tenantId, changedAt);
    if (!sections.length) return 'skipped';
    const block = renderCanvasMarkdown(sections);
    const hash = payloadHashOf(block, `buzz:${channel.channelId}!canvas`);
    if ((await this.deliveries.lastCanvasHash(tenantId)) === hash) return 'unchanged';
    const outcome = await this.pipeline.post({ slug, tenantId, incidentId, sourceSeq, kind: 'canvas', body: block });
    return outcome === 'sent' || outcome === 'simulated' ? 'posted' : 'skipped';
  }

  private async sections(slug: string, tenantId: string, changedAt: Date): Promise<CanvasIncidentSection[]> {
    // REAL incidents only. The block goes to the organization's real Buzz channel,
    // and a widget pinned in a real incident must not carry a running demo's title
    // and widgets there (specs/20261002-124029-practice-rooms, FR-026). A demo room
    // is the first-run guided demo or a Demo sandbox run.
    const candidates = await this.openIncidents(tenantId);
    const demo = await this.demoRooms(tenantId, candidates.map((i) => i.id));
    const open = candidates.filter((i) => !demo.has(i.id)).slice(0, CANVAS_INCIDENTS);
    const out: CanvasIncidentSection[] = [];
    for (const inc of open) {
      const dash = await this.dashboards.getDashboard(slug, inc.id).catch(() => undefined);
      if (!dash || !dash.widgets.length) continue;
      const ids = dash.widgets.map((w) => w.id);
      const data = await this.dashboards.getWidgetsData(slug, inc.id, ids, BUZZ_ACTOR).catch(() => undefined);
      const positions = new Map(dash.layout.map((c) => [c.widgetId, c.y * 100 + c.x]));
      const widgets: CanvasWidgetLine[] = dash.widgets.map((w) => {
        const d = data?.widgets[w.id];
        return {
          id: w.id,
          title: w.title,
          status: d?.status ?? (w.gaveUp ? 'failed' : null),
          headline: headlineOf(d?.data),
          window: data?.window?.label ?? null,
          order: positions.get(w.id) ?? null,
        };
      });
      out.push({
        incidentId: inc.id,
        title: inc.title ?? 'Incident',
        severity: inc.severity ?? 'unknown',
        status: inc.status ?? 'open',
        // The moment of the change that caused this republish, never the
        // incident's creation time (PR #2185 review: `Incident` has no updatedAt).
        updatedAt: changedAt,
        canvasUrl: warRoomUrl(this.config.webBaseUrl, slug, inc.id, 'canvas'),
        widgets,
      });
    }
    return out;
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }

  private async openIncidents(tenantId: string): Promise<Array<{ id: string; title: string | null; severity: string | null; status: string | null; createdAt: Date }>> {
    return withTenant(this.prisma, tenantId, (tx) =>
      tx.incident.findMany({
        where: { tenantId, OR: [{ status: null }, { status: { notIn: ['resolved', 'closed', 'archived'] } }] },
        orderBy: { createdAt: 'desc' },
        // A few more than are shown, so demo rooms do not crowd real incidents out.
        take: CANVAS_INCIDENTS + CANVAS_DEMO_HEADROOM,
        select: { id: true, title: true, severity: true, status: true, createdAt: true },
      }),
    );
  }

  /** Which of these incidents are demo rooms (the one shared predicate, one bounded read). */
  private async demoRooms(tenantId: string, incidentIds: string[]): Promise<Set<string>> {
    return withTenant(this.prisma, tenantId, (tx) => syntheticIncidentIds(tx, tenantId, incidentIds));
  }
}

/** A one-line value for a widget, when its data carries an obvious one. */
function headlineOf(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  for (const key of ['headline', 'summary', 'value', 'latest', 'count', 'total']) {
    const v = data[key];
    if (typeof v === 'string' && v.length) return v.slice(0, 80);
    if (typeof v === 'number') return String(v);
  }
  return null;
}

/** The event's own timestamp when it carries one, else now: what "Updated" means on the canvas. */
function changedAtOf(event: DomainEvent): Date {
  const raw = (event as { occurredAt?: unknown }).occurredAt;
  const d = typeof raw === 'string' || raw instanceof Date ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d : new Date();
}
