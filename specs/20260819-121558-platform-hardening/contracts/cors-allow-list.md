# Contract: CORS allow-list function

**File**: `apps/core-api/src/cors/cors-allow-list.ts`
**Consumers**: `apps/core-api/src/main.ts` (`app.enableCors({ origin })`), `apps/core-api/src/realtime/redis-io.adapter.ts` (`RedisIoAdapter.createIOServer`'s `options.cors.origin`)

## Why one shared function

Both consumers need the identical origin-check logic (FR-017: "not a separately-maintained or
wider policy"), but neither can be the other's source of truth mechanically:

- `main.ts`'s `enableCors` call happens after `NestFactory.create`, so `AppConfigService` **is**
  reachable there via `app.get(AppConfigService)`.
- The `@WebSocketGateway({ cors })` decorator's `cors` option is evaluated at class-definition
  time — before any injector exists — so it **cannot** read config at all (same constraint as the
  three feature-flag modules in Story 1; see research.md R18). `RedisIoAdapter.createIOServer`,
  which already resolves `AppConfigService` from the application context inside `connectToRedis()`,
  is the actual reachable seam for the WebSocket side.

A single pure function, constructed once from resolved config at each of those two reachable
points, is what keeps the two policies from drifting apart without requiring either site to depend
on the other.

## Signature

```ts
type CorsOriginCallback = (err: Error | null, allow?: boolean) => void;

function buildCorsOriginCheck(
  allowedOrigins: readonly string[],
  opts: { allowLocalhostInDev: boolean },
): (origin: string | undefined, callback: CorsOriginCallback) => void;
```

`allowedOrigins` is built by each call site via the shared `buildAllowedOrigins` helper
(`cors-allow-list.ts`), from `AppConfigService.webBaseUrl` (primary — the SPA's own origin),
`AppConfigService.publicBaseUrl` (included because it covers the API's own OpenAPI UI, not because
it is a second front-end origin — see spec.md Story 4's correction and research.md R17), and
`AppConfigService.additionalCorsOrigins` (added 2026-08-21, a real production bug: a second
CloudFront alias for the same deployed SPA — `app.landfalls.ai` alongside the primary
`dev.landfalls.ai` — was silently CORS-rejected on login, because `webBaseUrl`/`publicBaseUrl`
alone can only ever express one web origin as "allowed"). Every entry is normalized to a bare
origin (scheme + host + port, no path) and deduplicated. `opts.allowLocalhostInDev` is
`process.env.NODE_ENV !== 'production'`.

## Behavioral contract

1. **No `Origin` header** (`origin === undefined`): always call `callback(null, true)`. Non-browser
   clients, same-origin requests, and server-to-server calls are never subject to this allow-list
   (spec.md Edge Cases) — the allow-list exists for the credentialed-browser threat model
   specifically.
2. **Origin exactly matches an entry in `allowedOrigins`**: `callback(null, true)`.
3. **Origin does not match, and `opts.allowLocalhostInDev` is true, and the origin's host is
   `localhost` or `127.0.0.1`** (any port): `callback(null, true)` — covers Vite's port-increment
   behavior in local dev (spec.md Edge Cases, research.md R17). This branch MUST be unreachable
   when `opts.allowLocalhostInDev` is false, i.e. production never gets a localhost carve-out.
4. **Origin does not match, and neither of the above applies**: `callback(null, false)` — the
   response does not grant that origin cross-origin access. This MUST NOT be implemented as
   `callback(new Error(...))`, which some CORS middleware turns into a hard error response;
   returning `allow: false` is the correct "politely decline" shape.

## Consumer wiring

- `main.ts`: `app.enableCors({ origin: buildCorsOriginCheck(origins, opts), credentials: true })`
  — `credentials: true` is unchanged from today; only `origin: true` is replaced.
- `RedisIoAdapter.createIOServer`: merge `{ cors: { origin: buildCorsOriginCheck(origins, opts) } }`
  into the `options` object before calling `super.createIOServer(port, mergedOptions)`.

## Testability

Because `buildCorsOriginCheck` takes plain data (`allowedOrigins`, `opts`) and returns a plain
function with no Nest or network dependency, it is directly unit-testable without booting either
`main.ts` (which the existing integration bootstrap never runs — research.md R18) or a WebSocket
server. Unit tests MUST cover all four branches above, including the production-vs-dev localhost
branch, since that is the one behavior this feature could otherwise regress silently between
environments.

## MCP OAuth surface carve-out (added after the senior design review)

`buildCorsOriginCheck` itself does **not** need to know about this — it is applied as a narrower,
separate exemption, not folded into the general allow-list's logic.

**Why this exists**: `McpGatewayController` exposes a public OAuth surface for arbitrary
third-party MCP client software — `.well-known/oauth-authorization-server`,
`.well-known/oauth-protected-resource/*`, `mcp/register`, `mcp/token`, `mcp/revoke`
(`apps/core-api/src/mcp-gateway/mcp-gateway.controller.ts:129, :149-161, :180, :190, :195`). There
is no CORS handling anywhere else in the codebase for these routes (grep for `Access-Control-`
returns nothing), so today they are reachable cross-origin from arbitrary MCP client code only
because of the app-wide `origin: true`. This traffic does not use cookies — MCP clients authenticate
with bearer tokens obtained *through* this very flow — so it needs "any origin" but explicitly
**not** "any origin with credentials".

**Implementation**: mount a small, explicitly-scoped CORS handler ahead of the general
`app.enableCors(...)` call, matching only these five route paths, with `origin: true, credentials:
false`. In Express (the platform `core-api` runs on), this is legitimately expressible as
`app.use('/.well-known', cors({ origin: true, credentials: false }))` plus the same for the three
`mcp/...` paths, or as a single path-matching middleware mounted before the general CORS handler —
either shape is acceptable as long as: (a) it precedes the general `enableCors` call so it isn't
shadowed by the narrower allow-list, and (b) `credentials` stays `false` on this specific exemption
even though the general policy sets `credentials: true`, since the general policy's credentialed
promise must not extend to a wildcard-origin surface.

**Non-goal**: this is not a general "some routes are exempt from CORS" mechanism — it is scoped
narrowly to these five named, already-public, already-uncredentialed routes. A future route needing
similar treatment is a new, deliberate decision, not an extension of this carve-out's pattern by
default.
