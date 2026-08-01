// billing — service entrypoint.
//
// Telemetry and the structured logger are wired here to match core-api, gateway, and
// sandbox-worker. billing was the one backend service still on Nest's default logger, so
// its container was the only one shipping unstructured, uncorrelated text to CloudWatch —
// no JSON envelope, and no traceId/spanId, which is the field feature 039's log/trace
// correlation joins on. Its log group existed and was collecting the whole time, which is
// why nothing ever looked broken.
//
// initTelemetry() must run BEFORE the Nest app is created: the OTel SDK installs its
// instrumentation by patching modules at require time, so anything imported ahead of it
// keeps the unpatched copy and never emits spans.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppModule } from './app.module';

async function bootstrap() {
  initTelemetry('billing');
  const app = await NestFactory.create(AppModule, { logger: createLogger('billing') });
  await app.listen(process.env.PORT ?? 3002);
}

void bootstrap();
