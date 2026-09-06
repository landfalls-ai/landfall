// scheduled-jobs.module.ts — the ONE owner of `ScheduleModule.forRoot()` in
// core-api (pluggable-core US2, research R11, review F2).
//
// Before this feature seven feature modules each imported
// `ScheduleModule.forRoot()` and every `@Cron` method opened with its own copy
// of the `runsBackgroundRole('sweeps')` guard. Two of those imports were
// conditional (selfmon, mcp-gateway), and the ingest root deliberately avoided
// `EdgeModule` just to keep a scheduler out of that process. Ownership is now
// structural instead: this module is mounted in exactly two roots — `AppModule`
// and `WorkerAppModule` — so the ingest and realtime-gateway processes never
// construct a scheduler at all, and `ScheduledJobRegistry` (libs/observability)
// decides per job, from `BACKGROUND_ROLES`, whether THIS process owns it, and
// runs every owned job under a `DistributedLock` so two owners never overlap.
//
// Jobs are ordinary providers decorated `@ScheduledJobProvider()` in their own
// feature modules; `DiscoveryService` finds them. A feature module that is not
// mounted in a root contributes no job there — the conditional registrations
// keep exactly their old effect without a conditional scheduler.
import { DiscoveryModule } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ScheduledJobRegistry } from '@landfall/observability';
import { JobsHealthController } from './jobs-health.controller';

@Module({
  imports: [ScheduleModule.forRoot(), DiscoveryModule],
  providers: [ScheduledJobRegistry],
  controllers: [JobsHealthController],
  exports: [ScheduledJobRegistry],
})
export class ScheduledJobsModule {}
