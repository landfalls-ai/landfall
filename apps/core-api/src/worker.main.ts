// worker.main.ts — 20260825-service-extraction-roadmap: the background-worker
// entrypoint (plan.md F13: an additional entrypoint of the core-api project,
// same compiled artifact, deployed as its own compose service).
//
// Owns, by role (BACKGROUND_ROLES): the diagnosis run queue (US1), the outbox
// relay tick, and the scheduled sweeps (US4). A plain HTTP listener exists
// only for /health/live + /health/ready.
//
// The shared boot sequence (telemetry under its own service name, structured
// logger, the realtime EMITTER binding on the shared Redis client — design-
// review F5: this process appends timeline events but hosts no Socket.IO
// server, and RealtimePublisher silently no-ops unbound) lives in
// bootstrap/bootstrap-entrypoint.ts (pluggable-core T057).
import 'reflect-metadata';
import { bootstrapEntrypoint } from './bootstrap/bootstrap-entrypoint';
import { WorkerAppModule } from './worker/worker-app.module';

async function bootstrap(): Promise<void> {
  const { app, port } = await bootstrapEntrypoint({
    serviceName: 'background-worker',
    module: WorkerAppModule,
    // 3011: this entrypoint's own default. The shared schema deliberately
    // supplies no PORT default (each entrypoint keeps its own literal — see
    // config.schema.ts's PORT comment).
    defaultPort: 3011,
    realtime: 'publisher',
  });

  // Same shutdown discipline as core-api (issue #160): without this, every
  // OnModuleDestroy — the NATS drain, Prisma disconnect — is dead code on a
  // rolling deploy.
  app.enableShutdownHooks();

  await app.listen(port);
}

void bootstrap();
