# Tasks: Re-validate provider URLs at the moment of the outbound request

**Status: IMPLEMENTED** (2026-09-11), in the same PR as siblings #332/#334/#335. Regenerated
after review findings M3-M8/S2/S3/S9 corrected the scope from the original 4-plugin,
Datadog-custom-`HttpLibrary`-class draft to the actually-shipped design below.

**Input**: `specs/107-url-read-time-revalidation/{spec.md,plan.md,research.md,data-model.md,contracts/}`

## Phase 1 — `guardedFetch`: the read-time counterpart to `checkUrlFields`

- [X] T001 `libs/net-policy/src/guarded-fetch.ts`: `guardedFetch(options): typeof fetch` — a
  real `fetch`-shaped function backed by `safeFetch`, GET/POST only (every plugin it guards
  only ever issues one of the two), returns a genuine `Response` (`.ok`/`.status`/`.json()`/
  `.text()`/`.headers.get()` all work unmodified for existing plugin call sites). A refusal
  THROWS (matches `fetch`'s own network-failure semantics), never a fabricated error `Response`.
  Tests: `libs/net-policy/test/guarded-fetch.spec.ts` (real GET/POST, non-2xx passthrough,
  refused-method, forbidden-destination throw, per-call `maxBytes` override) — 7 tests.

## Phase 2 — Per-source wiring (`apps/core-api/src/signals/tenant-credential-resolver.ts`)

- [X] T002 **(M6 fix — audited allow-list, not the plan's original 4)** `deps(source)`
  (parametrized by source — was `deps()`) builds `guardedFetchFor(source)`:
  `GUARDED_FETCH_SOURCES = {datadog, loki, prometheus, grafana, coralogix, sentry, remote}` (7).
  `github` and `mcp-server` are DELIBERATELY excluded (see their own entries below).
- [X] T003 **(E1 dependency)** `LAX_ADDRESS_SOURCES = {loki, prometheus, grafana, remote}` get
  `addressPolicy: 'allow-private'` at READ time, matching #332's write-time tier exactly — every
  other guarded source keeps `'public-only'`.
- [X] T004 **(M5 fix — generous, telemetry-shaped overrides)** `TELEMETRY_READ_MAX_BYTES = 8 MiB`,
  `TELEMETRY_READ_TIMEOUT_MS = 30_000` for every guarded source — NOT `@landfall/net-policy`'s
  `DEFAULTS`/`SIZE_CAPS` (64-256 KiB / 5s, sized for OIDC discovery/JWKS documents), which would
  silently truncate/time out a real Loki/Prometheus range query, Datadog `listLogs`, or
  Coralogix `dataprime/query` response. Matches remote-source's own pre-existing, already-judged-
  adequate `REMOTE_SOURCE_MAX_RESPONSE_BYTES`/`REMOTE_SOURCE_TIMEOUT_MS`.
- [X] T005 Composes `devExemptAddressPolicy`/`devExemptHostnamePolicy` when
  `nodeEnv !== 'production'` — the identical dev/CI loopback carve-out #332's `checkUrlFields`
  applies, so a local Testcontainers/LocalStack telemetry stub keeps working.

## Phase 3 — Per-plugin fixes (M3, M6-M8)

- [X] T006 **(M3 fix)** `datadog.plugin.ts`: `DatadogPluginConfig.fetchImpl?: typeof fetch`;
  `client.createConfiguration({ fetch, httpConfig: { compress: false }, ... })` — `compress:
  false` is REQUIRED because the SDK's isomorphic-fetch defaults to
  `Accept-Encoding: gzip,deflate` and `guardedFetch` does zero content-decoding; without it every
  guarded Datadog response arrives as gzip bytes decoded as UTF-8 and fails to parse.
- [X] T007 **(M8 fix)** `datadog/factory.ts`: `create()`/`buildFrom` now thread `deps` (was
  `_deps`, discarded) — the plan's claimed threading location
  (`tenant-credential-resolver.ts`, "alongside apiBase/apiKey/appKey") no longer existed; the
  Datadog client construction moved to `factory.ts` during the pluggable-core refactor.
- [X] T008 **(M7 fix, SECURITY-CRITICAL per the review — highest-risk finding in this story)**
  `remote/factory.ts`'s `buildFrom` now forwards `deps.fetchImpl` into the `RemotePluginConfig`
  it builds — it previously dropped it on the floor entirely (R7's "remote-source needs no
  change" claim was true only for the health-check probe path; the actual READ path fell back to
  raw, unguarded `globalThis.fetch` against an admin-supplied, marketplace-installed `baseUrl`).
  The `grpc` transport is explicitly scoped OUT in the factory's own header comment (no fetch
  call anywhere; needs a different mechanism, tracked as a follow-up).
- [X] T009 **(M4 fix — MCP-server excluded, guarded differently)** `mcp/factory.ts`'s
  `buildFrom` calls `resolveAndValidate` ONCE against the stored `url` BEFORE constructing
  `McpSourcePlugin`'s transport — never receives `deps.fetchImpl` (would break
  `StreamableHTTPClientTransport`'s SSE responses and `DELETE` session teardown if buffered).
  Closes the configure-to-read DNS-rebinding window without touching every `tools/call`.
- [X] T010 **(M6 fix)** `github` explicitly excluded from `GUARDED_FETCH_SOURCES` — dials a
  hardcoded, already-trusted host (`api.github.com`); guarding it buys zero SSRF protection
  while inheriting every byte/timeout constraint.

**Tests**: `libs/signals/test/mcp-source-plugin.spec.ts` (new forbidden-address case + existing
cases updated for the one-time check), `apps/core-api/src/signals/{grafana,loki,prometheus,
sentry}-source.spec.ts` + `tenant-isolation.spec.ts` (converted from stubbed-`globalThis.fetch`
fixtures to real local `node:http` servers — the guard makes real socket connections and cannot
be intercepted by a global stub), full `libs/signals` (314 tests) and `apps/core-api` (2285
tests) suites green.

## Not done / explicitly scoped out (recorded, not silently dropped)

- gRPC transport guarding for remote-source (M7) — different mechanism needed, no fetch call to guard.
- S2's `ctx.allowInsecureUrls` — not introduced; the dev/CI carve-out lives in `FactoryDeps` instead.
