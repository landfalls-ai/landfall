// widget-build.service.ts — feature 20260904-130050 (canvas widgets v3). ONE
// build-and-render path for agent widgets, shared by the full investigation
// (`DiagnosisService`) and the directed chat turn (`ChatReactionService`).
//
// Extracted from `DiagnosisService.buildAndRenderWidget` (feature 005) because the
// chat path could never build a widget at all: it appended an honest `no-data`
// note and moved on (senior design review, finding 2), so "ask Beacon in chat for
// a chart" produced an empty card. Both callers now realize the widget through the
// same codegen → validate → sign → sandbox-execute pipeline, event-sourced with
// actor + provenance, and the `validated` event records the BUILD INPUTS so a
// module can be rebuilt after a restart (research.md R8).
import { Injectable, Logger } from '@nestjs/common';
import { entityKey } from '@landfall/contracts';
import type { Scope, WidgetIntent, WidgetTransform } from '@landfall/dashboard-engine';
import { parseWindow } from '@landfall/widget-catalog';
import { DashboardsEngine } from './dashboards.engine';
import { deriveWidgetEntity } from './widget-entity';
import { mapWidgetRequest, type AgentWidgetSpec, type RunScopeForWidgets } from './widget-request';

/** Everything `DashboardsEngine.buildAgentWidget` needs; recorded on `agent.widget.validated`. */
export interface BuildInputs {
  intent: WidgetIntent;
  scope: Scope;
  transform: WidgetTransform;
}

/** The real outcome, threaded back to `add_widget`/`check_widget_status`. */
export interface WidgetBuildOutcome {
  ok: boolean;
  stage?: 'scope' | 'build' | 'execute';
  error?: string;
}

export type AppendFn = (type: string, payload: Record<string, unknown>) => Promise<number>;

@Injectable()
export class WidgetBuildService {
  private readonly logger = new Logger(WidgetBuildService.name);
  constructor(private readonly engine: DashboardsEngine) {}

  /**
   * Turn one agent widget request into REAL executed data on the canvas. Maps the
   * request to engine inputs (rejecting anything out of scope), builds + signs the
   * module (template codegen, self-debug), executes it once through the credential
   * wall for the widget's own default window (or the trailing default), and
   * event-sources every lifecycle transition. On failure it appends an honest
   * `agent.widget.failed`/`no-data` — never a fabricated series.
   */
  async buildAndRender(
    tenantId: string,
    runScope: RunScopeForWidgets | undefined,
    spec: AgentWidgetSpec,
    append: AppendFn,
    actor: string,
  ): Promise<WidgetBuildOutcome> {
    const q = spec.request?.query ?? { source: '', operation: '', resource: '' };
    await append('agent.widget.requested', {
      // #1045: source carried from the build's own request, not fabricated —
      // lets the "building…" chat line show which data source the widget will
      // depend on before the build even completes, same badge as the finished card.
      widgetId: spec.widgetId,
      widgetType: spec.type,
      title: spec.title,
      source: q.source,
      resource: q.resource,
      rationale: spec.rationale ?? '',
      ...(spec.request?.window ? { window: spec.request.window } : {}),
      ...(spec.request?.groupBy ? { groupBy: spec.request.groupBy } : {}),
    });

    const mapping = mapWidgetRequest(spec, tenantId, runScope);
    if (!mapping.ok) {
      await append('agent.widget.failed', { widgetId: spec.widgetId, stage: mapping.stage, error: mapping.error });
      return { ok: false, stage: mapping.stage, error: mapping.error };
    }
    await append('agent.widget.codegen', { widgetId: mapping.widgetId, transform: mapping.transform, type: mapping.type });

    const built = await this.engine.buildAgentWidget(tenantId, { intent: mapping.intent, scope: mapping.scope, transform: mapping.transform });
    if (!built.ok || !built.moduleId) {
      const error = built.error ?? 'build failed';
      await append('agent.widget.failed', { widgetId: mapping.widgetId, stage: 'build', error });
      return { ok: false, stage: 'build', error };
    }
    const build: BuildInputs = { intent: mapping.intent, scope: mapping.scope, transform: mapping.transform };
    // 20260921-112107 (research R2): the entity this read is ABOUT, derived here once
    // and never again on read. `entityKey` is the flat projection the resource page's
    // indexed lookup matches on; `title` rides along because that page reads only
    // `validated` rows and cannot reach the `requested` event's title.
    const entity = deriveWidgetEntity({ source: mapping.source, operation: mapping.operation, resource: mapping.resource, params: mapping.scope.query?.params });
    // record the trusted descriptor + build inputs so the live endpoint can re-render
    // this widget per viewer on demand (US3) — and rebuild it after a restart — without
    // trusting any client-supplied indices.
    await append('agent.widget.validated', {
      widgetId: mapping.widgetId,
      moduleId: built.moduleId,
      sha256: built.hash,
      type: mapping.type,
      title: spec.title,
      descriptor: mapping.descriptor,
      build,
      ...(mapping.window ? { window: mapping.window } : {}),
      ...(entity ? { entity, entityKey: entityKey(entity) } : {}),
    });
    await append('agent.widget.signed', { widgetId: mapping.widgetId, moduleId: built.moduleId, sha256: built.hash });

    const provenance = {
      source: mapping.source,
      operation: mapping.operation,
      resource: mapping.resource,
      moduleId: built.moduleId,
      sha256: built.hash,
      ...(mapping.scope.connectionId ? { connectionId: mapping.scope.connectionId } : {}),
      ...(entity ? { entity } : {}),
    };
    const parsedWindow = mapping.window ? parseWindow(mapping.window) : undefined;
    const window = parsedWindow && !('error' in parsedWindow) ? { fromMs: parsedWindow.fromMs, toMs: parsedWindow.toMs } : undefined;
    const rendered = await this.engine.renderWidgetWith(tenantId, actor, built.moduleId, mapping.type, mapping.descriptor, window);
    const fetchedAt = new Date().toISOString();
    if (rendered.error) {
      // source unavailable / empty window → honest "no-data"; anything else → failed
      if (rendered.error.kind === 'partial-data') {
        await append('agent.widget.executed', {
          widgetId: mapping.widgetId, moduleId: built.moduleId, type: mapping.type, status: 'no-data', data: null, provenance, fetchedAt,
          ...(rendered.window ? { window: rendered.window } : {}),
          error: rendered.error.message,
        });
      } else {
        await append('agent.widget.failed', { widgetId: mapping.widgetId, stage: 'execute', error: rendered.error.message });
        return { ok: false, stage: 'execute', error: rendered.error.message };
      }
    } else {
      await append('agent.widget.executed', {
        widgetId: mapping.widgetId, moduleId: built.moduleId, type: mapping.type, status: 'rendered', data: rendered.data, provenance, fetchedAt,
        ...(rendered.window ? { window: rendered.window } : {}),
      });
    }
    await append('agent.widget.rendered', { widgetId: mapping.widgetId, moduleId: built.moduleId, type: mapping.type });
    this.logger.debug(`widget ${mapping.widgetId} rendered (${mapping.type}) for ${mapping.source}/${mapping.operation}`);
    return { ok: true };
  }
}
