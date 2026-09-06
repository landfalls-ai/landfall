// realtime-gateway.main.ts — 20260825-service-extraction-roadmap US3: the
// war-room Socket.IO namespace's own entrypoint (plan F13). Deploys
// independently of core-api so a routine API deploy stops severing every open
// war-room connection (spec SC-004).
//
// The shared boot sequence (telemetry, logger, the Socket.IO Redis ADAPTER on
// the shared Redis client — what makes an emitter publish from ANY process
// reach the rooms this process holds, FR-034/FR-008) lives in
// bootstrap/bootstrap-entrypoint.ts (pluggable-core T057).
import 'reflect-metadata';
import { bootstrapEntrypoint } from './bootstrap/bootstrap-entrypoint';
import { GatewayAppModule } from './realtime/gateway-app.module';

async function bootstrap(): Promise<void> {
  const { app, port, config, logger } = await bootstrapEntrypoint({
    serviceName: 'realtime-gateway',
    module: GatewayAppModule,
    // 3013: this entrypoint's own default (see config.schema.ts's PORT comment).
    defaultPort: 3013,
    realtime: 'gateway',
  });

  if (config.realtimeMode !== 'remote') {
    // Not fatal — a second adapter-connected gateway replica is harmless —
    // but it means core-api is ALSO serving the namespace, which is almost
    // certainly not what the operator intended (the cutover pairs
    // REALTIME_MODE=remote with the Caddy /socket.io swap).
    logger.warn(
      'REALTIME_MODE is not "remote": core-api is also mounting the gateway; this process is redundant until the cutover env is set.',
    );
  }

  app.enableShutdownHooks();

  await app.listen(port);
}

void bootstrap();
