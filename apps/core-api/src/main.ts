// core-api service entrypoint.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { createLogger, initTelemetry } from '@landfall/observability';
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

  // Security headers (T094). core-api serves a cross-origin SPA and a
  // Socket.IO gateway, so relax the two policies that would otherwise break
  // them: the CSP (not meaningful for a pure JSON/WS API and it blocks the
  // Socket.IO client) and Cross-Origin-Resource-Policy (must stay open for
  // cross-origin XHR/WS from the SPA). CORS itself is handled by enableCors.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: false,
    }),
  );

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
