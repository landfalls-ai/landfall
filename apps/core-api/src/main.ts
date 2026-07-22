// core-api service entrypoint.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createLogger, initTelemetry } from '@situ/observability';
import { AppModule } from './app.module';
import { RedisIoAdapter } from './realtime/redis-io.adapter';

async function bootstrap() {
  initTelemetry('core-api');
  // `rawBody: true` preserves the exact request bytes on `req.rawBody` so the
  // Stripe webhook route can verify signatures (US5) while other routes still
  // get parsed JSON bodies as usual.
  const app = await NestFactory.create(AppModule, {
    logger: createLogger('core-api'),
    rawBody: true,
  });

  // Allow the SPA (served cross-origin in dev) to call the API.
  app.enableCors({ origin: true, credentials: true });

  // Attach the Socket.IO Redis adapter so realtime room broadcasts fan out
  // across every replica (US8, FR-034). Must be wired before the app listens.
  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  const port = process.env.PORT ?? 3001;
  await app.listen(port);
}

void bootstrap();
