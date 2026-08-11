import { Controller, Get, Inject, Injectable, Optional } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorFunction,
  HealthIndicatorResult,
  HealthIndicatorService,
} from '@nestjs/terminus';
import {
  DEFAULT_READINESS_TIMEOUT_MS,
  READINESS_CHECKS,
  READINESS_TIMEOUT_MS,
  ReadinessCheck,
  runReadinessCheck,
} from './readiness';

/**
 * Readiness for this replica: the process is up AND every dependency the service
 * declared is reachable right now (issue #161).
 *
 * The declared set is injected, not hardcoded — see `readiness.ts` for why. A
 * service that declares nothing (today's `sandbox-worker`) gets exactly the previous
 * behaviour: `app` reports `up` once booted, and nothing else is asserted.
 */
@Injectable()
export class ReadinessIndicator {
  private readonly checks: ReadinessCheck[];
  private readonly timeoutMs: number;

  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    @Optional() @Inject(READINESS_CHECKS) checks?: ReadinessCheck[],
    @Optional() @Inject(READINESS_TIMEOUT_MS) timeoutMs?: number,
  ) {
    this.checks = checks ?? [];
    this.timeoutMs = timeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;
  }

  /**
   * Process-level readiness — the service has booted and its event loop can answer.
   *
   * Deliberately asserts nothing about dependencies; those are separate indicators so
   * the probe body names which one is down rather than collapsing every cause into a
   * single failed `app` key.
   */
  isReady(key = 'app'): HealthIndicatorResult {
    return this.healthIndicatorService.check(key).up();
  }

  /**
   * One indicator per declared dependency, each bounded by the configured deadline.
   *
   * A failure is reported as `down` carrying the reason — never rethrown. Terminus
   * aggregates a `down` into a 503, which is the signal the orchestrator acts on; an
   * escaping exception would instead surface as a 500 with no per-dependency detail,
   * losing exactly the diagnosis this endpoint exists to provide.
   */
  dependencyIndicators(): HealthIndicatorFunction[] {
    return this.checks.map((check) => async (): Promise<HealthIndicatorResult> => {
      const indicator = this.healthIndicatorService.check(check.key);
      try {
        await runReadinessCheck(check, this.timeoutMs);
        return indicator.up();
      } catch (e) {
        return indicator.down({
          message: e instanceof Error ? e.message : String(e),
          timeoutMs: this.timeoutMs,
        });
      }
    });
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
   *
   * Stays trivial ON PURPOSE (issue #161): liveness failure means "restart this
   * container". A dependency outage must never be answered by a restart loop across
   * every replica — that is what readiness is for.
   */
  @Get('live')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  /**
   * Readiness probe. Aggregates the process signal with every declared dependency.
   */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.readiness.isReady('app'),
      ...this.readiness.dependencyIndicators(),
    ]);
  }
}
