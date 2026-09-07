// throttler-options.ts — the ONE @nestjs/throttler registration every root
// module shares (pluggable-core T046, research.md R9/R12).
//
// Before this file the four root modules (`app.module.ts`,
// `ingest/ingest-app.module.ts`, `realtime/gateway-app.module.ts`,
// `worker/worker-app.module.ts`) each pasted the same `ThrottlerModule.
// forRootAsync({...})` block and each `new`'d its own `RedisThrottlerStorage`,
// which in turn opened its own ioredis socket. Now the storage is built on the
// process's shared `REDIS_CLIENT` (KvModule), and the block lives here once.
//
// KV_STORE=memory: `REDIS_CLIENT` is `null`, and the options carry NO
// `storage`, so `@nestjs/throttler`'s own default in-process
// `ThrottlerStorageService` applies (its `ThrottlerStorageProvider` factory
// falls back to it whenever `options.storage` is absent). That is the only
// mode in which a per-process Map is acceptable: there is no second replica
// to share a budget with when the whole KV layer is in-memory.
import type { DynamicModule, ExecutionContext } from '@nestjs/common';
import { ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { AppConfigService } from '@landfall/config';
import { REDIS_CLIENT } from '@landfall/kv';
import { RedisThrottlerStorage } from './redis-throttler-storage';

/**
 * `skipIf` exempts the health-liveness/readiness probes (FR-015a) so a load
 * balancer or kubelet source address never shares its budget with real
 * traffic. Guards non-HTTP execution contexts explicitly — the same global
 * `APP_GUARD` also reaches `RealtimeGateway`'s WebSocket `@SubscribeMessage`
 * handlers, which have no HTTP request/path to match against.
 */
export function skipHealthProbes(context: ExecutionContext): boolean {
  if (context.getType() !== 'http') return false;
  const req = context.switchToHttp().getRequest();
  return req?.path === '/health/live' || req?.path === '/health/ready';
}

/**
 * Global rate limiter (T094). Generous ceiling (300 req / 60s per client) so
 * it protects against abuse without tripping the integration suite.
 *
 * Hardening pass (issue #170): backed by the shared, Redis-based storage
 * (`RedisThrottlerStorage`) instead of the default in-process `Map`, so the
 * budget is consistent across replicas and survives a deploy. Fail-open on a
 * Redis error lives inside the storage itself (FR-013), so both the global
 * guard and `McpThrottlerGuard`/`SessionThrottlerGuard` inherit it.
 *
 * PR #1963 review round 3 (blocking finding 2b): this `throttlers` array
 * deliberately holds ONLY `default`. `ThrottlerModule` is `@Global()`, so there
 * is exactly ONE `THROTTLER_OPTIONS` value application-wide and `@SkipThrottle`
 * is keyed PER THROTTLER NAME; registering an `mcp` throttler here made the
 * global guard enforce it alongside `McpThrottlerGuard`'s own. The MCP-specific
 * enforcement lives entirely in that guard's self-contained options, reusing
 * this SAME storage instance (injected as `ThrottlerStorage`) for the counting.
 */
export function throttlerOptions(client: Redis | null, config: AppConfigService): ThrottlerModuleOptions {
  return {
    throttlers: [{ name: 'default', ttl: 60000, limit: 300 }],
    ...(client ? { storage: new RedisThrottlerStorage(client, config) } : {}),
    skipIf: skipHealthProbes,
  };
}

/**
 * The registration itself. A function rather than a shared constant so each
 * root module gets its own `DynamicModule` object (Nest keys module identity
 * on the object), exactly as if the block were still inlined.
 *
 * `inject: [REDIS_CLIENT, ...]` resolves through the @Global `KvModule`, so
 * every root module that registers this MUST also import `KvModule`.
 */
export function sharedThrottlerModule(): DynamicModule {
  return ThrottlerModule.forRootAsync({
    inject: [REDIS_CLIENT, AppConfigService],
    useFactory: throttlerOptions,
  });
}
