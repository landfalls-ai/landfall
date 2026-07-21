// core-api service entrypoint.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createLogger, initTelemetry } from '@situ/observability';
import { AppModule } from './app.module';

async function bootstrap() {
  initTelemetry('core-api');
  const app = await NestFactory.create(AppModule, { logger: createLogger('core-api') });
  const port = process.env.PORT ?? 3001;
  await app.listen(port);
}

void bootstrap();
