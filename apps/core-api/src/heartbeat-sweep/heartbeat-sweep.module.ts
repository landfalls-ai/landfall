// heartbeat-sweep.module.ts — specs/067-heartbeat-sweep (epic #199, story #226).
//
// Dual-imported into `AppModule` (core-api — the coverage controller) and `WorkerAppModule`
// (background-worker — `HeartbeatSweepJob`'s `ScheduledJobRegistry` registration is gated on
// `BACKGROUND_ROLES` including `sweeps`), mirroring `VendorStatusModule`'s own header rationale.
// `TriggersModule` is imported directly here (not relied on transitively) since both the job and
// (indirectly, via sibling story #224) the ping path call `TriggersService.
// ingestHeartbeatSilence` — module visibility is not transitive in this codebase.
import { Module } from '@nestjs/common';
import { TriggersModule } from '../triggers/triggers.module';
import { HeartbeatSweepJob } from './heartbeat-sweep.job';
import { HeartbeatSweepController } from './heartbeat-sweep.controller';

@Module({
  imports: [TriggersModule],
  controllers: [HeartbeatSweepController],
  providers: [HeartbeatSweepJob],
})
export class HeartbeatSweepModule {}
