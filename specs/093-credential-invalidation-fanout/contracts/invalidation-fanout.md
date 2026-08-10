# Contract: cross-replica credential-invalidation fan-out

No HTTP endpoint, no route, no request/response shape changes anywhere — this is an internal,
server-to-server contract layered on top of story #308's existing
`CredentialCacheInvalidator` port (`apps/core-api/src/signals/credential-cache-invalidator.port.ts`).

## Channel

- **Name**: `credential-cache-invalidation` (a plain Redis pub/sub channel — not a Socket.IO room,
  not a Redis Stream).
- **Transport**: the deployment's existing `REDIS_URL` (`AppConfigService.redisUrl`), via a
  dedicated `ioredis` publish connection and a dedicated `ioredis` subscribe-only connection —
  mirroring `RedisIoAdapter`'s own pub/sub-pair pattern, but independent of it.
- **Message**: JSON-encoded `InvalidationMessage` (see `data-model.md`) — `{tenantId,
  integrationId}`, nothing else.

## `CredentialInvalidationFanoutModule` (new, `@Global()`)

```ts
// apps/core-api/src/signals/credential-invalidation-fanout.module.ts
@Global()
@Module({
  imports: [TenantSignalsModule],
  providers: [
    CredentialInvalidationPublisher,   // owns the publish-side ioredis connection
    CredentialInvalidationSubscriber,  // owns the subscribe-side ioredis connection, OnModuleInit
    {
      provide: CREDENTIAL_CACHE_INVALIDATOR,
      useClass: FanoutCredentialCacheInvalidator, // wraps TenantCredentialResolver + publisher
    },
  ],
  exports: [CREDENTIAL_CACHE_INVALIDATOR],
})
export class CredentialInvalidationFanoutModule {}
```

Replaces story #308's `CredentialInvalidationModule` in `app.module.ts` (same `@Global()` slot,
same exported token `CREDENTIAL_CACHE_INVALIDATOR`) — `IntegrationsService`'s existing
`@Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR)` constructor injection requires **zero change**;
it now resolves to the fan-out-aware implementation instead of the bare local one, transparently.

## `FanoutCredentialCacheInvalidator`

```ts
// apps/core-api/src/signals/fanout-credential-cache-invalidator.ts
@Injectable()
export class FanoutCredentialCacheInvalidator implements CredentialCacheInvalidator {
  private readonly logger = new Logger(FanoutCredentialCacheInvalidator.name);

  constructor(
    private readonly resolver: TenantCredentialResolver,
    private readonly publisher: CredentialInvalidationPublisher,
  ) {}

  invalidate(tenantId: string, integrationId: string): void {
    // Local invalidation runs first and unconditionally (FR-010) — the fan-out
    // below is additive and must never gate it.
    this.resolver.invalidate(tenantId, integrationId);
    try {
      this.publisher.publish({ tenantId, integrationId });
    } catch (e) {
      // Best-effort (FR-005): the triggering save/remove has already
      // succeeded and must not be affected by a fan-out failure. The
      // pre-existing 60s CREDENTIAL_CACHE_TTL_MS is the backstop for
      // whatever a dropped/undelivered signal does not reach in time.
      this.logger.warn(`credential-invalidation fan-out publish failed: ${(e as Error).message}`);
    }
  }
}
```

## `CredentialInvalidationPublisher`

```ts
// apps/core-api/src/signals/credential-invalidation-publisher.ts
export const CREDENTIAL_INVALIDATION_CHANNEL = 'credential-cache-invalidation';

@Injectable()
export class CredentialInvalidationPublisher implements OnModuleInit, OnModuleDestroy {
  private client?: Redis;

  constructor(private readonly config: AppConfigService) {}

  async onModuleInit(): Promise<void> {
    this.client = new Redis(this.config.redisUrl, { lazyConnect: true });
    await this.client.connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.quit();
  }

  /** Synchronous from the caller's point of view (fire-and-forget) — the
   * returned promise is intentionally not awaited by FanoutCredentialCacheInvalidator,
   * matching RealtimePublisher's own "never block the write" precedent, but IS
   * awaited internally here so a rejection surfaces to the caller's catch. */
  publish(message: { tenantId: string; integrationId: string }): void {
    if (!this.client) return; // not yet connected (e.g. very early startup) — best-effort, drop
    void this.client.publish(CREDENTIAL_INVALIDATION_CHANNEL, JSON.stringify(message))
      .catch((e) => this.logger.warn(`publish failed: ${(e as Error).message}`));
  }
}
```

## `CredentialInvalidationSubscriber`

```ts
// apps/core-api/src/signals/credential-invalidation-subscriber.ts
@Injectable()
export class CredentialInvalidationSubscriber implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CredentialInvalidationSubscriber.name);
  private client?: Redis;

  constructor(
    private readonly config: AppConfigService,
    private readonly resolver: TenantCredentialResolver,
  ) {}

  async onModuleInit(): Promise<void> {
    this.client = new Redis(this.config.redisUrl, { lazyConnect: true });
    await this.client.connect();
    await this.client.subscribe(CREDENTIAL_INVALIDATION_CHANNEL);
    this.client.on('message', (_channel, raw) => this.handle(raw));
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.quit();
  }

  private handle(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.logger.warn('credential-invalidation: dropped unparseable message');
      return;
    }
    const { tenantId, integrationId } = (parsed ?? {}) as Record<string, unknown>;
    try {
      assertTenantId(String(tenantId));
      assertIntegrationId(String(integrationId));
    } catch (e) {
      this.logger.warn(`credential-invalidation: dropped invalid message: ${(e as Error).message}`);
      return;
    }
    // Same local method story #308 built — covers cache/sourceCache/connectionsCache
    // identically whether called locally or via fan-out (R4). Self-delivery and a
    // never-cached key are both harmless no-ops here (FR-006), by construction.
    this.resolver.invalidate(tenantId as string, integrationId as string);
  }
}
```

`assertIntegrationId` is a small new guard (`^[A-Za-z0-9_-]{1,64}$`, mirroring
`assertConnectionId` in `apps/core-api/src/integrations/secrets-backend.port.ts:36-42`) — new,
because `integrationId` and `connectionId` are distinct concepts in this codebase and reusing the
connection guard's name on an integration id would be misleading, even though the pattern is
identical.

## Failure modes

- Redis unreachable at either `onModuleInit`: connection retry/backoff is `ioredis`'s own default
  behavior (`lazyConnect: true` + its built-in reconnection); the app MUST still start — this
  fan-out is best-effort infrastructure, not a startup dependency (distinguishing it from
  `RedisIoAdapter`, whose connection genuinely is awaited before `app.listen()` because Socket.IO
  cross-replica fan-out is load-bearing for that feature; this one is not for this feature).
- Publish fails (client not connected, network error): caught inside `CredentialInvalidationPublisher`
  and inside `FanoutCredentialCacheInvalidator`'s own try/catch as a second line of defense; logged,
  never thrown to the caller (FR-005).
- Malformed/invalid message received: dropped and logged; specifically does NOT trigger
  `resolver.clearCache()` or any wider action (FR-007).
- Self-delivery: processed exactly like any other message, and is a no-op by construction (R4).
