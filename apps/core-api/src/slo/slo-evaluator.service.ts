// slo-evaluator.service.ts — stateless, scheduled burn-rate evaluation (feature
// 032, Slice B of GitHub issue #107). On each tick, reads current signal data
// through the EXISTING guardrailed PluginRegistry read proxy (002/013) for
// every defined SLO and caches only the LATEST BurnRateResult per SLO
// in-process (no per-run event — see spec.md Clarifications: nothing downstream
// consumes evaluation history in this slice). Any instance can run this tick
// independently and safely (FR-006/SC-004) — a duplicate concurrent tick just
// recomputes the same answer.
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PluginRegistry } from '@landfall/signals';
import {
  computeBurnRate,
  extractWindowSample,
  DEFAULT_WINDOWS,
  type BurnRateResult,
  type SamplesByWindow,
} from '@landfall/slo';
import { SloDefinitionsService } from './slo-definitions.service';

@Injectable()
export class SloEvaluatorService {
  private readonly logger = new Logger(SloEvaluatorService.name);
  private readonly latest = new Map<string, BurnRateResult>();

  constructor(
    private readonly definitions: SloDefinitionsService,
    private readonly registry: PluginRegistry,
  ) {}

  /** The most recently computed result for one SLO, or `undefined` if it has
   * not been evaluated yet (e.g. just created, before the first tick). */
  getLatest(sloId: string): BurnRateResult | undefined {
    return this.latest.get(sloId);
  }

  /** Runs every 5 minutes — cheap, idempotent, and short enough to feel "live"
   * on the widget without over-polling the read proxy (spec.md Assumptions). */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async evaluateAll(): Promise<void> {
    const defs = await this.definitions.listAll();
    for (const def of defs) {
      try {
        await this.evaluateOne(def);
      } catch (error) {
        this.logger.warn(
          `SLO evaluation failed for ${def.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  /** Evaluate one SLO Definition now and cache the result. Exposed for tests
   * and for a future dev-only manual-trigger hook (quickstart.md). */
  async evaluateOne(def: {
    id: string;
    tenantId: string;
    source: string;
    operation: string;
    params: Record<string, unknown>;
    totalCountPath: string;
    badCountPath: string;
    objectiveBps: number;
    windowDays: number;
  }): Promise<BurnRateResult> {
    const evaluatedAt = new Date().toISOString();
    const ctx = { tenantId: def.tenantId, actorId: 'slo-evaluator' };

    const read = await this.registry.invoke(def.source, def.operation, def.params, ctx);
    const stale = read.partial === true;

    const sample = extractWindowSample(read, def.totalCountPath, def.badCountPath);
    const samplesByWindow: SamplesByWindow = {};
    if (sample) {
      for (const window of DEFAULT_WINDOWS) samplesByWindow[window.label] = sample;
    }

    const result = computeBurnRate({
      definition: { id: def.id, objectiveBps: def.objectiveBps, windowDays: def.windowDays },
      windows: DEFAULT_WINDOWS,
      samplesByWindow,
      sloWindowSample: sample,
      evaluatedAt,
      stale,
      provenance: [{ source: read.source, operation: read.operation, fetchedAt: read.fetchedAt }],
    });

    this.latest.set(def.id, result);
    return result;
  }
}
