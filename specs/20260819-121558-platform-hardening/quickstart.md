# Quickstart: Platform Hardening

Verification steps for the four stories. Automated commands first (what CI/tasks.md actually run),
manual walkthroughs second (for a human spot-checking after implementation).

## Automated verification

```bash
# Typecheck the whole monorepo (catches withSpan signature changes, new schema keys, etc.)
pnpm nx run-many -t typecheck

# Unit tests for every touched project
pnpm nx test config
pnpm nx test observability
pnpm nx test core-api
pnpm nx test sandbox-worker

# Integration suite (Testcontainers: Postgres + Redis + NATS + OpenFGA + MailHog) —
# this is where Story 3's shared-store behavior and the rewritten drainThrottle/
# drainRouteThrottle helpers are actually exercised.
pnpm nx run-many -t test:integration
```

## Manual verification (Story 1 — config validation)

```bash
# From apps/core-api, with a real .env present:
PORT=not-a-number pnpm nx serve core-api
# Expect: boot fails immediately with a validation error naming PORT — not app.listen()
# receiving NaN.

OTEL_TRACES_EXPORTER=zipkin pnpm nx serve core-api
# Expect: boot fails immediately with a validation error naming OTEL_TRACES_EXPORTER
# (zipkin is a spec-legal OTel value but outside this schema's deliberate {otlp, none} enum).

# Unset entirely (both PORT and the OTEL vars):
pnpm nx serve core-api
# Expect: boots normally on port 3001 (core-api's existing default, unchanged);
pnpm nx serve sandbox-worker
# Expect: boots normally on port 3005 (sandbox-worker's existing default, unchanged) —
# confirms the schema change did not silently move either service's port.
```

## Manual verification (Story 2 — tracing)

```bash
# With local OTEL collector tooling running (or OTEL_TRACES_EXPORTER=otlp against a
# local Jaeger/collector on OTEL_EXPORTER_OTLP_ENDPOINT), append an event to an
# incident's timeline via the API, and trigger a diagnosis run.
# Expect: a span named for the timeline-append operation, carrying incident.id/tenant.id
# attributes; a span named for the diagnosis run, likewise attributed, whose duration
# reflects the real investigation (up to DIAGNOSIS_RUN_TIMEOUT_MS), not a few milliseconds.
```

## Manual verification (Story 3 — distributed rate limiting)

```bash
# Run two local instances of core-api against the same Redis (e.g. two ports via PORT=3001
# and PORT=3011, both pointed at the same REDIS_URL), and drive requests from one client
# split across both instances (e.g. round-robin curl or a small script).
# Expect: the combined count trips the 300/60s limit — not 600/60s.

# Kill Redis mid-run:
docker stop <redis-container>
# Expect: requests continue to succeed (fail-open), with a warning logged per request
# rather than a 500.
docker start <redis-container>
# Expect: rate limiting resumes enforcing normally once Redis is reachable again.

# Health probes:
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3001/health/live (repeated 500x)
# Expect: never a 429, regardless of how many times it's polled.
```

## Manual verification (Story 4 — CORS/helmet)

```bash
# NOTE: apps/gateway (and its /whoami demo route) no longer exists — use core-api's own
# root route or /health/live, which are the routes that actually exist on core-api.

# From an origin NOT in the allow-list:
curl -i -H "Origin: https://evil.example.com" http://localhost:3001/health/live
# Expect: no Access-Control-Allow-Origin header echoing evil.example.com back.

# From the configured WEB_BASE_URL origin:
curl -i -H "Origin: http://localhost:5173" http://localhost:3001/health/live
# Expect: Access-Control-Allow-Origin: http://localhost:5173 present.

# From a Vite dev server that landed on a different port (NODE_ENV != production):
curl -i -H "Origin: http://localhost:5177" http://localhost:3001/health/live
# Expect: still allowed (the dev-mode localhost carve-out).

# MCP OAuth discovery surface (must stay reachable from any origin, uncredentialed):
curl -i -H "Origin: https://some-third-party-mcp-client.example.com" \
  http://localhost:3001/.well-known/oauth-authorization-server
# Expect: Access-Control-Allow-Origin present (wildcard-equivalent), but
# Access-Control-Allow-Credentials absent — unlike the general allow-list's credentialed responses.

# sandbox-worker headers:
curl -i http://localhost:3005/health/live
# Expect: baseline helmet headers present (X-Content-Type-Options, X-Frame-Options, etc.),
# where today none are sent.
```
