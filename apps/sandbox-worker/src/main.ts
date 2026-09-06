// sandbox-worker service entrypoint.
//
// The isolated runtime sandbox (feature 003). Runs untrusted, agent-generated
// WASM widget modules via @landfall/dashboard-engine, reading data ONLY through
// feature-002's read-only credential proxy. In production this process runs
// inside a microVM/Kata boundary (research D2, task T026); this entrypoint is
// the service that hosts the engine.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppConfigService } from '@landfall/config';
import { AppModule } from './app.module';

async function bootstrap() {
  initTelemetry('sandbox-worker');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: createLogger('sandbox-worker') });

  // Pluggable-core (T059): `POST /sandbox/publish` carries a base64 wasm artifact
  // in its JSON body. Agent-built template modules are well under a kilobyte;
  // the cap below is headroom for a larger agent-authored module, not an
  // invitation (the engine's MAX_MEMORY_PAGES still bounds what it may declare).
  app.useBodyParser('json', { limit: '4mb' });

  // Hardening pass (issue #171): this is the service that executes untrusted,
  // agent-generated WASM widget modules — the one with the most reason to
  // send conservative response headers, and previously the one sending none.
  // Uses helmet's DEFAULT options — core-api's `contentSecurityPolicy: false`
  // / `crossOriginResourcePolicy: false` relaxations exist specifically for
  // its cross-origin SPA and Socket.IO gateway, neither of which this service
  // has.
  app.use(helmet());

  // Dispatch Nest's lifecycle shutdown events on SIGTERM/SIGINT (issue #160).
  // See the note in `apps/core-api/src/main.ts` for why this is registered
  // before `listen()` and how it coexists with telemetry's own signal handler.
  app.enableShutdownHooks();

  // Hardening pass (issue #166): read through AppConfigService so a malformed
  // PORT fails schema validation at boot instead of reaching app.listen() as
  // NaN. The literal fallback (3005) is this service's own historical
  // default, unchanged.
  const port = app.get(AppConfigService).port ?? 3005;
  await app.listen(port);
}

void bootstrap();
