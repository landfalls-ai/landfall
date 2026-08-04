// dashboards.service.ts — orchestration for the per-incident dynamic dashboard
// (feature 003, US5: T049/T050/T051).
//
// The dashboard is EVENT-SOURCED on the incident timeline (constitution IV),
// reusing feature-001's timeline_events table + its RLS, append-only guarantee,
// transactional outbox, audit, and realtime fan-out. A build appends a
// `dashboard.version.created` event (which auto-broadcasts to viewers, T043/T044);
// the current dashboard + any past version is a projection (fold) of those events
// — replayable. No separate mutable dashboard tables: the timeline is the store.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import type { WidgetIntent } from '@landfall/contracts';
import type { WidgetType } from '@landfall/dashboard-engine';
import { IncidentsService } from '../incidents/incidents.service';
import { DashboardsEngine } from './dashboards.engine';

const VERSION_EVENT = 'dashboard.version.created';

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

@Injectable()
export class DashboardsService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly engine: DashboardsEngine,
    private readonly prisma: PrismaService,
  ) {}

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
  async getWidgetData(slug: string, incidentId: string, widgetId: string, actor: string) {
    const tenantId = await this.resolveTenantId(slug);
    const dash = await this.getDashboard(slug, incidentId);
    const widget = dash?.widgets.find((w) => w.id === widgetId);
    if (widget) {
      if (!widget.moduleId) return { widgetId, type: widget.type, status: 'failed', error: { kind: 'no-module', message: 'widget failed to build' } };
      const rendered = await this.engine.renderWidget(tenantId, actor, widget.moduleId, widget.type);
      return { widgetId, type: widget.type, status: rendered.error ? 'failed' : 'rendered', ...rendered };
    }
    // feature 005: agent-built widgets live on the timeline (agent.widget.*), not in
    // a dashboard version. Resolve the module + trusted descriptor from the widget's
    // `validated` event and execute it per viewer (the credential wall re-runs here).
    return this.getAgentWidgetData(slug, incidentId, widgetId, tenantId, actor);
  }

  /** Live per-viewer render of an agent-built widget from its timeline provenance. */
  private async getAgentWidgetData(slug: string, incidentId: string, widgetId: string, tenantId: string, actor: string) {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    const validated = timeline
      .filter((e) => e.type === 'agent.widget.validated' && (e.payload as { widgetId?: string }).widgetId === widgetId)
      .map((e) => e.payload as { moduleId?: string; type?: WidgetType; descriptor?: { sourceId: number; operationId: number; resourceId: number; tenantId: number } });
    const v = validated[validated.length - 1];
    if (!v?.moduleId || !v.descriptor) {
      const failed = timeline.some((e) => e.type === 'agent.widget.failed' && (e.payload as { widgetId?: string }).widgetId === widgetId);
      if (failed) return { widgetId, status: 'failed', error: { kind: 'build-failed', message: 'widget failed to build' } };
      throw new NotFoundException(`widget ${widgetId} not found`);
    }
    const type = v.type ?? 'chart';
    const rendered = await this.engine.renderWidgetWith(tenantId, actor, v.moduleId, type, v.descriptor);
    const status = rendered.error ? (rendered.error.kind === 'partial-data' ? 'no-data' : 'failed') : 'rendered';
    return { widgetId, type, status, ...rendered };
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
