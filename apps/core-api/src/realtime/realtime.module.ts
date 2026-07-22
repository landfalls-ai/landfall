import { Global, Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimePublisher } from './realtime.publisher';

/**
 * Realtime propagation module (US8).
 *
 * Provides the Socket.IO {@link RealtimeGateway} and the {@link RealtimePublisher}
 * bridge. Marked `@Global` and exporting the publisher so the incidents service
 * can inject it without a circular module import (the publisher is a
 * dependency-free leaf; the gateway binds the live server into it on init).
 * Imports {@link IncidentsModule} for the read-side (`getState` / `getTimeline`)
 * used to build snapshots and resync replays.
 */
@Global()
@Module({
  imports: [IncidentsModule],
  providers: [RealtimeGateway, RealtimePublisher],
  exports: [RealtimePublisher],
})
export class RealtimeModule {}
