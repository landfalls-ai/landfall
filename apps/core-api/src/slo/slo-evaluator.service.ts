// slo-evaluator.service.ts — stateless, scheduled burn-rate evaluation (feature
// 032, Slice B of GitHub issue #107). On each tick, reads current signal data
// through the EXISTING guardrailed PluginRegistry read proxy (002/013) for
// every defined SLO and caches only the LATEST BurnRateResult per SLO
// in-process (no per-run event — see spec.md Clarifications: nothing downstream
// consumes evaluation history in this slice). Any instance can run this tick
// independently and safely (FR-006/SC-004) — a duplicate concurrent tick just
// recomputes the same answer.
import { AppConfigService } from '@landfall/config';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PluginRegistry } from '@landfall/signals';
import {
  computeBurnRate,
  extractWindowSample,
  scopedParams,
  DAY_MS,
  DEFAULT_WINDOWS,
  type BurnRateProvenance,
  type BurnRateResult,
  type SamplesByWindow,
  type TimeParamEncoding,
  type WindowSample,
} from '@landfall/slo';
import { SloDefinitionsService } from './slo-definitions.service';
import { SloBurnRateCache } from './slo-burn-rate.cache';
import { errorMessage } from '../common/error-message';
import { isBusinessImpactEnabled } from '../business-impact/business-impact-flag';
import { BusinessImpactService } from '../business-impact/business-impact.service';

@ScheduledJobProvider()
@Injectable()
export class SloEvaluatorService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'slo-evaluate';
  readonly cron = CronExpression.EVERY_5_MINUTES;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.evaluateAll();
  }

  private readonly logger = new Logger(SloEvaluatorService.name);

  constructor(
    // Kept as a constructor parameter so the injection order (and every spec's
    // positional fake) is unchanged; its only reader was the BACKGROUND_ROLES guard,
    // which now lives in ScheduledJobRegistry (pluggable-core US2).
    _config: AppConfigService,
    private readonly definitions: SloDefinitionsService,
    private readonly registry: PluginRegistry,
    private readonly cache: SloBurnRateCache,
    // specs/20261017-business-impact-v2 slice 2: resolves BusinessImpactService lazily (the incident-reader idiom),
    // so this module takes no constructor edge to an optional feature. Optional so positional test fakes still work.
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** The most recently computed result for one SLO, or `undefined` if it has not
   * been evaluated recently. Reads the SHARED store, so any instance answers
   * identically regardless of which one ran the tick (FR-006 / SC-004). */
  getLatest(tenantId: string, sloId: string): Promise<BurnRateResult | undefined> {
    return this.cache.get(tenantId, sloId);
  }

  /** Runs every 5 minutes — cheap, idempotent, and short enough to feel "live"
   * on the widget without over-polling the read proxy (spec.md Assumptions). */
  async evaluateAll(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    // Cluster-wide single-flight: without this, every replica performs the same
    // external reads on the same schedule for identical results.
    const token = await this.cache.acquireTick();
    if (!token) {
      this.logger.debug('another instance holds the evaluator tick — skipping');
      return;
    }
    try {
      const defs = await this.definitions.listAll();
      for (const def of defs) {
        try {
          await this.evaluateOne(def);
        } catch (error) {
          this.logger.warn(
            `SLO evaluation failed for ${def.id}: ${errorMessage(error)}`,
          );
        }
      }
    } finally {
      // Release as soon as this tick finishes rather than waiting out the TTL,
      // so the next tick 5 minutes from now is never blocked by this one.
      await this.cache.releaseTick(token);
    }
  }

  /** Evaluate one SLO Definition now and cache the result. Exposed for tests
   * and for a future dev-only manual-trigger hook (quickstart.md). */
  async evaluateOne(def: {
    id: string;
    tenantId: string;
    name?: string;
    source: string;
    operation: string;
    params: Record<string, unknown>;
    totalCountPath: string;
    badCountPath: string;
    objectiveBps: number;
    windowDays: number;
    startParamKey?: string | null;
    endParamKey?: string | null;
    timeParamEncoding?: TimeParamEncoding | null;
  }): Promise<BurnRateResult> {
    const evaluatedAt = new Date().toISOString();
    const nowMs = Date.parse(evaluatedAt);
    const ctx = { tenantId: def.tenantId, actorId: 'slo-evaluator' };

    const keys =
      def.startParamKey && def.endParamKey
        ? {
            startParamKey: def.startParamKey,
            endParamKey: def.endParamKey,
            encoding: def.timeParamEncoding ?? ('iso' as const),
          }
        : undefined;

    let stale = false;
    const provenance: BurnRateProvenance[] = [];

    // PR #114 review finding #2: the fast/slow/full-window budget numbers each
    // need their OWN time-scoped read (a static single read reused everywhere
    // silently reports a whole rolling-windowDays budget as exhausted by one
    // brief blip). Without a declared key pair there is no safe way to slide
    // the query, so that case falls back to one read reused everywhere,
    // matching this method's exact pre-fix behavior (not a regression).
    const readSample = async (lookbackMs: number): Promise<WindowSample | null> => {
      const params = scopedParams(def.params, keys, nowMs, lookbackMs);
      const read = await this.registry.invoke(def.source, def.operation, params, ctx);
      if (read.partial) stale = true;
      provenance.push({ source: read.source, operation: read.operation, fetchedAt: read.fetchedAt });
      return extractWindowSample(read, def.totalCountPath, def.badCountPath);
    };

    const samplesByWindow: SamplesByWindow = {};
    let sloWindowSample: WindowSample | null;

    if (keys) {
      for (const window of DEFAULT_WINDOWS) {
        const sample = await readSample(window.longMs);
        if (sample) samplesByWindow[window.label] = sample;
      }
      sloWindowSample = await readSample(def.windowDays * DAY_MS);
    } else {
      const sample = await readSample(0);
      if (sample) {
        for (const window of DEFAULT_WINDOWS) samplesByWindow[window.label] = sample;
      }
      sloWindowSample = sample;
    }

    const result = computeBurnRate({
      definition: { id: def.id, objectiveBps: def.objectiveBps, windowDays: def.windowDays },
      windows: DEFAULT_WINDOWS,
      samplesByWindow,
      sloWindowSample,
      evaluatedAt,
      stale,
      provenance,
    });

    await this.cache.set(def.tenantId, def.id, result);
    await this.notifyBusinessImpact(def, result);
    return result;
  }

  /**
   * specs/20261017-business-impact-v2 slice 2: let business impact record a fast burn on the open incidents that
   * reach a process this SLO measures. Off by default; any failure is logged and never fails the evaluation.
   */
  private async notifyBusinessImpact(def: { id: string; tenantId: string; name?: string }, result: BurnRateResult): Promise<void> {
    if (!this.moduleRef || !isBusinessImpactEnabled()) return;
    try {
      const svc = this.moduleRef.get(BusinessImpactService, { strict: false });
      await svc.onSloEvaluated(
        def.tenantId,
        { id: def.id, name: def.name ?? 'an SLO' },
        result.windows.map((w) => ({ label: w.window.label, burnMultiple: w.burnMultiple })),
      );
    } catch (error) {
      this.logger.warn(`business impact not told about SLO ${def.id}: ${errorMessage(error)}`);
    }
  }
}
