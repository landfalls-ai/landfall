// dashboards.service.ts — orchestration for the per-incident dynamic dashboard
// (feature 003, US5: T049/T050/T051).
//
// The dashboard is EVENT-SOURCED on the incident timeline (constitution IV),
// reusing feature-001's timeline_events table + its RLS, append-only guarantee,
// transactional outbox, audit, and realtime fan-out. A build appends a
// `dashboard.version.created` event (which auto-broadcasts to viewers, T043/T044);
// the current dashboard + any past version is a projection (fold) of those events
// — replayable. No separate mutable dashboard tables: the timeline is the store.
//
// Feature 20260904-130050 (canvas widgets v3): widget data resolves in ONE batched
// call per viewer refresh, against a bounded window, through a short per-tenant
// cache, and a module missing from this process (restart) is rebuilt from the
// build inputs the `agent.widget.validated` event recorded.
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import type { WidgetDetail, WidgetIntent } from '@landfall/contracts';
import type { WidgetType } from '@landfall/dashboard-engine';
import { incidentWindow, parseWindow, type ResolvedWindow, type TimeWindow } from '@landfall/widget-catalog';
import { IncidentsService } from '../incidents/incidents.service';
import { DashboardsEngine, type RenderedWidget } from './dashboards.engine';
import type { BuildInputs } from './widget-build.service';
import { WidgetDataCache } from './widget-data-cache';
import { DETAIL_EVENT_TYPES, foldWidgetDetail } from './widget-detail';

import { MAX_BATCH_WIDGETS } from '@landfall/contracts';

const VERSION_EVENT = 'dashboard.version.created';
export { MAX_BATCH_WIDGETS };
const BATCH_CONCURRENCY = 6;

export interface WidgetView {
  id: string;
  type: WidgetType;
  title: string;
  moduleId: string | null;
  hash?: string;
  dataContractRef?: string;
  gaveUp?: boolean;
  error?: string;
}
export interface LayoutCell {
  widgetId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface DashboardVersionView {
  incidentId: string;
  version: number;
  widgets: WidgetView[];
  layout: LayoutCell[];
  provenance: Array<{ widgetId: string; moduleId: string; hash: string }>;
}

/** One widget's live result (contracts/widget-data-api.md). */
export interface WidgetDataResult {
  widgetId: string;
  type?: WidgetType;
  status: 'rendered' | 'no-data' | 'failed';
  data?: Record<string, unknown>;
  error?: { kind: string; message: string };
  provenance?: unknown;
  connection?: unknown;
  window?: { from: string; to: string };
  fetchedAt: string;
}

export interface WidgetsDataResponse {
  window: { from: string; to: string; label: string };
  fetchedAt: string;
  widgets: Record<string, WidgetDataResult>;
}

interface ValidatedRecord {
  moduleId: string;
  type: WidgetType;
  descriptor: { sourceId: number; operationId: number; resourceId: number; tenantId: number };
  sha256?: string;
  build?: BuildInputs;
  window?: TimeWindow;
}

// `incident.opened` is the web-declared open; a trigger-created incident (the
// common path) carries `incident.triggered` at seq 0 instead. Both anchor the
// incident window; failing both, the earliest event in hand does.
const WIDGET_EVENT_TYPES = ['agent.widget.validated', 'agent.widget.failed', 'incident.opened', 'incident.triggered', VERSION_EVENT] as const;

@Injectable()
export class DashboardsService {
  private readonly cache = new WidgetDataCache<RenderedWidget>();

  constructor(
    private readonly incidents: IncidentsService,
    private readonly engine: DashboardsEngine,
    private readonly prisma: PrismaService,
    // 20260921-092354 (widget info view): only for `widgetExecutor.executor`, the
    // deployment's executor kind reported on the widget detail (research R4).
    private readonly config: AppConfigService,
  ) {}

  /**
   * 20260921-092354 (widget menu and info view, R4): one widget's build record,
   * folded from its `agent.widget.*` events. A pure timeline read: never builds,
   * renders or queries a source. 404 when no event on this incident names the id.
   */
  async getWidgetDetail(slug: string, incidentId: string, widgetId: string): Promise<WidgetDetail> {
    const tenantId = await this.resolveTenantId(slug);
    const timeline = await this.incidents.getTimelineByTenant(tenantId, incidentId, undefined, DETAIL_EVENT_TYPES);
    const detail = foldWidgetDetail(timeline, widgetId, this.config.widgetExecutor.executor);
    if (!detail) throw new NotFoundException(`widget ${widgetId} not found`);
    return detail;
  }

  /** Build (or extend) the dashboard: produce each widget module, append a new version event. */
  async build(slug: string, incidentId: string, intents: WidgetIntent[], actor: string): Promise<DashboardVersionView> {
    const tenantId = await this.resolveTenantId(slug);

    const widgets: WidgetView[] = [];
    const provenance: DashboardVersionView['provenance'] = [];
    for (let i = 0; i < intents.length; i++) {
      const intent = intents[i];
      const widgetId = `${incidentId}-w${i}`;
      const built = await this.engine.buildWidget(tenantId, intent.type, `${incidentId}-${i}-${intent.type}`);
      if (!built.ok || !built.moduleId) {
        widgets.push({ id: widgetId, type: built.type, title: intent.title ?? intent.type, moduleId: null, gaveUp: true, error: built.error });
        continue;
      }
      widgets.push({
        id: widgetId,
        type: built.type,
        title: intent.title ?? intent.type,
        moduleId: built.moduleId,
        hash: built.hash,
        dataContractRef: `${built.type}@1`,
      });
      provenance.push({ widgetId, moduleId: built.moduleId, hash: built.hash! });
    }

    const current = await this.getDashboard(slug, incidentId);
    const version = (current?.version ?? 0) + 1;
    const layout: LayoutCell[] = widgets.map((w, i) => ({ widgetId: w.id, x: (i % 2) * 6, y: Math.floor(i / 2) * 4, w: 6, h: 4 }));
    const view: DashboardVersionView = { incidentId, version, widgets, layout, provenance };

    // Append the version event (auto-fans-out to viewers). Retry on seq conflict.
    await this.appendWithRetry(slug, incidentId, VERSION_EVENT, { ...view }, actor);
    return view;
  }

  /** The current dashboard version (projection over the timeline). */
  async getDashboard(slug: string, incidentId: string): Promise<DashboardVersionView | undefined> {
    const versions = await this.versionEvents(slug, incidentId);
    return versions.length ? (versions[versions.length - 1] as DashboardVersionView) : undefined;
  }

  async listVersions(slug: string, incidentId: string): Promise<Array<{ version: number }>> {
    const versions = await this.versionEvents(slug, incidentId);
    return versions.map((v) => ({ version: (v as DashboardVersionView).version }));
  }

  /** Replay a past version's layout + widget defs (live data resolves at view time). */
  async getVersion(slug: string, incidentId: string, version: number): Promise<DashboardVersionView> {
    const versions = await this.versionEvents(slug, incidentId);
    const found = versions.find((v) => (v as DashboardVersionView).version === version);
    if (!found) throw new NotFoundException(`dashboard version ${version} not found`);
    return found as DashboardVersionView;
  }

  /** Resolve one widget's live data now (executes its signed module via the engine). */
  async getWidgetData(slug: string, incidentId: string, widgetId: string, actor: string, window?: TimeWindow): Promise<WidgetDataResult> {
    const res = await this.getWidgetsData(slug, incidentId, [widgetId], actor, window);
    const one = res.widgets[widgetId];
    if (one.status === 'failed' && one.error?.kind === 'not-found') throw new NotFoundException(`widget ${widgetId} not found`);
    return one;
  }

  /**
   * Feature 20260904-130050: resolve many widgets in one call against one bounded
   * window. Reads the timeline ONCE (type-filtered) for every widget's trusted
   * descriptor, renders with bounded concurrency through the per-tenant cache, and
   * reports each widget separately so one failure never hides the rest.
   */
  async getWidgetsData(
    slug: string,
    incidentId: string,
    widgetIds: string[],
    actor: string,
    window?: TimeWindow,
    windows?: Record<string, TimeWindow>,
  ): Promise<WidgetsDataResponse> {
    if (!Array.isArray(widgetIds) || widgetIds.length === 0) throw new BadRequestException('widgetIds must name at least one widget');
    if (widgetIds.length > MAX_BATCH_WIDGETS) throw new BadRequestException(`at most ${MAX_BATCH_WIDGETS} widgets per call`);
    // specs/20260921-102919-widget-brush-zoom (research R3): per-widget overrides may only
    // name widgets in this batch, and each is parsed with the same rules as `window`. Both
    // checks run BEFORE any tenant/timeline read so a bad request costs nothing.
    if (windows) {
      const ids = new Set(widgetIds);
      for (const id of Object.keys(windows)) {
        if (!ids.has(id)) throw new BadRequestException(`windows names a widget not in widgetIds: ${id}`);
      }
    }
    const tenantId = await this.resolveTenantId(slug);
    const timeline = await this.incidents.getTimelineByTenant(tenantId, incidentId, undefined, WIDGET_EVENT_TYPES);

    const opened = timeline.find((e) => e.type === 'incident.opened' || e.type === 'incident.triggered') ?? timeline[0];
    const resolved = this.resolveWindow(window, opened?.occurredAt ? String(opened.occurredAt) : undefined);
    const perWidget = new Map<string, ResolvedWindow>();
    for (const [id, w] of Object.entries(windows ?? {})) {
      const parsed = parseWindow(w);
      if ('error' in parsed) throw new BadRequestException(`window for ${id} rejected: ${parsed.error}`);
      perWidget.set(id, parsed);
    }

    const versions = timeline.filter((e) => e.type === VERSION_EVENT).map((e) => e.payload as unknown as DashboardVersionView);
    const dash = versions.length ? versions[versions.length - 1] : undefined;
    const validatedById = new Map<string, ValidatedRecord>();
    const failedIds = new Set<string>();
    for (const e of timeline) {
      const p = e.payload as Record<string, unknown> | null;
      const id = p && typeof p.widgetId === 'string' ? p.widgetId : undefined;
      if (!id) continue;
      if (e.type === 'agent.widget.validated' && typeof p!.moduleId === 'string' && p!.descriptor) {
        validatedById.set(id, p as unknown as ValidatedRecord);
      } else if (e.type === 'agent.widget.failed') {
        failedIds.add(id);
      }
    }

    const fetchedAt = new Date().toISOString();
    const out: Record<string, WidgetDataResult> = {};
    const unique = [...new Set(widgetIds)];
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < unique.length) {
        const id = unique[cursor++];
        out[id] = await this.resolveOne(id, tenantId, actor, perWidget.get(id) ?? resolved, dash, validatedById, failedIds, incidentId);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, unique.length) }, worker));

    return { window: { from: resolved.from, to: resolved.to, label: resolved.label }, fetchedAt, widgets: out };
  }

  private resolveWindow(window: TimeWindow | undefined, openedAt: string | undefined): ResolvedWindow {
    if (!window) return incidentWindow(openedAt);
    const parsed = parseWindow(window);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    return parsed;
  }

  private async resolveOne(
    widgetId: string,
    tenantId: string,
    actor: string,
    window: ResolvedWindow,
    dash: DashboardVersionView | undefined,
    validatedById: Map<string, ValidatedRecord>,
    failedIds: Set<string>,
    incidentId?: string,
  ): Promise<WidgetDataResult> {
    const fetchedAt = new Date().toISOString();
    const bounds = { fromMs: window.fromMs, toMs: window.toMs };
    const versionedIndex = dash?.widgets.findIndex((w) => w.id === widgetId) ?? -1;
    const versioned = versionedIndex >= 0 ? dash?.widgets[versionedIndex] : undefined;
    if (versioned && dash) {
      if (!versioned.moduleId) return { widgetId, type: versioned.type, status: 'failed', error: { kind: 'no-module', message: 'widget failed to build' }, fetchedAt };
      // Same rebuild-on-miss and per-tenant cache as agent widgets (review round 2):
      // the version recorded the module id and hash; the name is deterministic.
      const ensured = await this.engine.ensureVersionedModule(versioned.moduleId, tenantId, versioned.type, `${dash.incidentId}-${versionedIndex}-${versioned.type}`, versioned.hash);
      if (!ensured.ok) return { widgetId, type: versioned.type, status: 'failed', error: { kind: 'module-unavailable', message: ensured.error }, fetchedAt };
      const descriptor = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };
      const key = WidgetDataCache.key({ tenantId, moduleId: versioned.moduleId, descriptor, fromMs: bounds.fromMs, toMs: bounds.toMs });
      const rendered = await this.cache.getOrCompute(key, () => this.engine.renderWidgetWith(tenantId, actor, versioned.moduleId as string, versioned.type, descriptor, bounds, incidentId ?? dash.incidentId));
      return this.toResult(widgetId, versioned.type, rendered, fetchedAt);
    }
    // feature 005: agent-built widgets live on the timeline (agent.widget.*), not in
    // a dashboard version. Resolve the module + trusted descriptor from the widget's
    // `validated` event and execute it per viewer (the credential wall re-runs here).
    const v = validatedById.get(widgetId);
    if (!v) {
      if (failedIds.has(widgetId)) return { widgetId, status: 'failed', error: { kind: 'build-failed', message: 'widget failed to build' }, fetchedAt };
      return { widgetId, status: 'failed', error: { kind: 'not-found', message: `widget ${widgetId} not found` }, fetchedAt };
    }
    const type = v.type ?? 'chart';
    const ensured = await this.engine.ensureModule(v.moduleId, v.build, v.sha256);
    if (!ensured.ok) return { widgetId, type, status: 'failed', error: { kind: 'module-unavailable', message: ensured.error }, fetchedAt };

    const key = WidgetDataCache.key({ tenantId, moduleId: v.moduleId, descriptor: v.descriptor, connectionId: v.build?.scope.connectionId, fromMs: bounds.fromMs, toMs: bounds.toMs });
    const rendered = await this.cache.getOrCompute(key, () => this.engine.renderWidgetWith(tenantId, actor, v.moduleId, type, v.descriptor, bounds, incidentId));
    return this.toResult(widgetId, type, rendered, fetchedAt);
  }

  private toResult(widgetId: string, type: WidgetType, rendered: RenderedWidget, fetchedAt: string): WidgetDataResult {
    // A refused/unavailable source and an empty window both arrive as `partial-data`;
    // the provider's own message rides along so the card can say which (R12 #16).
    const status = rendered.error ? (rendered.error.kind === 'partial-data' ? 'no-data' : 'failed') : 'rendered';
    return {
      widgetId,
      type,
      status,
      ...(rendered.data ? { data: rendered.data } : {}),
      ...(rendered.error ? { error: { kind: rendered.error.kind, message: rendered.error.message } } : {}),
      provenance: rendered.provenance,
      connection: rendered.connection,
      ...(rendered.window ? { window: rendered.window } : {}),
      fetchedAt,
    };
  }

  private async versionEvents(slug: string, incidentId: string): Promise<unknown[]> {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    return timeline.filter((e) => e.type === VERSION_EVENT).map((e) => e.payload);
  }

  private async appendWithRetry(
    slug: string,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    actor: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue; // a concurrent writer took that seq — re-read + retry
        throw e;
      }
    }
    throw new ConflictException('could not append dashboard event after retries');
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }
}
