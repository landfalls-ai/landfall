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
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AiGuardrailsService } from '../ai-guardrails/ai-guardrails.service';
import { entityKey } from '@landfall/contracts';
import type { Scope, WidgetIntent, WidgetTransform } from '@landfall/dashboard-engine';
import { parseWindow, validateWidgetData } from '@landfall/widget-catalog';
import { ARCHITECTURE_MAP_STORE, type ArchitectureMapStore } from '@landfall/architecture-map';
import { DashboardsEngine } from './dashboards.engine';
import { deriveWidgetEntity } from './widget-entity';
import { mapWidgetRequest, type AgentWidgetSpec, type MappedWidget, type RunScopeForWidgets } from './widget-request';
import { buildTopologyGraph } from './topology-graph';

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
  constructor(
    private readonly engine: DashboardsEngine,
    /**
     * 20260921-140000: read directly through the STORE port rather than through
     * `ArchitectureMapService`, because that service's read takes an organisation slug
     * while this build path is keyed by `tenantId`, and a reverse lookup here would be
     * a second query for something the caller already knows. Optional so a test or a
     * deployment without the architecture map still constructs; the platform branch
     * refuses with a reason rather than throwing.
     */
    @Optional() @Inject(ARCHITECTURE_MAP_STORE) private readonly architectureMap?: ArchitectureMapStore,
    // specs/20261010-cost-guardrails: the per-organization cap on widget builds in a day. Optional so a
    // unit spec can build the service without it; `ai-guardrails-wiring.spec.ts` proves it resolves in
    // the real module graphs.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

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
    /** The room the widget is built in: an involvement-gated source (a cluster, a MySQL
     * agent's databases) is read only for it. */
    incidentId?: string,
  ): Promise<WidgetBuildOutcome> {
    // specs/20261010-cost-guardrails: each build runs sandbox compute and reads a data source, so an
    // organization has a daily number of them. A refused build is an outcome the agent reads and tells
    // the room about (`error` is the message a person should see), not an exception, and it writes no
    // timeline events: nothing was requested.
    const refusal = await this.guardrails?.checkWidgetBuild(tenantId);
    if (refusal) return { ok: false, stage: 'build', error: refusal.message };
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

    // ---- platform-built widgets (20260921-140000) -----------------------------
    // No codegen, no module, no sandbox, no credential: Landfall assembles this one
    // from its own tenant-scoped records. It still appends the same `validated` and
    // `executed` pair every other widget produces, so the timeline, the Info view,
    // the resource page and the phase-3 entity stamping all keep working unchanged.
    const subject = mapping.subject;
    if (subject) {
      return this.buildPlatformWidget(tenantId, { ...mapping, subject }, spec, append);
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
    const rendered = await this.engine.renderWidgetWith(tenantId, actor, built.moduleId, mapping.type, mapping.descriptor, window, incidentId);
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

  /**
   * A widget Landfall builds from its own records. Today that means the topology card,
   * assembled from the organisation's architecture map and centred on the entity the
   * request named as its subject.
   *
   * Refusals are explicit rather than empty cards: an organisation with no architecture
   * map is told that, because a blank topology would read as "nothing depends on this",
   * which is a much stronger and quite different claim.
   */
  private async buildPlatformWidget(
    tenantId: string,
    mapping: MappedWidget & { subject: { kind: string; id: string; key: string } },
    spec: AgentWidgetSpec,
    append: AppendFn,
  ): Promise<WidgetBuildOutcome> {
    if (!this.architectureMap) {
      const error = 'topology widgets need the architecture map, which is not available here';
      await append('agent.widget.failed', { widgetId: mapping.widgetId, stage: 'build', error });
      return { ok: false, stage: 'build', error };
    }
    const [elements, relationships] = await Promise.all([
      this.architectureMap.listActiveElements(tenantId),
      this.architectureMap.listActiveRelationships(tenantId),
    ]);
    if (!elements.length) {
      const error = 'this organisation has no architecture map yet, so there is no topology to draw';
      await append('agent.widget.failed', { widgetId: mapping.widgetId, stage: 'build', error });
      return { ok: false, stage: 'build', error };
    }
    const { data, focusElement } = buildTopologyGraph({ elements, relationships, focusKey: mapping.subject.key });
    if (!focusElement) {
      // Refused rather than degraded. Substituting the whole map would put a card on
      // the canvas whose title names something that is not in the picture, and would
      // give any agent a way to draw the organisation's entire architecture map by
      // naming an entity that does not exist (automated review, PR #2266).
      const error = `"${mapping.subject.key}" is not in this organisation's architecture map, so there is no topology to draw for it`;
      await append('agent.widget.failed', { widgetId: mapping.widgetId, stage: 'build', error });
      return { ok: false, stage: 'build', error };
    }
    const check = validateWidgetData(mapping.type, data as unknown as Record<string, unknown>);
    if (!check.ok) {
      // The builder is ours, so this is a bug rather than bad input. It still fails
      // closed: a payload the contract refuses never reaches a canvas.
      const error = `topology payload failed its own contract: ${check.errors.slice(0, 3).join('; ')}`;
      this.logger.error(`widget ${mapping.widgetId}: ${error}`);
      await append('agent.widget.failed', { widgetId: mapping.widgetId, stage: 'build', error });
      return { ok: false, stage: 'build', error };
    }
    const entity = { kind: mapping.subject.kind, id: mapping.subject.id };
    const fetchedAt = new Date().toISOString();
    const provenance = { source: mapping.source, operation: mapping.operation, resource: mapping.resource, entity };
    await append('agent.widget.validated', {
      widgetId: mapping.widgetId,
      type: mapping.type,
      title: spec.title,
      builtBy: 'platform',
      entity,
      entityKey: entityKey(entity),
    });
    await append('agent.widget.executed', {
      widgetId: mapping.widgetId,
      type: mapping.type,
      status: 'rendered',
      data: data as unknown as Record<string, unknown>,
      provenance,
      fetchedAt,
    });
    await append('agent.widget.rendered', { widgetId: mapping.widgetId, type: mapping.type });
    this.logger.debug(`widget ${mapping.widgetId} built by the platform (${mapping.type}) about ${mapping.subject.key}`);
    return { ok: true };
  }
}
