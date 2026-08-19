import { Logger, type INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { AppConfigService } from '@landfall/config';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { buildCorsOriginCheck, toOrigin } from '../cors/cors-allow-list';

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
 * Two dedicated `ioredis` connections are required: one to publish, one to
 * subscribe (a subscriber connection cannot issue normal commands). Both are
 * built from {@link AppConfigService.redisUrl} and connected via
 * {@link connectToRedis} before the WS server is created.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RedisIoAdapter.name);
  private pubClient?: Redis;
  private subClient?: Redis;
  private adapterConstructor?: ReturnType<typeof createAdapter>;

  constructor(private readonly app: INestApplicationContext) {
    super(app);
  }

  /**
   * Opens the pub/sub Redis connections and prepares the redis-adapter factory.
   * Must be awaited before {@link createIOServer} runs (i.e. before the app
   * starts listening) so the adapter is attached to the Socket.IO server.
   */
  async connectToRedis(): Promise<void> {
    const config = this.app.get(AppConfigService);
    const url = config.redisUrl;

    this.pubClient = new Redis(url, { lazyConnect: true });
    this.subClient = this.pubClient.duplicate();

    await Promise.all([this.pubClient.connect(), this.subClient.connect()]);

    this.adapterConstructor = createAdapter(this.pubClient, this.subClient);
    this.logger.log('Socket.IO Redis adapter connected');
  }

  /**
   * Hardening pass (issue #171, FR-017): applies the SAME CORS allow-list as
   * `main.ts`'s REST `enableCors` (`cors-allow-list.ts`'s `buildCorsOriginCheck`),
   * rather than the `@WebSocketGateway({ cors })` decorator's own `origin: true`
   * — the decorator's `cors` option is evaluated at class-definition time,
   * before any injector exists, so it genuinely cannot read `AppConfigService`
   * (the same constraint as the three feature-flag modules in Story 1). This
   * method already reaches `AppConfigService` via the application context
   * (see `connectToRedis` above), and Nest merges the decorator's own options
   * into `options` before calling `createIOServer`, so overriding `cors` here
   * wins over the decorator's wider default.
   */
  override createIOServer(port: number, options?: ServerOptions): Server {
    const config = this.app.get(AppConfigService);
    const allowedOrigins = [toOrigin(config.webBaseUrl), toOrigin(config.publicBaseUrl)];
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

  /** Closes both Redis connections (called on graceful shutdown / test teardown). */
  async disconnectFromRedis(): Promise<void> {
    await Promise.allSettled([
      this.pubClient?.quit(),
      this.subClient?.quit(),
    ]);
  }
}
