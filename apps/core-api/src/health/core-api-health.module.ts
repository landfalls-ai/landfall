import { Module } from '@nestjs/common';
import { EVENT_BUS, type EventBus } from '@landfall/events';
import { HealthModule, ReadinessCheck, prismaReadinessCheck } from '@landfall/observability';
import { PrismaService } from '@landfall/persistence';
import { RedisReadinessCheck } from './redis-readiness';

/**
 * core-api's readiness dependency set (issue #161).
 *
 * These three are the ones a request actually needs: Postgres for every read and
 * write, Redis for cross-replica realtime fan-out and session/sign-in state, NATS for
 * the domain-event backbone. A replica that cannot reach any of them can boot and
 * still fail every request, which is the state `/health/ready` previously reported as
 * `up` — the whole point of the fix.
 *
 * Deliberately NOT included: OpenFGA, object storage and every outbound integration.
 * Readiness gates whether this replica joins the load balancer, so a check here that
 * depends on a third party hands that third party the power to drain the fleet. Those
 * belong in their own surfaces, degraded per request.
 */
@Module({
  imports: [
    HealthModule.forRootAsync({
      providers: [RedisReadinessCheck],
      inject: [PrismaService, RedisReadinessCheck, EVENT_BUS],
      useFactory: (
        prisma: PrismaService,
        redis: RedisReadinessCheck,
        nats: EventBus,
      ): ReadinessCheck[] => [
        prismaReadinessCheck(prisma),
        redis,
        {
          key: 'nats',
          probe: () => nats.assertReachable(),
        },
      ],
    }),
  ],
})
export class CoreApiHealthModule {}
