// cors-allow-list.ts — hardening pass (issue #171). Replaces `origin: true`
// (reflect-any-origin, combined with `credentials: true`) with an explicit
// allow-list, shared by BOTH `main.ts`'s REST `enableCors` and
// `RedisIoAdapter.createIOServer`'s Socket.IO CORS — a pure function of
// already-resolved data so both consumers stay identical without either
// depending on the other (contracts/cors-allow-list.md).
export type CorsOriginCallback = (err: Error | null, allow?: boolean) => void;

export interface CorsAllowListOptions {
  /** When true, any `http://localhost:*` / `http://127.0.0.1:*` origin is
   *  additionally allowed — covers Vite's port-increment behavior in local
   *  dev (default port 5173 taken → Vite silently moves to 5174, 5175, ...).
   *  MUST be false in production; the two callers pass
   *  `process.env.NODE_ENV !== 'production'`. */
  allowLocalhostInDev: boolean;
}

const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Builds the `origin` callback both `cors` (via Nest's `enableCors`) and
 * Socket.IO's own CORS option accept.
 *
 * Behavioral contract (contracts/cors-allow-list.md):
 * 1. No `Origin` header (`origin === undefined`) — always allowed. Non-browser
 *    clients, same-origin requests, and server-to-server calls are outside the
 *    credentialed-browser threat model this allow-list exists for.
 * 2. Exact match against `allowedOrigins` — allowed.
 * 3. No match, but `allowLocalhostInDev` is true and the origin's host is
 *    `localhost`/`127.0.0.1` (any port) — allowed.
 * 4. Otherwise — declined via `callback(null, false)`, never `callback(new
 *    Error(...))`, which some CORS middleware turns into a hard error
 *    response rather than a plain "not allowed" answer.
 */
export function buildCorsOriginCheck(
  allowedOrigins: readonly string[],
  opts: CorsAllowListOptions,
): (origin: string | undefined, callback: CorsOriginCallback) => void {
  const allowSet = new Set(allowedOrigins);
  return (origin, callback) => {
    if (!origin) {
      callback(null, true);
      return;
    }
    if (allowSet.has(origin)) {
      callback(null, true);
      return;
    }
    if (opts.allowLocalhostInDev && LOCALHOST_ORIGIN.test(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  };
}

/** Normalizes a config URL string to a bare origin (scheme + host + port, no
 *  path/trailing slash) — defensive against a config value that accidentally
 *  carries a path. */
export function toOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/**
 * The single, shared list-building step both `main.ts` and `redis-io.adapter.ts`
 * call before constructing their own `buildCorsOriginCheck` — real production
 * bug, 2026-08-21: the deployed web app is served on two hosts
 * (`app.landfalls.ai` and `dev.landfalls.ai`), `WEB_BASE_URL` named one of them,
 * and a user who landed on the other was silently CORS-rejected on login, because
 * `webBaseUrl`/
 * `publicBaseUrl` alone can only ever express ONE web origin as "allowed."
 * `additionalCorsOrigins` is exactly that: more valid origins for the SAME
 * deployed app, additive to (never a replacement for) the two primaries.
 * Deduplicated so a value accidentally repeated across the three inputs
 * doesn't change behavior, just the (harmless) size of the allow-list.
 */
export function buildAllowedOrigins(config: {
  webBaseUrl: string;
  publicBaseUrl: string;
  additionalCorsOrigins: readonly string[];
}): string[] {
  return [...new Set([toOrigin(config.webBaseUrl), toOrigin(config.publicBaseUrl), ...config.additionalCorsOrigins.map(toOrigin)])];
}
