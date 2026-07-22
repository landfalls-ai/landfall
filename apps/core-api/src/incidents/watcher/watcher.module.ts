import { Module } from '@nestjs/common';
import { SignalsModule } from '../../signals/signals.module';
import { IncidentsModule } from '../incidents.module';
import { WatcherService } from './watcher.service';

/**
 * Timeline watcher module (feature 002, US5).
 *
 * Wires the read-only {@link WatcherService} into the incident flow: it reads
 * monitored signals through {@link SignalsModule}'s `SignalsService` and appends
 * the derived `signal.threshold_crossed` / `change.detected` timeline events via
 * {@link IncidentsModule}'s `IncidentsService` (whose append path fans out over
 * realtime). Strictly observational — no external system is written.
 *
 * Note: `SignalsModule` already imports `IncidentsModule`, so importing both
 * here is acyclic (incidents does not depend on the watcher).
 */
@Module({
  imports: [SignalsModule, IncidentsModule],
  providers: [WatcherService],
  exports: [WatcherService],
})
export class WatcherModule {}
