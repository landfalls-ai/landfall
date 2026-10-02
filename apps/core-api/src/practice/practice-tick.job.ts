// practice-tick.job.ts — Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The simulation's clock. Every 20 seconds, for every demo run in progress: read
// what people changed in its sandbox, write what happened since the last tick,
// record whether the system has recovered, and end a run that is abandoned (30
// minutes with no change in the sandbox and nobody writing in the room) or too old
// (2 hours). A run stuck in `preparing` for two minutes is failed and cleaned up.
//
// A `ScheduledJob`: no cron decorator of its own. `ScheduledJobRegistry` gates it on
// `BACKGROUND_ROLES` including `sweeps` (the background-worker process) and runs
// each fire under a distributed lock, so two workers never tick one run at once and
// a slow tick is never overlapped by the next. The run's whole state lives in its
// row, so a restart or a redeploy loses nothing.
//
// Tenant discovery is `landfall_list_practice_tenant_ids()` (migration 0069): this
// process connects with row-level security forced and no tenant set, so a bare
// read of `practice_runs` returns nothing. On a `db push` schema (local, CI) the
// function does not exist and the connection is not under RLS, so the fallback is a
// direct read; it is never assumed safe against a real deployment.
import { Injectable, Logger } from '@nestjs/common';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { AppConfigService } from '@landfall/config';
import { isUndefinedFunction, PrismaService } from '@landfall/persistence';
import { errorMessage } from '../common/error-message';
import { PracticeRunsService, PREPARING_LIMIT_MS } from './practice-runs.service';

export const PRACTICE_TICK_CRON = '*/20 * * * * *';
/** With the feature off for everybody, look for leftover runs once every this many fires. */
export const OFF_LOOK_EVERY = 15;

@ScheduledJobProvider()
@Injectable()
export class PracticeTickJob implements ScheduledJob {
  readonly name = 'practice-tick';
  readonly cron = PRACTICE_TICK_CRON;
  readonly ownedBy = 'sweeps' as const;

  private readonly logger = new Logger(PracticeTickJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly runs: PracticeRunsService,
  ) {}

  /** Fires seen while the feature was off for everybody (see `run`). */
  private idleFires = 0;

  async run(): Promise<void> {
    // Off for everybody: nobody can start a run, so there is normally nothing to
    // find. A run that was in progress when the switch was turned off still has to
    // be ended and its sandbox released, so the job keeps looking, every fifteenth
    // fire (five minutes) rather than every fire.
    if (!this.config.practiceEnabledAnywhere) {
      const look = this.idleFires % OFF_LOOK_EVERY === 0;
      this.idleFires += 1;
      if (!look) return;
    } else {
      this.idleFires = 0;
    }
    for (const tenantId of await this.tenantIds()) {
      try {
        await this.tickTenant(tenantId, Date.now());
      } catch (error) {
        // One organization's failure never stops the others' simulations.
        this.logger.warn(`practice tick: tenant ${tenantId} failed: ${errorMessage(error)}`);
      }
    }
  }

  private async tenantIds(): Promise<string[]> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_practice_tenant_ids()`;
      return rows.map((r) => r.tenant_id);
    } catch (error) {
      if (!isUndefinedFunction(error)) {
        this.logger.debug(`practice tick: tenant discovery unavailable (${errorMessage(error)})`);
        return [];
      }
    }
    try {
      const rows = await this.prisma.practiceRun.findMany({
        where: { state: { in: ['preparing', 'running'] } },
        select: { tenantId: true },
        distinct: ['tenantId'],
      });
      return rows.map((r) => r.tenantId);
    } catch (error) {
      this.logger.debug(`practice tick: tenant discovery unavailable (${errorMessage(error)})`);
      return [];
    }
  }

  /** Public for tests: every run in progress for one organization, one after another. */
  async tickTenant(tenantId: string, now: number): Promise<void> {
    const runs = await this.runs.activeRuns(tenantId);
    if (runs.length === 0) return;
    const slug = await this.runs.slugOf(tenantId);
    if (!slug) return;
    const enabled = this.runs.enabledFor(slug);
    for (const run of runs) {
      try {
        // The feature was switched off for this organization with a demo in
        // progress: end it, release its sandbox, close its room.
        if (!enabled) {
          await this.runs.endRun(slug, run, 'disabled');
          continue;
        }
        if (run.state === 'preparing') {
          if (now - run.startedAt.getTime() >= PREPARING_LIMIT_MS) await this.runs.failStalePreparing(slug, run);
          continue;
        }
        await this.runs.tickRun(slug, run, now);
      } catch (error) {
        this.logger.warn(`practice tick: run ${run.id} failed: ${errorMessage(error)}`);
      }
    }
  }
}
