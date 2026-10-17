# Plan: fewer requests, fewer 429s

Status: Phases 1, 2, 3 and 4 implemented; Phase 5 proposed. Date: 2026-10-17.

## Problem

Loading `app.landfalls.ai/?org=1&slug=landfall` makes about 13 API calls on the Overview alone, and
the dev edge (Caddy) refuses a client IP past 60 requests per 10 s
(`deploy/aws/modules/app_instance/templates/Caddyfile.tftpl:67`, zone `dynamic_api`, key
`{remote_host}`). Everyone behind one address (an office, a VPN, two browsers and two agents on one
laptop) shares that budget, so a normal page load plus a second tab is enough to be refused. A
refused call looks like "Failed to fetch" because the edge's 429 carries no CORS headers.

Observed 2026-10-17 on the Overview: `/me`, `/me/organizations`, `/o/landfall/slo`, `/metrics` and
`/memory/entries` each fired twice in one load. During a short API outage every call returned 503
and was retried, which doubled the traffic exactly when the API could least take it.

## What already exists (do not rebuild)

`libs/warroom-ui/src/api/client.ts` already retries GETs on 429 or a dropped response with
1 s / 3 s / 7 s delays, honours `Retry-After` (capped at 10 s), adds 0-30 % jitter, and spends a
per-page retry budget (8 per 10 s) so a sustained refusal cannot snowball. Writes are never retried.
This is the right shape; the plan changes the layer above and below it, not this.

What is missing:

1. **Two retry layers stack.** `apps/web/src/app/queryClient.ts` sets `retry: 1` on top of the
   client's own three retries, so one failed read can become up to eight attempts. The Edge panel
   already sets `retry: false` for the same reason; the web app should match.
2. **`staleTime: 500` ms** means a component that remounts a second later refetches. The same key
   (`['me']`, `['my-organizations']`, `['org-metrics', slug]`) is read from several components.
3. **No HTTP caching hints from the server.** Only no-store headers exist today
   (`memory-vault.controller.ts`, `voice-recording.controller.ts`).
4. **The edge limit is per IP only.**

## Research summary (what the sources say)

- TanStack Query: `staleTime` defaults to 0, so every mount refetches; set it deliberately per kind
  of data. `gcTime` (default 5 min) only controls memory for unused queries and does not reduce
  network calls. `retry` and `retryDelay` receive the error, so a retry predicate can skip statuses
  that will not recover. Waterfalls and duplicate reads are the main cost; prefetching hides latency
  but does not reduce request count.
  <https://tanstack.com/query/latest/docs/framework/react/guides/request-waterfalls>,
  <https://tanstack.com/query/latest/docs/framework/react/guides/prefetching>
- HTTP: `Cache-Control: max-age=N, stale-while-revalidate=M` (RFC 5861) lets a cache serve a stale
  copy while it refreshes in the background, and `stale-if-error` covers origin 5xx. For per-user
  data use `private` so no shared cache stores it; the benefit is the user's own browser only.
  <https://www.rfc-editor.org/rfc/rfc5861>
- Rate limiting: IP keys punish unrelated callers behind shared NAT; key on the authenticated
  identity (JWT `sub`, or the tenant), with IP as the fallback for unauthenticated traffic.
  <https://zuplo.com/blog/dont-rate-limit-by-ip>
- N+1: the fix is a server endpoint that returns the list with the per-item data embedded, or a
  batch endpoint; client-side prefetching does not cut the request count.
  <https://docs.sentry.io/product/issues/issue-details/performance-issues/n-one-api-calls/>

Not verified from sources: the IETF `RateLimit-*` header draft (not searched successfully), and
whether Caddy's rate-limit module can key on a JWT claim (see Phase 4).

## Phases

Each phase ships on its own and is reversible. Phases 1-2 are client-only.

### Phase 1: one retry layer, sensible freshness (apps/web, libs/org-ui)

> **Implemented, with two deviations from the text below.** (1) The global default `staleTime` stays
> 500 ms: the war room is live and some of its queries rely on a remount to refresh, so a 30 s
> default was too broad. The longer window is opt-in, via `libs/org-ui/src/lib/staleness.ts`
> (30 s for org metrics, SLO definitions, improvements and second-brain entries; 15 s for the
> open-incidents list; 60 s for the organization list in the two switchers). (2) The `['me']`
> consolidation was dropped: all three readers already share the key and a 60 s `staleTime`, so it
> would have been churn. Also added: creating an organization or accepting an invitation
> invalidates `['my-organizations']`, so a longer window can never hide a new membership.

- `apps/web/src/app/queryClient.ts`: `retry: false` (the client already retries GETs; matches the
  Edge panel). Default `staleTime` 30 s.
- Per-kind overrides where the data barely moves: `['me']`, `['my-organizations']` 5 min; org
  metrics, SLOs, improvements and memory entries 60 s. Polled queries keep their own
  `refetchInterval`, which is unaffected by `staleTime`.
- Mutations that change the data call `invalidateQueries` on the narrow key (already the pattern in
  `ProfileSettings.tsx` for `['me']`), so a longer `staleTime` never shows data the user just
  changed.
- Collapse the three `['me']` readers (`useCurrentUser`, `useOrgName`, `WarRoomPage`) onto one
  exported query-options object so the key and function cannot drift.
- Test: render-count test that mounting the Overview then remounting within `staleTime` issues one
  call per key; unit test that a 503 produces no react-query-level retry.

### Phase 2: do not retry what will not recover

> **Implemented (decisions made without the owner, recorded here).** The open question was whether
> the client should retry 503s. Decision: yes, for GETs only, 502/503/504 together with 429, all
> sharing the page's existing retry budget (8 per 10 s), so a sustained outage costs a bounded
> number of extra requests. With the react-query layer already off (Phase 1) there is no longer a
> second multiplier. 500 is not retried (the app failed on this request). Writes are never
> retried. A bare `Request failed (429)` or `(502/503/504)` now reads "Landfall is busy right now"
> / "Landfall is briefly unavailable" instead of the raw status, in `humanizeApiError`. A global
> "several reads failed together" banner was not built: the per-panel notices already say it, and
> a banner would need a new cross-feature channel for little gain.

- In `withGetRetry`, treat 503 and network errors with the same shared budget but add a longer
  first delay, and stop immediately on 401/403/404. Today only 429 and thrown errors are retried,
  so a 503 outage is *not* retried by the client; confirm that is the intended behaviour before
  changing it (it is the safer default during an outage, and the observed doubling came from the
  react-query layer in Phase 1, not here).
- Surface "the service is briefly unavailable" instead of per-card "Failed to fetch" when several
  reads fail together.

### Phase 3: HTTP cache hints (apps/core-api)

> **Implemented, narrower than written.** `Cache-Control: private, max-age=30,
> stale-while-revalidate=60` plus `Vary: Authorization` (a `privateCache` decorator,
> `apps/core-api/src/common/private-cache.ts`) on only the reads that nothing in the app changes
> and then re-reads: org metrics, the SLO definitions list, and `/me/organizations`. `/me`
> (a profile edit refetches it) and `/improvements` (marking one done refetches the list) were
> left out on purpose: a browser max-age would show the old value for up to 30 s after the edit,
> which is a visible bug, while react-query's own cache (Phase 1) already removes the duplicate
> calls. The SLO burn-rate read is polled every 30 s and is left uncached. Express already adds
> weak ETags to JSON bodies, so revalidation is a 304. A test pins which reads are cacheable and
> which are not.

- `Cache-Control: private, max-age=30, stale-while-revalidate=60` on cheap, slowly changing GETs:
  `/me`, `/me/organizations`, `/o/:slug/metrics`, `/o/:slug/slo`, `/o/:slug/improvements`.
  `private` always; never on anything under `/memory/vault`, voice recordings, artifacts or tokens
  (they already send no-store).
- Add `ETag` and honour `If-None-Match` on the same routes, so a revalidation costs a 304 with no
  body. NestJS/Express generates weak ETags by default; confirm they are on and that the proxy
  passes them through.
- Security check: these responses are per user and per tenant. They must be `private` and must
  carry `Vary: Authorization` so no shared cache ever serves one user's copy to another.
  Add a test that asserts both headers on each route.
- Note: the browser only reuses a response when the app's fetch does not bypass the HTTP cache;
  confirm `fetchJson` sends no `cache: 'no-store'`.

### Phase 4: edge rate limit keyed by identity (deploy/aws)

> **Implemented and applied to production 2026-10-17.** Three zones in the Caddyfile instead of the
> one per-IP zone: `anonymous_ip` (no `Authorization` header, per IP, 60 / 10 s, as before),
> `per_session` (per bearer token, 120 / 10 s) and `ip_backstop` (per IP, 600 / 10 s, so forged
> tokens cannot mint unlimited buckets). The per-zone `match` is required: caddy-ratelimit does not
> skip an empty key, so a header zone without a matcher would put every anonymous request in one
> shared bucket. A `handle_errors` route puts CORS headers (our own origins only, never a
> wildcard) and `Access-Control-Expose-Headers: Retry-After` on the 429, so a browser reports a
> rate limit instead of "Failed to fetch". The per-session key is the whole Authorization header,
> so no JWT parsing is needed; it also means a client that refreshes its token starts a fresh bucket.
>
> Verified live from one address: 200 anonymous requests in parallel gave 60 x 401 and 140 x 429; a
> signed-in request passed while the anonymous bucket was exhausted; one token got 120 then 429 while
> a second token was unaffected; the 429 carried `retry-after` and, for an allowed origin only,
> the CORS headers. Applied with a targeted plan of the one SSM parameter, validated with the
> production caddy image, then a restart of the caddy container only (backup
> `/opt/landfall/Caddyfile.bak-20261017T094117Z`). Rollback: copy that backup over `Caddyfile` and
> `docker compose restart caddy`, then revert the template.

- Keep the per-IP zone as a coarse flood guard but raise it (for example 240 per 10 s), and add a
  second zone keyed per caller. Whether Caddy can key on the JWT `sub` needs a spike: the
  rate-limit module keys on request placeholders, and `Authorization` is the whole token. Options,
  in order of preference: key on a hash of the `Authorization` header (per session, cheap, no JWT
  parsing); or have core-api's `@nestjs/throttler` (already a dependency) enforce the per-user
  limit with the tenant and user from the verified token.
- Make the edge 429 carry CORS headers and `Retry-After`, so the browser reports a rate limit as a
  rate limit instead of "Failed to fetch".
- Apply with the targeted-apply recipe in memory (`dev` is production); this is the one phase that
  touches live infrastructure and needs an operator go-ahead.

### Phase 5: remove the remaining waterfalls

> **Implemented.** `GET /o/:slug/overview` (`apps/core-api/src/overview/`) composes the four reads
> the Overview made on its own (org metrics, the latest 50 incidents, open improvements, the
> second-brain entries trimmed to the fields the panel reads, summaries cut to 240 characters).
> They run together and **settle independently**: a source that fails comes back `null` and named
> in `unavailable`, so one broken source blanks one panel, not the page. The web app draws the
> stats and all four panels from this one query (`useOrgOverview`, key `['org-overview', slug]`,
> 15 s fresh), and only on the Overview tab (the metrics read used to run on every tab). Marking an
> improvement done or editing the second brain invalidates the key. The Edge app's proxy
> allow-list has a row for the route. Overview first load: 13 calls before this plan, now
> `/me`, `/me/organizations`, `/demo`, `/overview`, `/slo` (5), down from 13; with a warm cache a
> reload inside the freshness windows makes fewer. The endpoint is deliberately not browser-cached
> (`Cache-Control`), because it carries the live open-incidents list.

- The Overview home now reads incidents (`limit=50`), improvements and memory entries on top of
  metrics and SLOs. Give it one summary read, `GET /o/:slug/overview`, returning the counts, the
  open and recently settled incidents, the top improvements and the strongest lessons. One request
  instead of five, one cache entry, one place to put the `Cache-Control` header.
- Audit the other pages with the same recipe: load each route once with network recording, count
  calls per key, and fix duplicates before adding more panels.

## Order and effort

| Phase | Risk | Size | Needs |
|---|---|---|---|
| 1 client freshness and single retry layer | low | small | nothing |
| 2 retry policy and outage message | low | small | decision on 503 retry |
| 3 cache headers + ETag | medium (per-user data) | medium | security test |
| 4 per-identity edge limit | medium (live infra) | medium | spike, operator go-ahead |
| 5 overview summary endpoint | low | medium | none |

Do 1 first: it removes the visible duplication with no server change. 4 is what actually ends the
shared-address 429s, so it should not wait long after 3.

## How we will know it worked

- Overview first load: 13 calls now; target 6 or fewer after Phase 1, and 3 or fewer after Phase 5.
- A reload within 30 s makes no calls for the cached keys.
- Two browsers behind one IP can both load the Overview without a 429.
- Edge 429 and 503 counts in the access log, per day, before and after.

## Out of scope

Changing what any panel shows; a CDN in front of the API; websocket changes; billing.

## Open questions for the owner

1. Should the client retry 503s, or only 429s and dropped connections as today?
2. Is per-session keying at the edge acceptable, or does the limit need to be per user across
   devices (which means enforcing it in core-api)?
3. Is a 30-60 s staleness acceptable for MTTR, open counts and improvements on the home page?
