// heartbeat-ping.controller.ts — specs/066-tenant-heartbeats (epic #199, story #224). The ping
// route lives in its own controller (a different guard chain from the session-authenticated CRUD
// routes) — mirrors how `POST /triggers` lives separately from session-authenticated routes.
import { Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { HeartbeatPingThrottleGuard } from './heartbeat-ping-throttle.guard';
import { HeartbeatPingGuard, type HeartbeatPingRequest } from './heartbeat-ping.guard';
import { HeartbeatsService } from './heartbeats.service';

@Controller('o/:slug/heartbeats')
export class HeartbeatPingController {
  constructor(private readonly heartbeats: HeartbeatsService) {}

  /**
   * `POST /o/:slug/heartbeats/:name/ping` — research.md S5: the throttle guard is declared FIRST
   * so the cheap, tenant-keyed rate check runs before `HeartbeatPingGuard`'s SHA-256-hash + DB
   * lookup (FR-011's "cheapest rejection checks first"). `@SkipThrottle({ default: true })`
   * (research.md S6) exempts this route from the global `default` throttler so the two are never
   * double-enforced.
   */
  @Post(':name/ping')
  @HttpCode(204)
  @SkipThrottle({ default: true })
  @UseGuards(HeartbeatPingThrottleGuard, HeartbeatPingGuard)
  async ping(@Param('name') name: string, @Req() req: HeartbeatPingRequest): Promise<void> {
    // `HeartbeatPingGuard` has already verified `req.triggerOrg` and that this heartbeat exists
    // for that tenant — `recordPing` returning `null` here would mean the heartbeat was deleted
    // in the narrow window between the guard's check and this call, an FR-010-irrelevant race
    // that resolves to a silent no-op rather than a spurious 500 (no oracle either way).
    const org = req.triggerOrg!;
    await this.heartbeats.recordPing(org.id, org.slug, name);
  }
}
