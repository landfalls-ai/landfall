// jobs-health.controller.ts — `GET /health/jobs` (pluggable-core US2, research
// R11): which scheduled jobs THIS process owns and how their last run went.
//
// Read-only and tenant-free, like the rest of `/health`. It exists because a
// job no process owns cannot be detected from inside any one process: the
// operator runbook compares this list across the API and worker processes.
// The route only exists where `ScheduledJobsModule` is mounted (API, worker),
// so an ingest or gateway process answers 404 rather than 500.
import { Controller, Get } from '@nestjs/common';
import { ScheduledJobRegistry, type JobState } from '@landfall/observability';

@Controller('health')
export class JobsHealthController {
  constructor(private readonly registry: ScheduledJobRegistry) {}

  @Get('jobs')
  jobs(): { jobs: JobState[] } {
    return { jobs: this.registry.states() };
  }
}
