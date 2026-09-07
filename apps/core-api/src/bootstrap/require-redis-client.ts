// require-redis-client.ts — the shared Redis client from a booted app, or a
// boot failure naming the selector (pluggable-core T045/T057). Its own file
// so the Socket.IO adapter and the bootstrap helper can both use it without
// importing each other.
import type { INestApplicationContext } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '@landfall/kv';

/**
 * `REDIS_CLIENT` is `null` under `KV_STORE=memory`. A caller that cannot
 * work without a real client (the realtime adapter and emitter) fails closed
 * here, naming the variable, rather than booting a process whose broadcasts
 * reach no one.
 */
export function requireRedisClient(app: INestApplicationContext, purpose: string): Redis {
  const client = app.get<Redis | null>(REDIS_CLIENT, { strict: false });
  if (!client) {
    throw new Error(
      `${purpose} needs the shared Redis client, but KV_STORE=memory provides none. ` +
        'Set KV_STORE=redis (the default) for any process that takes part in realtime fan-out.',
    );
  }
  return client;
}
