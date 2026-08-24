// worker.main.ts — 20260825-service-extraction-roadmap: the background-worker
// entrypoint (plan.md F13: an additional entrypoint of the core-api project,
// same compiled artifact, deployed as its own compose service).
//
// Owns, by role (BACKGROUND_ROLES): the diagnosis run queue (US1), the outbox
// relay tick, and the scheduled sweeps (US4). A plain HTTP listener exists
// only for /health/live + /health/ready.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Redis } from 'ioredis';
import { Emitter } from '@socket.io/redis-emitter';
import type { Namespace } from 'socket.io';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppConfigService } from '@landfall/config';
import { RealtimePublisher } from './realtime/realtime.publisher';
import { WorkerAppModule } from './worker/worker-app.module';

async function bootstrap(): Promise<void> {
  // FR-014 observability parity (analyze finding C2): the worker traces and
  // logs under its own service name, exactly as core-api's main.ts does.
  initTelemetry('background-worker');
  const app = await NestFactory.create(WorkerAppModule, {
    logger: createLogger('background-worker'),
  });

  const config = app.get(AppConfigService);

  // design-review F5: this process appends timeline events (every diagnosis
  // step) but hosts no Socket.IO server, and RealtimePublisher silently
  // no-ops unbound — bind the Redis EMITTER so worker-side appends reach the
  // war rooms live. `.of('/realtime')` is load-bearing (the namespace lesson
  // cxi-grpc-server.main.ts recorded from a real failing integration test).
  const redisClient = new Redis(config.redisUrl, { lazyConnect: true });
  await redisClient.connect();
  const emitter = new Emitter(redisClient).of('/realtime');
  app.get(RealtimePublisher).bind(emitter as unknown as Namespace);

  // Same shutdown discipline as core-api (issue #160): without this, every
  // OnModuleDestroy — the NATS drain, Prisma disconnect — is dead code on a
  // rolling deploy.
  app.enableShutdownHooks();

  // 3011: this entrypoint's own historical-default-to-be. The shared schema
  // deliberately supplies no PORT default (each entrypoint keeps its own
  // literal — see config.schema.ts's PORT comment).
  const port = config.port ?? 3011;
  await app.listen(port);
}

void bootstrap();
