import { DynamicModule, Module, ModuleMetadata, Provider } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController, ReadinessIndicator } from './health.controller';
import {
  DEFAULT_READINESS_TIMEOUT_MS,
  READINESS_CHECKS,
  READINESS_TIMEOUT_MS,
  ReadinessCheck,
} from './readiness';

/** Options for declaring the dependency set whose reachability gates `/health/ready`. */
export interface HealthModuleAsyncOptions {
  /** Modules exporting the providers `inject` names. Global modules need not be listed. */
  imports?: ModuleMetadata['imports'];
  /** Providers to instantiate inside this module — e.g. a check that owns its own client. */
  providers?: Provider[];
  /** Tokens passed to `useFactory`, in order. */
  inject?: any[];
  /** Builds the dependency set for this service. */
  useFactory: (...args: any[]) => ReadinessCheck[] | Promise<ReadinessCheck[]>;
  /** Per-check deadline in ms. Defaults to {@link DEFAULT_READINESS_TIMEOUT_MS}. */
  timeoutMs?: number;
}

/**
 * Health module exposing liveness (`/health/live`) and readiness
 * (`/health/ready`) probes via `@nestjs/terminus`.
 *
 * Import it bare for a service with no external dependencies (`sandbox-worker`):
 * `/health/ready` then reports process readiness only, which is all such a service
 * can honestly claim. Use {@link HealthModule.forRootAsync} to declare dependencies
 * that must be reachable before this replica should receive traffic (issue #161).
 */
@Module({
  imports: [TerminusModule],
  controllers: [HealthController],
  providers: [ReadinessIndicator],
})
export class HealthModule {
  /**
   * Declares this service's readiness dependencies.
   *
   * A factory rather than a fixed list because the checks need live handles
   * (`PrismaService`, the NATS bus, a Redis client) that only the owning application
   * can resolve — and because `@landfall/observability` must not take a dependency on
   * `ioredis` or `nats` just to describe them.
   */
  static forRootAsync(options: HealthModuleAsyncOptions): DynamicModule {
    return {
      module: HealthModule,
      imports: [TerminusModule, ...(options.imports ?? [])],
      controllers: [HealthController],
      providers: [
        ...(options.providers ?? []),
        {
          provide: READINESS_CHECKS,
          useFactory: options.useFactory,
          inject: options.inject ?? [],
        },
        {
          provide: READINESS_TIMEOUT_MS,
          useValue: options.timeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS,
        },
        ReadinessIndicator,
      ],
    };
  }
}
