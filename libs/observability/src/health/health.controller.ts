import { Controller, Get, Injectable } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorResult,
  HealthIndicatorService,
} from '@nestjs/terminus';

/**
 * Trivial readiness indicator.
 *
 * TODO: Wire real dependency readiness indicators here as they land in their
 * respective foundational tasks (Postgres/DB readiness, Redis readiness, and
 * NATS readiness). Each dependency should contribute its own
 * {@link HealthIndicatorResult} so `/health/ready` only reports `up` once every
 * critical downstream is reachable.
 */
@Injectable()
export class ReadinessIndicator {
  constructor(private readonly healthIndicatorService: HealthIndicatorService) {}

  isReady(key = 'app'): HealthIndicatorResult {
    const indicator = this.healthIndicatorService.check(key);
    // For now the service is always considered ready once it has booted.
    return indicator.up();
  }
}

/**
 * Exposes distinct liveness and readiness probes (FR-004).
 *
 * - `GET /health/live` — process is up and able to serve (liveness).
 * - `GET /health/ready` — process AND its critical dependencies are ready
 *   to accept traffic (readiness).
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly readiness: ReadinessIndicator,
  ) {}

  /**
   * Liveness probe. Returns healthy as long as the event loop can respond.
   */
  @Get('live')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  /**
   * Readiness probe. Aggregates dependency readiness indicators.
   */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([() => this.readiness.isReady('app')]);
  }
}
