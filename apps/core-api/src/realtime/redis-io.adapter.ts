import { Logger, type INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { AppConfigService } from '@landfall/config';
import type { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { requireRedisClient } from '../bootstrap/require-redis-client';
import { buildAllowedOrigins, buildCorsOriginCheck } from '../cors/cors-allow-list';

/**
 * Socket.IO adapter backed by the Redis (Valkey) pub/sub adapter (US8, T076).
 *
 * The default in-memory Socket.IO adapter only knows about the sockets on its
 * own process, so `server.to(room).emit(...)` would never reach a client held
 * by another replica. Wiring `@socket.io/redis-adapter` makes every room
 * broadcast publish to a Redis channel that all replicas subscribe to, so an
 * event emitted on instance A is delivered to a subscriber on instance B
 * (FR-034, SC-012) — no authoritative state lives in the gateway process
 * (FR-039).
 *
 * Two `ioredis` connections are required: one to publish, one to subscribe (a
 * subscriber connection cannot issue normal commands). Pluggable-core T045:
 * the PUBLISH side is the process's shared `REDIS_CLIENT` (the same client
 * the throttler, the sign-in state and the emitter use — a PUBLISH is an
 * ordinary command), and the SUBSCRIBE side is a `duplicate()` of it (same
 * URL and options), opened here and closed by {@link disconnectFromRedis}.
 * The shared client itself is `KvModule`'s to close.
 *
 * Under `KV_STORE=memory` there is no client and {@link connectToRedis} fails
 * closed naming the selector: a gateway whose broadcasts stop at its own
 * process is not a gateway.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RedisIoAdapter.name);
  private subClient?: Redis;
  private adapterConstructor?: ReturnType<typeof createAdapter>;

  constructor(private readonly app: INestApplicationContext) {
    super(app);
  }

  /**
   * Resolves the shared client, opens the dedicated subscriber connection and
   * prepares the redis-adapter factory. Must be awaited before
   * {@link createIOServer} runs (i.e. before the app starts listening) so the
   * adapter is attached to the Socket.IO server.
   */
  async connectToRedis(): Promise<void> {
    const pubClient = requireRedisClient(this.app, 'the Socket.IO Redis adapter');
    this.subClient = pubClient.duplicate();
    // The duplicate has its own event emitter; without a listener ioredis
    // raises an unhandled 'error' for the subscriber socket and crashes the
    // process. The shared client's provider already carries its own.
    this.subClient.on('error', (e: Error) => this.logger.warn(`Socket.IO subscriber connection error: ${e.message}`));

    // Both clients are lazy; connect eagerly so a Redis that is down at boot
    // fails the boot rather than the first broadcast. The shared client may
    // already have been connected by an earlier consumer — `connect()` rejects
    // on an already-connecting client, so only a pristine one is connected here.
    await Promise.all([
      pubClient.status === 'wait' ? pubClient.connect() : Promise.resolve(),
      this.subClient.connect(),
    ]);

    this.adapterConstructor = createAdapter(pubClient, this.subClient);
    this.logger.log('Socket.IO Redis adapter connected');
  }

  /**
   * Hardening pass (issue #171, FR-017): applies the SAME CORS allow-list as
   * `main.ts`'s REST `enableCors` (`cors-allow-list.ts`'s `buildCorsOriginCheck`),
   * rather than the `@WebSocketGateway({ cors })` decorator's own `origin: true`
   * — the decorator's `cors` option is evaluated at class-definition time,
   * before any injector exists, so it genuinely cannot read `AppConfigService`
   * (the same constraint as the three feature-flag modules in Story 1). This
   * method already reaches `AppConfigService` via the application context,
   * and Nest merges the decorator's own options into `options` before calling
   * `createIOServer`, so overriding `cors` here wins over the decorator's wider
   * default.
   */
  override createIOServer(port: number, options?: ServerOptions): Server {
    const config = this.app.get(AppConfigService);
    const allowedOrigins = buildAllowedOrigins(config);
    // `options` is optional (Nest supplies it once the decorator's own config
    // is merged in; `path` and the rest of `ServerOptions`' required-looking
    // fields are actually filled with defaults by the underlying Socket.IO
    // `Server` constructor at runtime regardless of what's present here) — the
    // cast reflects that this is a partial override, not a from-scratch
    // options object.
    const mergedOptions = {
      ...options,
      cors: {
        origin: buildCorsOriginCheck(allowedOrigins, {
          allowLocalhostInDev: process.env.NODE_ENV !== 'production',
        }),
        credentials: true,
      },
    } as ServerOptions;
    const server = super.createIOServer(port, mergedOptions) as Server;
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  /**
   * Closes the subscriber connection this adapter opened (graceful shutdown /
   * test teardown). The publish side is the shared client, which `KvModule`
   * closes with the application.
   */
  async disconnectFromRedis(): Promise<void> {
    await Promise.allSettled([this.subClient?.quit()]);
  }
}
