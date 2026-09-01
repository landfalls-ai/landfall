import { Module, type DynamicModule } from '@nestjs/common';
import { validate } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeVettingFilter } from './realtime-vetting.filter';
import { RealtimePublisher } from './realtime.publisher';

/**
 * Realtime propagation module (US8).
 *
 * Provides the Socket.IO {@link RealtimeGateway} and the {@link RealtimePublisher}
 * bridge. Global and exporting the publisher so the incidents service can
 * inject it without a circular module import (the publisher is a
 * dependency-free leaf; the gateway binds the live server into it on init).
 * Imports {@link IncidentsModule} for the read-side (`getState` / `getTimeline`)
 * used to build snapshots and resync replays.
 *
 * 20260825-service-extraction-roadmap US3: now a dynamic `register()` — the
 * selfmon/tenant-idp composition pattern, and for the same reason: module
 * metadata is decided before DI exists, and `register()` runs during
 * AppModule's imports-array evaluation, AFTER `AppConfigModule.forRoot()` has
 * loaded `.env` (the validate-flag ordering invariant — a top-level const
 * here would be the voice.module import-time hazard).
 *
 *   REALTIME_MODE=local (default): gateway + publisher in-process — byte-
 *     identical to the pre-extraction module.
 *   REALTIME_MODE=remote: publisher ONLY. No gateway is mounted in this
 *     process; main.ts binds the publisher to the Socket.IO Redis EMITTER,
 *     and the realtime-gateway entrypoint serves the namespace
 *     (contracts/realtime-emitter.md).
 *
 * ⚠️ {@link RealtimeVettingFilter} IS PROVIDED IN **BOTH** MODES (Landfall Edge
 * T033), and the remote branch's `imports` grew from `[]` to
 * `[IncidentsModule]` to allow it. That is deliberate, not an oversight of the
 * "remote stays light" intent: the filter is what stops quarantined and
 * non-admitted content reaching an edge subscriber, the publisher FAILS CLOSED
 * without it (edge subscribers would receive no pushed events at all), and a
 * security property that holds in one deployment mode and not the other is not
 * a security property. `AdmissionGateService` needs only the two global modules
 * (config + Prisma) — the stated reason `admission-gate.service.ts` was split
 * out of `AdmissionService` — so providing it directly costs no module cycle.
 */
@Module({})
export class RealtimeModule {
  static register(): DynamicModule {
    const remote = validate(process.env).REALTIME_MODE === 'remote';
    return {
      module: RealtimeModule,
      global: true,
      imports: [IncidentsModule],
      providers: remote
        ? [RealtimePublisher, RealtimeVettingFilter, AdmissionGateService]
        : [RealtimeGateway, RealtimePublisher, RealtimeVettingFilter, AdmissionGateService],
      exports: [RealtimePublisher],
    };
  }
}
