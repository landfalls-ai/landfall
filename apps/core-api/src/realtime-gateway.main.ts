// realtime-gateway.main.ts — 20260825-service-extraction-roadmap US3: the
// war-room Socket.IO namespace's own entrypoint (plan F13). Deploys
// independently of core-api so a routine API deploy stops severing every open
// war-room connection (spec SC-004).
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from '@nestjs/common';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppConfigService } from '@landfall/config';
import { GatewayAppModule } from './realtime/gateway-app.module';
import { RedisIoAdapter } from './realtime/redis-io.adapter';

async function bootstrap(): Promise<void> {
  // FR-014 observability parity (analyze C2): its own service name end to end.
  initTelemetry('realtime-gateway');
  const app = await NestFactory.create<NestExpressApplication>(GatewayAppModule, {
    logger: createLogger('realtime-gateway'),
  });

  const config = app.get(AppConfigService);
  if (config.realtimeMode !== 'remote') {
    // Not fatal — a second adapter-connected gateway replica is harmless —
    // but it means core-api is ALSO serving the namespace, which is almost
    // certainly not what the operator intended (the cutover pairs
    // REALTIME_MODE=remote with the Caddy /socket.io swap).
    new Logger('RealtimeGatewayMain').warn(
      'REALTIME_MODE is not "remote": core-api is also mounting the gateway; this process is redundant until the cutover env is set.',
    );
  }

  // The same Redis adapter as core-api's local mode — this is what makes an
  // emitter publish from ANY process (core-api, worker, trigger-ingest,
  // cxi-grpc-server) reach the rooms this process holds (FR-034/FR-008).
  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  app.enableShutdownHooks();

  // 3013: this entrypoint's own default (see config.schema.ts's PORT comment).
  const port = config.port ?? 3013;
  await app.listen(port);
}

void bootstrap();
