// app-throttler.guard.ts — the global rate-limit guard (T094, issue #170).
//
// PR #1963 review round 3 (blocking finding 2a): moving the global
// `ThrottlerGuard`'s storage from an in-process `Map` to shared Redis turned a
// pre-existing per-instance tracker-collision bug into a cluster-wide,
// cross-tenant one for `RealtimeGateway`'s WebSocket handlers.
//
// The base `ThrottlerGuard.getTracker(req)` (verified against the installed
// `@nestjs/throttler@6.5.0` source, `throttler.guard.js`) is `return req.ip`.
// For an HTTP request that is correct. For a `@SubscribeMessage` WS execution
// context it is not: `ThrottlerGuard.getRequestResponse` calls
// `context.switchToHttp().getRequest()`, and — verified against
// `@nestjs/core`'s `ExecutionContextHost.switchToHttp()` — that resolves to
// `args[0]`, which for a WS handler is the raw Socket.IO `Socket` client, not
// an Express `Request`. A `Socket` has no `.ip` property (the real client
// address lives at `.handshake.address` instead), so the base tracker
// resolves to `undefined` for EVERY WS caller — collapsing
// `RealtimeGateway`'s `incident.subscribe`/`unsubscribe`/`resync` handlers
// (`apps/core-api/src/realtime/realtime.gateway.ts`) onto ONE shared bucket
// key, for every client of every tenant. With the old in-process `Map` that
// collision was at least scoped to one replica's own memory; backed by shared
// Redis it is now one budget for the entire replica fleet — a brief network
// blip that makes many tenants' tabs reconnect and each fire `resync`
// (exactly the kind of event that makes someone open an incident tool) can
// exhaust the WHOLE FLEET's shared bucket, silently failing every OTHER
// tenant's realtime resubscribe for the rest of that window.
//
// Fix: a dedicated `getTracker` override that reads the identity
// `RealtimeGateway.handleConnection` already stashes on `client.data` (a
// `SocketState` with `sub`/`slug`) BEFORE any `@SubscribeMessage` handler can
// fire, keyed per-tenant like `McpThrottlerGuard`'s own `mcp:${sub}` pattern —
// not a module-options-level `getTracker` (which would be a SINGLE function
// shared by every consumer of the `@Global()` `THROTTLER_OPTIONS` value,
// including `SessionThrottlerGuard`'s own, already-correct, HTTP-specific
// tracker override, silently clobbering it). A guard-CLASS-level override, one
// per guard, is scoped correctly: each guard subclass's own `onModuleInit`
// falls back to `this.getTracker.bind(this)` independently when
// `options.getTracker` is unset, so this guard's override cannot affect
// `McpThrottlerGuard`/`SessionThrottlerGuard`, which each already define their
// own.
import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/** Shape `RealtimeGateway.handleConnection` stashes on `client.data` after a
 *  successful handshake — see `apps/core-api/src/realtime/realtime.gateway.ts`. */
interface WsSocketLike {
  id?: string;
  handshake?: unknown;
  data?: { sub?: string; slug?: string };
}

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const client = req as WsSocketLike;

    // A WS client whose handshake already verified: key on the tenant +
    // subject, exactly like `McpThrottlerGuard`'s `mcp:${sub}` bucket — every
    // tenant's traffic gets its own budget, not one shared fleet-wide bucket.
    if (client.data?.sub && client.data?.slug) {
      return `ws:${client.data.slug}:${client.data.sub}`;
    }

    // A WS client detected structurally (Socket.IO's `Socket` has `.id` and
    // `.handshake`; no Express `Request` does) that reached a guarded handler
    // before `client.data` was set — should not normally happen, since
    // `handleConnection` disconnects an unauthenticated socket before any
    // `@SubscribeMessage` can fire, but isolate per-CONNECTION rather than
    // ever falling through to a single shared bucket if it does.
    if (client.id && client.handshake) {
      return `ws:conn:${client.id}`;
    }

    // Ordinary HTTP request — unchanged from the base class's own behavior.
    return (req as { ip?: string }).ip ?? 'unknown';
  }
}
