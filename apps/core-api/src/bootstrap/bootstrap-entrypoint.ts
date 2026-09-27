// bootstrap-entrypoint.ts — the shared boot sequence of every core-api
// entrypoint (pluggable-core T057, research.md R12, contracts/phase-1-ports.md
// "Entrypoint bootstrap").
//
// Five mains (`main.ts`, `worker.main.ts`, `trigger-ingest.main.ts`,
// `realtime-gateway.main.ts`, `edge/cxi-grpc-server.main.ts`) repeated the
// same steps: telemetry init under the service's own name, a structured
// logger handed to NestFactory, a Nest app over the root module, and the
// realtime wiring — either the Socket.IO Redis ADAPTER (this process hosts the
// `/realtime` namespace) or the Socket.IO Redis EMITTER bound into
// `RealtimePublisher` (this process appends timeline events but hosts no
// namespace). Four of those five opened a private ioredis client for it; now
// every one obtains the process's shared `REDIS_CLIENT` from the app
// (`KvModule`, research R9), so a process holds one Redis connection for its
// key-value, lock and emitter traffic instead of one per concern.
//
// Deliberately NOT here (review F3): `app.enableShutdownHooks()` and
// `app.listen(port)`. `apps/core-api/test/service-entrypoints.structural.spec.ts`
// reads every `apps/*/src/main.ts` and asserts those two literals appear in
// that order, so each main keeps them; this helper returns the app and the
// port and stops.
//
// KV_STORE=memory: `REDIS_CLIENT` is `null`. A realtime binding then FAILS
// CLOSED at boot naming the variable — a process that silently hosted a
// namespace no other replica can reach, or bound a publisher that reaches no
// room, would be a misconfiguration nobody notices until a war room goes
// quiet. `realtime: 'none'` (or a memory-mode deployment that wants no fan-out)
// is the explicit way to boot without Redis.
import 'reflect-metadata';
import {
  Logger,
  type INestApplication,
  type INestApplicationContext,
  type INestMicroservice,
  type NestApplicationOptions,
  type Type,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { MicroserviceOptions } from '@nestjs/microservices';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Emitter } from '@socket.io/redis-emitter';
import type { Namespace } from 'socket.io';
import { AppConfigService } from '@landfall/config';
import { createLogger, initTelemetry } from '@landfall/observability';
import { RedisIoAdapter } from '../realtime/redis-io.adapter';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { requireRedisClient } from './require-redis-client';
import { PrismaExceptionFilter } from '../common/prisma-exception.filter';

/**
 * How this process takes part in realtime fan-out:
 *  - `gateway`: hosts the Socket.IO `/realtime` namespace; attaches the Redis
 *    ADAPTER so a room broadcast on any replica reaches sockets held here.
 *  - `publisher`: hosts no namespace; binds `RealtimePublisher` to the Redis
 *    EMITTER so this process's timeline appends reach the gateways' rooms.
 *    `.of('/realtime')` is load-bearing (the namespace lesson
 *    cxi-grpc-server.main.ts recorded from a real failing integration test).
 *  - `none`: no realtime wiring at all.
 */
export type RealtimeBinding = 'gateway' | 'publisher' | 'none';

interface BaseEntrypointOptions {
  /** Telemetry service name and logger context, e.g. `'core-api'`. */
  serviceName: string;
  /** The root module (`AppModule`, `WorkerAppModule`, ...). */
  module: Type<unknown>;
  /** This entrypoint's own historical port default (the shared schema supplies none). */
  defaultPort: number;
  /**
   * The realtime binding, or a function of the validated config for a main
   * whose binding depends on it (`main.ts`: adapter under REALTIME_MODE=local,
   * emitter under `remote`). Evaluated AFTER the app exists, so it can read
   * `AppConfigService` rather than `process.env`.
   */
  realtime: RealtimeBinding | ((config: AppConfigService) => RealtimeBinding);
  /**
   * `initTelemetry(serviceName)` runs by default. The CXI gRPC server never
   * initialised telemetry before this helper existed and opts out to stay
   * byte-identical; every HTTP entrypoint leaves this on.
   */
  telemetry?: boolean;
}

export interface HttpEntrypointOptions extends BaseEntrypointOptions {
  /** Extra `NestFactory.create` options merged with the logger (e.g. `rawBody: true`). */
  nestOptions?: Omit<NestApplicationOptions, 'logger'>;
  microservice?: undefined;
}

export interface MicroserviceEntrypointOptions extends BaseEntrypointOptions {
  /** When set, `NestFactory.createMicroservice` is used instead of `create`. */
  microservice: MicroserviceOptions;
}

export type BootstrapEntrypointOptions = HttpEntrypointOptions | MicroserviceEntrypointOptions;

export interface BootedEntrypoint<TApp> {
  app: TApp;
  /** `PORT` through AppConfigService (schema-validated at boot), else `defaultPort`. */
  port: number;
  /** A Nest logger under `serviceName`, routed through the app's structured logger. */
  logger: Logger;
  config: AppConfigService;
}

export async function bootstrapEntrypoint(
  options: HttpEntrypointOptions,
): Promise<BootedEntrypoint<NestExpressApplication>>;
export async function bootstrapEntrypoint(
  options: MicroserviceEntrypointOptions,
): Promise<BootedEntrypoint<INestMicroservice>>;
export async function bootstrapEntrypoint(
  options: BootstrapEntrypointOptions,
): Promise<BootedEntrypoint<NestExpressApplication | INestMicroservice>> {
  const { serviceName, module, defaultPort } = options;

  // FR-014 observability parity: every entrypoint traces and logs under its
  // own service name. Must run before the app is created so the SDK's
  // instrumentation patches load ahead of the modules they instrument.
  if (options.telemetry !== false) initTelemetry(serviceName);
  const nestLogger = createLogger(serviceName);

  const app =
    options.microservice !== undefined
      ? await NestFactory.createMicroservice<MicroserviceOptions>(module, {
          ...options.microservice,
          logger: nestLogger,
        })
      : await NestFactory.create<NestExpressApplication>(module, {
          ...(options.nestOptions ?? {}),
          logger: nestLogger,
        });

  if (options.microservice === undefined) {
    // HTTP only: `useGlobalFilters` does not reach gateways, which is intended.
    const http = app as NestExpressApplication;
    http.useGlobalFilters(new PrismaExceptionFilter(http.getHttpAdapter()));
  }

  const logger = new Logger(serviceName);
  const config = app.get(AppConfigService);
  const binding = typeof options.realtime === 'function' ? options.realtime(config) : options.realtime;
  await bindRealtime(app, binding, serviceName);

  // Hardening pass (issue #166): read through AppConfigService (reachable
  // here, after NestFactory.create) so a malformed PORT fails schema
  // validation at boot instead of reaching app.listen() as NaN.
  const port = config.port ?? defaultPort;
  return { app, port, logger, config };
}

async function bindRealtime(app: INestApplicationContext, binding: RealtimeBinding, serviceName: string): Promise<void> {
  if (binding === 'none') return;

  if (binding === 'gateway') {
    // The adapter fans room broadcasts out across every replica holding the
    // namespace (US8, FR-034). Wired before listen so no socket connects to a
    // server whose broadcasts stop at this process.
    const adapter = new RedisIoAdapter(app);
    await adapter.connectToRedis();
    (app as INestApplication).useWebSocketAdapter(adapter);
    return;
  }

  // design-review F5 (service extraction): this process appends timeline
  // events but hosts no Socket.IO server, and RealtimePublisher silently no-ops
  // unbound. Connect eagerly (the shared client is lazy) so a Redis that is
  // down at boot fails the boot, exactly as the private `connect()` did.
  const client = requireRedisClient(app, `${serviceName}: the realtime publisher binding`);
  if (client.status === 'wait') await client.connect();
  const emitter = new Emitter(client).of('/realtime');
  app.get(RealtimePublisher).bind(emitter as unknown as Namespace);
}
