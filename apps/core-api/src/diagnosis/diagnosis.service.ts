// diagnosis.service.ts — runs the Diagnosis Agent (feature 004) inside core-api
// and streams its steps onto the incident timeline (feature 001). The agent is
// the ESM Strands lib, loaded via a native dynamic import; its tool ports are
// bound here to the trusted incident context. Model = local Ollama/Qwen (dev).
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import { loadDiagnosisEngine } from './esm-loader';

@Injectable()
export class DiagnosisService {
  private readonly logger = new Logger(DiagnosisService.name);
  constructor(private readonly incidents: IncidentsService, private readonly prisma: PrismaService) {}

  /** Start an agent run for an incident (fire-and-forget; events land on the timeline). */
  async startRun(slug: string, incidentId: string, _actor: string): Promise<{ status: string; incidentId: string }> {
    const tenantId = await this.resolveTenantId(slug);
    const engine = await loadDiagnosisEngine();
    const { buildModel, runInvestigation, SCENARIO } = engine;

    const ctx = { tenantId, incidentId, entityHint: SCENARIO.ctx.entityHint, scope: SCENARIO.ctx.scope };

    // serialized, ordered timeline-append queue (tool callbacks enqueue; never block the model)
    let queue: Promise<void> = Promise.resolve();
    const enqueue = (type: string, payload: Record<string, unknown>) => {
      queue = queue.then(() => this.append(slug, incidentId, type, payload).catch((e) => this.logger.warn(`append ${type}: ${(e as Error).message}`)));
    };

    const ports = {
      data: { query: async (_c: unknown, i: { resource: string }) => (SCENARIO.data as Record<string, unknown>)[i.resource] ?? { error: 'no such resource' } },
      narrate: (e: { kind: string; source?: string; operation?: string; resource?: string }) => {
        if (e.kind === 'query') enqueue('agent.query', { source: e.source, operation: e.operation, resource: e.resource });
        if (e.kind === 'denied') enqueue('agent.query', { denied: true, resource: e.resource });
      },
      finding: (f: Record<string, unknown>) => enqueue('agent.finding', f),
      widget: (w: { widgetId: string; type: string; title: string; request: { query: { resource: string } }; rationale: string }) =>
        enqueue('agent.widget.requested', { widgetId: w.widgetId, widgetType: w.type, title: w.title, resource: w.request.query.resource, rationale: w.rationale }),
      hypothesis: (h: Record<string, unknown>) => enqueue('agent.hypothesis.raised', h),
      proposal: (p: Record<string, unknown>) => enqueue('agent.remediation.proposed', p),
    };

    enqueue('agent.run.started', { entity: ctx.entityHint, model: 'qwen (ollama)' });
    void (async () => {
      try {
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
