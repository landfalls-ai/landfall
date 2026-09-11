// heartbeats.module.ts — specs/066-tenant-heartbeats (epic #199, story #224).
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
// specs/067-heartbeat-sweep (research.md R3): imported for `TriggersService` injection alone
// (the ping path's recovery hook), the same shape `TriggersModule` is imported into other
// sibling modules for a single service.
import { TriggersModule } from '../triggers/triggers.module';
import { HeartbeatsController } from './heartbeats.controller';
import { HeartbeatPingController } from './heartbeat-ping.controller';
import { HeartbeatsService } from './heartbeats.service';
import { HeartbeatPingGuard } from './heartbeat-ping.guard';
import { HeartbeatPingThrottleGuard } from './heartbeat-ping-throttle.guard';

@Module({
  imports: [AuditModule, TriggersModule],
  controllers: [HeartbeatsController, HeartbeatPingController],
  providers: [HeartbeatsService, SessionAuthGuard, HeartbeatPingGuard, HeartbeatPingThrottleGuard],
  exports: [HeartbeatsService],
})
export class HeartbeatsModule {}
