// ScheduledJobRegistry — single-owner scheduling for every periodic job
// (specs/20260906-202137-pluggable-core, research R11, spec US2 scenario 3).
//
// One instance per process, provided by core-api's `ScheduledJobsModule`
// (which is what imports `ScheduleModule.forRoot()` and `DiscoveryModule`;
// this lib only ships the injectable). On init it discovers every
// `@ScheduledJobProvider()` provider Nest instantiated in this process and:
//   - if `AppConfigService.runsBackgroundRole(job.ownedBy)` is true, registers a
//     `CronJob` with `SchedulerRegistry` and starts it;
//   - otherwise records the job as `deferred` and logs that once. An unmounted
//     feature module contributes no job at all, so nothing is recorded for it.
// Every fire goes through `DistributedLock.tryAcquire('job:<name>', ttl)`, so
// two processes that both own a role never run the same job at the same time.
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AppConfigService } from '@landfall/config';
import { DISTRIBUTED_LOCK, type DistributedLock } from '@landfall/kv';
import { ScheduledJobProvider } from './decorator';
import type { JobResult, JobState, ScheduledJob } from './scheduled-job';

export const SCHEDULED_JOB_REGISTRY_OPTIONS = Symbol('SCHEDULED_JOB_REGISTRY_OPTIONS');

export interface ScheduledJobRegistryOptions {
  /**
   * How long a fire holds the lock before the backend expires it on its own —
   * the ceiling on how long a crashed owner can block the next tick. Default
   * 10 minutes; a job that legitimately runs longer must raise it.
   */
  lockTtlMs?: number;
}

export const DEFAULT_JOB_LOCK_TTL_MS = 10 * 60 * 1000;

/** Lock key for a job, shared by every process regardless of backend. */
export function jobLockKey(name: string): string {
  return `job:${name}`;
}

interface Entry {
  job: ScheduledJob;
  state: JobState;
  cronJob?: CronJob;
}

function isScheduledJob(value: unknown): value is ScheduledJob {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<ScheduledJob>;
  return (
    typeof v.name === 'string' &&
    v.name.length > 0 &&
    typeof v.cron === 'string' &&
    typeof v.ownedBy === 'string' &&
    typeof v.run === 'function'
  );
}

@Injectable()
export class ScheduledJobRegistry implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScheduledJobRegistry.name);
  private readonly entries = new Map<string, Entry>();
  private readonly lockTtlMs: number;

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly config: AppConfigService,
    @Inject(DISTRIBUTED_LOCK) private readonly lock: DistributedLock,
    @Optional()
    @Inject(SCHEDULED_JOB_REGISTRY_OPTIONS)
    options?: ScheduledJobRegistryOptions,
  ) {
    this.lockTtlMs = options?.lockTtlMs ?? DEFAULT_JOB_LOCK_TTL_MS;
  }

  onModuleInit(): void {
    const wrappers = this.discovery.getProviders({ metadataKey: ScheduledJobProvider.KEY });
    for (const wrapper of wrappers) {
      const instance: unknown = wrapper.instance;
      if (!isScheduledJob(instance)) {
        const label = wrapper.name?.toString() ?? '<unknown>';
        throw new Error(
          `@ScheduledJobProvider() ${label} does not implement ScheduledJob ` +
            `(name, cron, ownedBy, run())`,
        );
      }
      this.register(instance);
    }
  }

  onModuleDestroy(): void {
    for (const entry of this.entries.values()) {
      if (!entry.cronJob) continue;
      entry.cronJob.stop();
      if (this.schedulerRegistry.doesExist('cron', entry.job.name)) {
        this.schedulerRegistry.deleteCronJob(entry.job.name);
      }
      entry.cronJob = undefined;
    }
  }

  /**
   * Registers one job with this process. Public so a root module can add a job
   * programmatically; `onModuleInit` calls it for every discovered provider.
   * Throws on a duplicate name or an invalid cron expression — both are code
   * bugs that must fail the boot, not be recorded as state.
   */
  register(job: ScheduledJob): void {
    if (this.entries.has(job.name)) {
      throw new Error(`ScheduledJob "${job.name}" is registered twice`);
    }
    const ownedHere = this.config.runsBackgroundRole(job.ownedBy);
    const entry: Entry = {
      job,
      state: { name: job.name, cron: job.cron, ownedBy: job.ownedBy, ownedHere },
    };
    if (!ownedHere) {
      entry.state.lastResult = 'deferred';
      this.entries.set(job.name, entry);
      this.logger.log(
        `job "${job.name}" (${job.cron}) deferred: role "${job.ownedBy}" is not run by this process`,
      );
      return;
    }
    // Constructed stopped; SchedulerRegistry.addCronJob does not start jobs
    // (that is the @Cron explorer's doing), so we start explicitly.
    const cronJob = new CronJob(job.cron, () => {
      void this.fire(job.name);
    });
    this.schedulerRegistry.addCronJob(job.name, cronJob);
    cronJob.start();
    entry.cronJob = cronJob;
    this.entries.set(job.name, entry);
    this.logger.log(`job "${job.name}" (${job.cron}) scheduled: role "${job.ownedBy}" runs here`);
  }

  /** Per-process ownership and last-run state, for `GET /health/jobs`. */
  states(): JobState[] {
    return [...this.entries.values()].map((e) => ({ ...e.state }));
  }

  /**
   * Fires a job now, exactly as a cron tick would — lock, run, record. Exposed
   * for tests and for an operator's manual trigger. A job this process does not
   * own is NOT run: it stays `deferred`, because the point of ownership is that
   * the other process is the one that runs it. Never throws.
   */
  async fireNow(name: string): Promise<JobResult> {
    return this.fire(name);
  }

  private async fire(name: string): Promise<JobResult> {
    const entry = this.entries.get(name);
    if (!entry) {
      this.logger.warn(`fire requested for unknown job "${name}"`);
      return 'failed';
    }
    if (!entry.state.ownedHere) return 'deferred';
    const startedAt = new Date().toISOString();
    let result: JobResult;
    let error: string | undefined;
    try {
      const handle = await this.lock.tryAcquire(jobLockKey(name), this.lockTtlMs);
      if (handle === null) {
        result = 'skipped-lock';
      } else {
        try {
          await entry.job.run();
          result = 'ran';
        } catch (e) {
          result = 'failed';
          error = e instanceof Error ? e.message : String(e);
        } finally {
          await this.lock.release(handle).catch((e: unknown) => {
            this.logger.warn(
              `job "${name}": lock release failed: ${e instanceof Error ? e.message : String(e)}`,
            );
          });
        }
      }
    } catch (e) {
      // A throwing lock backend is a contract violation (the port is
      // fail-open); still never let it escape a cron tick.
      result = 'failed';
      error = e instanceof Error ? e.message : String(e);
    }
    entry.state.lastRunAt = startedAt;
    entry.state.lastResult = result;
    entry.state.lastError = error;
    if (result === 'failed') {
      this.logger.error(`job "${name}" failed: ${error}`);
    }
    return result;
  }
}
