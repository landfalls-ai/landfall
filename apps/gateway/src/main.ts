// gateway — edge/BFF service entrypoint (T023).
// Path-based tenant resolution, auth verification, and rate limiting (FR-010).
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppModule } from './app.module';

async function bootstrap() {
  initTelemetry('gateway');
  const app = await NestFactory.create(AppModule, { logger: createLogger('gateway') });
  // Security headers (T094). The gateway is the public edge; keep the full
  // helmet default set here.
  app.use(helmet());
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
}

void bootstrap();
