// redis-client.provider.ts — the one ioredis client per process
// (pluggable-core T043, research.md R9: `REDIS_CLIENT`).
//
// Options are copied from the established sites (`SharedRateWindow`,
// `RedisThrottlerStorage`, `SloBurnRateCache`, `RedisReadinessCheck`):
// `lazyConnect: true` so a process that never touches Redis never opens a
// socket (and Jest never sees a handle outliving the run), and
// `maxRetriesPerRequest: 2` so a command against a dead backend fails within a
// few hundred ms instead of queueing forever. The 'error' listener is
// mandatory — without one ioredis emits an unhandled 'error' and crashes the
// process. Unlike the per-site listeners it logs ONCE per outage: with every
// site sharing this client, one blip would otherwise print N identical lines.
import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';

export const REDIS_CLIENT_OPTIONS = { lazyConnect: true, maxRetriesPerRequest: 2 } as const;

export function createRedisClient(redisUrl: string, logger: Logger = new Logger('RedisClient')): Redis {
  const client = new Redis(redisUrl, { ...REDIS_CLIENT_OPTIONS });
  let inOutage = false;
  client.on('error', (e: Error) => {
    if (inOutage) return;
    inOutage = true;
    logger.warn(`redis client error: ${e.message}`);
  });
  client.on('ready', () => {
    if (!inOutage) return;
    inOutage = false;
    logger.log('redis client reconnected');
  });
  return client;
}

/** Best-effort close, matching every existing site's `onModuleDestroy`. */
export async function closeRedisClient(client: Redis | null | undefined): Promise<void> {
  if (!client) return;
  try {
    await client.quit();
  } catch {
    /* shutting down anyway */
  }
}
