// sandbox-worker service entrypoint.
//
// The isolated runtime sandbox (feature 003). Runs untrusted, agent-generated
// WASM widget modules via @landfall/dashboard-engine, reading data ONLY through
// feature-002's read-only credential proxy. In production this process runs
// inside a microVM/Kata boundary (research D2, task T026); this entrypoint is
// the service that hosts the engine.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppModule } from './app.module';

async function bootstrap() {
  initTelemetry('sandbox-worker');
  const app = await NestFactory.create(AppModule, { logger: createLogger('sandbox-worker') });
  const port = process.env.PORT ?? 3005;
  await app.listen(port);
}

void bootstrap();
