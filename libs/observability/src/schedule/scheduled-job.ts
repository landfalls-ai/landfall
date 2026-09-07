// ScheduledJob — the one shape every periodic job in the platform takes
// (specs/20260906-202137-pluggable-core, research R11, contracts/phase-1-ports.md).
//
// A job declares WHICH background role owns it; it never asks
// `runsBackgroundRole` itself. The registry decides, per process, whether the
// job is registered with the scheduler at all, and wraps every run in a
// distributed lock so two owning processes never run one job concurrently.
import type { BackgroundRole } from '@landfall/config';

export interface ScheduledJob {
  /** Unique across the platform; doubles as the scheduler and lock key (`job:<name>`). */
  readonly name: string;
  /** A cron expression accepted by the `cron` package (what `@nestjs/schedule` uses). */
  readonly cron: string;
  /** The `BACKGROUND_ROLES` entry that owns this job (research R11: today all ten are `sweeps`). */
  readonly ownedBy: BackgroundRole;
  run(): Promise<void>;
}

export type JobResult = 'ran' | 'skipped-lock' | 'failed' | 'deferred';

/** Per-process view of one job, as returned by `GET /health/jobs`. */
export interface JobState {
  name: string;
  cron: string;
  ownedBy: BackgroundRole;
  /** Whether THIS process registered the job with its scheduler. */
  ownedHere: boolean;
  /** ISO timestamp of the last time this process fired the job (attempted or ran). */
  lastRunAt?: string;
  lastResult?: JobResult;
  lastError?: string;
}
