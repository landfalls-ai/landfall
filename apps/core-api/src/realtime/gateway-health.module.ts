// gateway-health.module.ts — 20260825-service-extraction-roadmap US3 (PR
// #2008 review, non-blocking): the realtime gateway's OWN readiness set,
// conforming to design-review F8 as stated — Postgres (handshake org-pin/
// membership + timeline snapshot/resync) and Redis (the adapter that IS the
// fan-out). Deliberately NOT CoreApiHealthModule: that set gates NATS too,
// and this process neither publishes nor consumes NATS — a NATS blip must
// not deprioritize new/reconnecting war-room clients on the one service
// whose whole purpose is isolation from exactly that kind of cross-dependency.
import { Module } from '@nestjs/common';
import { HealthModule, ReadinessCheck, prismaReadinessCheck } from '@landfall/observability';
import { PrismaService } from '@landfall/persistence';
import { RedisReadinessCheck } from '../health/redis-readiness';

@Module({
  imports: [
    HealthModule.forRootAsync({
      providers: [RedisReadinessCheck],
      inject: [PrismaService, RedisReadinessCheck],
      useFactory: (prisma: PrismaService, redis: RedisReadinessCheck): ReadinessCheck[] => [
        prismaReadinessCheck(prisma),
        redis,
      ],
    }),
  ],
})
export class GatewayHealthModule {}
