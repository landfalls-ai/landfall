// diagnosis.service.ts — runs the Diagnosis Agent (feature 004) inside core-api
// and streams its steps onto the incident timeline (feature 001). The agent is
// the ESM Strands lib, loaded via a native dynamic import; its tool ports are
// bound here to the trusted incident context. Model = local Ollama/Qwen (dev).
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import { DashboardsEngine } from '../dashboards/dashboards.engine';
import { mapWidgetRequest, type AgentWidgetSpec } from '../dashboards/widget-request';
import { loadDiagnosisEngine } from './esm-loader';

const AGENT_ACTOR = 'diagnosis-agent';

@Injectable()
export class DiagnosisService {
  private readonly logger = new Logger(DiagnosisService.name);
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly engine: DashboardsEngine,
  ) {}

  /** Start an agent run for an incident (fire-and-forget; events land on the timeline). */
  async startRun(slug: string, incidentId: string, _actor: string): Promise<{ status: string; incidentId: string }> {
    // serialized, ordered timeline-append queue (tool callbacks enqueue; never block the model)
    let queue: Promise<void> = Promise.resolve();
    const enqueue = (type: string, payload: Record<string, unknown>) => {
      queue = queue.then(() => this.append(slug, incidentId, type, payload).catch((e) => this.logger.warn(`append ${type}: ${(e as Error).message}`)));
    };
    const enqueueTask = (fn: () => Promise<void>) => {
      queue = queue.then(() => fn().catch((e) => this.logger.warn(`widget task: ${(e as Error).message}`)));
    };

    // Emit `agent.run.started` BEFORE loading the (ESM) engine, so the run is
    // observable on the timeline even if the engine/model can't load in this
    // environment (it then falls through to `agent.run.gaveup`).
    enqueue('agent.run.started', { model: 'qwen (ollama)' });

    void (async () => {
      try {
        const tenantId = await this.resolveTenantId(slug);
        const engine = await loadDiagnosisEngine();
        const { buildModel, runInvestigation, SCENARIO } = engine;
        const ctx = { tenantId, incidentId, entityHint: SCENARIO.ctx.entityHint, scope: SCENARIO.ctx.scope };
        const ports = {
          data: { query: async (_c: unknown, i: { resource: string }) => (SCENARIO.data as Record<string, unknown>)[i.resource] ?? { error: 'no such resource' } },
          narrate: (e: { kind: string; source?: string; operation?: string; resource?: string }) => {
            if (e.kind === 'query') enqueue('agent.query', { source: e.source, operation: e.operation, resource: e.resource });
            if (e.kind === 'denied') enqueue('agent.query', { denied: true, resource: e.resource });
          },
          finding: (f: Record<string, unknown>) => enqueue('agent.finding', f),
          // feature 005: realize the widget through the engine (codegen → validate →
          // sign → sandbox-execute against the credential-proxied data), event-sourced.
          widget: (w: AgentWidgetSpec) => enqueueTask(() => this.buildAndRenderWidget(slug, incidentId, tenantId, ctx.scope, w)),
          hypothesis: (h: Record<string, unknown>) => enqueue('agent.hypothesis.raised', h),
          proposal: (p: Record<string, unknown>) => enqueue('agent.remediation.proposed', p),
        };
        await runInvestigation(ctx, ports, { model: buildModel() });
        enqueue('agent.run.concluded', { ok: true });
      } catch (e) {
        this.logger.error(`diagnosis run failed: ${(e as Error).message}`);
        enqueue('agent.run.gaveup', { error: (e as Error).message });
      }
      await queue;
    })();

    return { status: 'started', incidentId };
  }

  /**
   * The feature-005 seam: turn one agent widget request into REAL executed data on
   * the canvas. Maps the request to engine inputs (rejecting anything out of scope),
   * builds + signs the widget module (template codegen through the feature-003
   * pipeline, with self-debug), executes it once through the credential wall, and
   * event-sources every lifecycle transition with actor + provenance. On failure it
   * appends an honest `agent.widget.failed`/`no-data` — never a fabricated series.
   */
  private async buildAndRenderWidget(
    slug: string,
    incidentId: string,
    tenantId: string,
    runScope: { resources?: string[] } | undefined,
    spec: AgentWidgetSpec,
  ): Promise<void> {
    const q = spec.request?.query ?? { source: '', operation: '', resource: '' };
    await this.append(slug, incidentId, 'agent.widget.requested', {
      widgetId: spec.widgetId, widgetType: spec.type, title: spec.title, resource: q.resource, rationale: spec.rationale ?? '',
    });

    const mapping = mapWidgetRequest(spec, tenantId, runScope);
    if (!mapping.ok) {
      await this.append(slug, incidentId, 'agent.widget.failed', { widgetId: spec.widgetId, stage: mapping.stage, error: mapping.error });
      return;
    }
    await this.append(slug, incidentId, 'agent.widget.codegen', { widgetId: mapping.widgetId, transform: mapping.transform, type: mapping.type });

    const built = await this.engine.buildAgentWidget(tenantId, { intent: mapping.intent, scope: mapping.scope, transform: mapping.transform });
    if (!built.ok || !built.moduleId) {
      await this.append(slug, incidentId, 'agent.widget.failed', { widgetId: mapping.widgetId, stage: 'build', error: built.error ?? 'build failed' });
      return;
    }
    // record the trusted descriptor so the live endpoint can re-render this widget
    // per viewer on demand (US3) without trusting any client-supplied indices.
    await this.append(slug, incidentId, 'agent.widget.validated', {
      widgetId: mapping.widgetId, moduleId: built.moduleId, sha256: built.hash, type: mapping.type, descriptor: mapping.descriptor,
    });
    await this.append(slug, incidentId, 'agent.widget.signed', { widgetId: mapping.widgetId, moduleId: built.moduleId, sha256: built.hash });

    const provenance = { source: mapping.source, operation: mapping.operation, resource: mapping.resource, moduleId: built.moduleId, sha256: built.hash };
    const rendered = await this.engine.renderWidgetWith(tenantId, AGENT_ACTOR, built.moduleId, mapping.type, mapping.descriptor);
    if (rendered.error) {
      // source unavailable / empty window → honest "no-data"; anything else → failed
      if (rendered.error.kind === 'partial-data') {
        await this.append(slug, incidentId, 'agent.widget.executed', {
          widgetId: mapping.widgetId, moduleId: built.moduleId, type: mapping.type, status: 'no-data', data: null, provenance,
        });
      } else {
        await this.append(slug, incidentId, 'agent.widget.failed', { widgetId: mapping.widgetId, stage: 'execute', error: rendered.error.message });
        return;
      }
    } else {
      await this.append(slug, incidentId, 'agent.widget.executed', {
        widgetId: mapping.widgetId, moduleId: built.moduleId, type: mapping.type, status: 'rendered', data: rendered.data, provenance,
      });
    }
    await this.append(slug, incidentId, 'agent.widget.rendered', { widgetId: mapping.widgetId, moduleId: built.moduleId, type: mapping.type });
  }

  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, 'diagnosis-agent');
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }
}
