# Phase 0 Research: First-Run Guided Demo

All items below were `NEEDS CLARIFICATION` in the spec/plan and are now resolved. No open unknowns remain — Phase 1 may proceed.

## Decision 1 — Where the hosted LocalStack container lives

**Decision**: Add `localstack` as one more service in the existing single-EC2 `docker-compose.yml.tftpl` (035's `app_instance` module), alongside `core-api`/`gateway`/`nats`/etc. Use the official `localstack/localstack` image directly (no custom build — unlike `core-api`/`gateway`/`caddy`, which are built from this repo's own Dockerfiles).

**Rationale**: `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` already composes every dev-environment container on one instance; `libs/simulation/src/ctf/flags.ts` and `TelemetrySimulator` already talk to a LocalStack endpoint via plain `@aws-sdk/*` clients pointed at `AWS_ENDPOINT_URL` — no new client code, only a real endpoint to point them at. One instance, one more container is the smallest change consistent with 035's already-accepted "one EC2 box" posture.

**Alternatives considered**: A separate EC2 instance/ECS task for LocalStack — rejected, it would need its own subnet/security-group/DNS wiring and doesn't remove the single-shared-instance limitation anyway (spec already accepts that tradeoff), so it's pure added infra cost without solving the named limitation.

## Decision 2 — Public exposure + rate limiting (FR-011)

**Decision**: A new Caddy `handle` block on a **dedicated subdomain** (`sandbox-dev.landfalls.ai`, mirroring the `api_domain`/`keycloak_hostname` variable pattern already in `variables.tf`), reverse-proxying to `localstack:4566`, with its own `rate_limit` zone — same directive family as the existing Tier-A `dynamic_api` zone in `Caddyfile.tftpl`, but a **stricter** budget (`20 events / 10s` per IP vs. the API's `60/10s`) since LocalStack has no auth at all and every request is unauthenticated by construction.

**Rationale**: Reuses the exact `rate_limit { zone ... { key {remote_host}; events N; window Ns } }` pattern already proven in this module (research.md Decision 12 of 035) rather than inventing a new mechanism. A dedicated subdomain (vs. a `/localstack/*` path under the API domain) keeps the AWS CLI's `--endpoint-url` pointed at a single clean root URL, matching how real AWS CLI usage against LocalStack normally works (`aws --endpoint-url=http://localhost:4566 ...` → `aws --endpoint-url=https://sandbox-dev.landfalls.ai ...`).

**Alternatives considered**: Requiring a per-user API key on the LocalStack proxy — rejected per the plan's own Complexity Tracking entry: building per-user auth for a stateless, unauthenticated-by-design LocalStack Community edition is exactly the "new investigation/remediation mechanics" scope this spec forbids.

## Decision 3 — Verifying "the user's CLI is connected" (open design question from planning)

**Decision**: Do **not** attempt to track a specific user's session against LocalStack (it has no per-user auth model to observe). Instead, the wizard's `ConnectLocalStackStep` polls LocalStack's own built-in `GET /_localstack/health` endpoint from the **browser** (client-side fetch to the public `sandbox-dev.landfalls.ai` host, not proxied through core-api) on a short interval. A 200 response with the expected service map is treated as "the sandbox is reachable" — an honest, coarse "the shared endpoint is up" signal, explicitly presented to the user as such (not "you personally are connected"), satisfying FR-009's connection-gate requirement without fabricating per-user tracking.

**Rationale**: This is the only true statement LocalStack lets us make. It matches the spec's own admission (Decision consequence 3: shared-not-per-tenant) — the gate is "is the shared sandbox up," not "did you specifically connect." Pairs with a copy-paste `aws sts get-caller-identity --endpoint-url ...` command (FR-010) the user runs themselves to self-verify their own CLI config; the app cannot observe that command's success, so it doesn't claim to.

**Alternatives considered**: A LocalStack Pro feature (session/request logging) — rejected, Pro is a paid tier and this repo's existing CTF flow (feature 022) is explicitly built against Community edition (`isUnsupportedService` in `flags.ts` already handles Pro-gated APIs gracefully degrading). Proxying LocalStack calls through core-api to log request provenance — rejected as new investigation-adjacent plumbing beyond this spec's wiring-only scope.

## Decision 4 — Detecting "the coding agent is connected" (FR-009's second gate)

**Decision**: Reuse feature 021's `EdgeShareService.mint()`/`redeem()` unmodified — the wizard's `ConnectAgentStep` displays the same share-URL + instruction block a war-room member already gets from the existing "Share" action, scoped to the freshly-seeded demo incident. Connection is detected by polling the demo incident's timeline (already-exposed `GET` timeline endpoint) for an `edge.joined` event (`EDGE_EVENT_TYPES.joined`, built by `libs/edge-consolidation/src/events.ts`'s `joinedEvent()`) — equivalently, via `presenceFromTimeline()` (`apps/core-api/src/oncall/oncall-presence.ts`, already built for feature 028's on-call join-state) returning a non-empty roster.

**Rationale**: Zero new mechanism — the CLI/MCP join flow, the ticket single-use semantics, and the presence projection are all shipped and unmodified. This is the "wiring, not new mechanics" plan summary in practice.

**Alternatives considered**: A bespoke "demo session" WebSocket channel — rejected, redundant with the timeline + presence projection that already exists and is already polled/subscribed by the web client for other purposes.

## Decision 5 — Where seeding is triggered (US1)

**Decision**: Hook into `OrganizationsService.create()` (`apps/core-api/src/organizations/organizations.service.ts`) directly after the existing `withTenant` transaction commits — call a new `DemoSeedService.seedFirstRunDemo(orgId, ownerUserId)` that (a) creates ONE incident via the ordinary `IncidentsService.create()` + `appendEvent()` path, tagged synthetic (Decision 6), (b) calls `plantCtfFlags()` (`libs/simulation/src/ctf/flags.ts`, imported via `@landfall/simulation`, unmodified) against the hosted LocalStack's endpoint. Both steps are best-effort/non-blocking of org creation itself (matches the existing `seedDemoIncidents()` best-effort-per-incident pattern) — a demo-seed failure must never block a user from getting into their new org.

**Correction found during implementation**: the original plan assumed `plantCtfFlags()` would read `AppConfigService.aws` directly. That getter turns out to be shared with `sandbox-worker`'s own real, least-privilege scoped AWS credentials (`envs/dev`'s `sandbox_worker_aws_access_key_id`/`secret`, feature 002's read-only telemetry adapters) — reusing it for this feature's public, unauthenticated demo sandbox would both collide in Terraform (duplicate `AWS_ACCESS_KEY_ID` map key) and silently repurpose real credentials. Fixed by adding a deliberately separate `AppConfigService.demoAws` getter backed by new `DEMO_AWS_ENDPOINT_URL`/`DEMO_AWS_REGION`/`DEMO_AWS_ACCESS_KEY_ID`/`DEMO_AWS_SECRET_ACCESS_KEY` env vars — `DemoSeedService` reads `config.demoAws`, never `config.aws`.

**Rationale**: `OrganizationsService.create()` is the one canonical "first organization creation" moment (US1's trigger). `IncidentsService.seedDemoIncidents()` (feature 019c) is explicitly NOT reused because it deliberately makes demos indistinguishable from real incidents — the opposite of FR-002/FR-013's requirement that the ONE guided-demo incident be tagged synthetic and excluded from metrics. A new, small `DemoSeedService` keeps that distinction explicit rather than overloading the 019c path with a second, incompatible meaning.

**Alternatives considered**: Triggering seeding lazily on first war-room visit instead of at org-creation time — rejected, the spec's US1 language ("on first organization creation") is unambiguous, and eager seeding means the LocalStack flags are already planted by the time the wizard's connection step needs them (no seed-then-wait race).

## Decision 6 — Tagging the incident synthetic (FR-002) with zero schema changes

**Decision**: The demo incident is ordinary event-sourced data with one extra timeline event appended immediately after creation: `{ type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } }`. The projection (`apps/core-api/src/incidents/incident-events.ts`) already folds arbitrary event types into read-model state via `readString`/generic payload reads — add one more folded field (`state.synthetic: boolean`, default `false`) the same way `status` already works. Org-metrics queries add a `WHERE synthetic = false` (or filter in the read-model projection) wherever they aggregate incident counts.

**Rationale**: Matches the plan's already-confirmed finding that `Incident.status` is `String?`/free-form and projected via generic payload reads — no migration needed for a second boolean-ish projected field. Keeps the "no schema changes" property for the whole feature intact.

**Alternatives considered**: A dedicated `Incident.isDemo` Prisma column — rejected as unnecessary schema surface when the existing event-sourced projection mechanism already covers this exact shape of requirement (precedent: FR-012's auto-archive uses the same `status.changed` mechanism with zero schema changes).

## Decision 7 — Auto-archive on completion or skip (FR-012)

**Decision**: When the wizard reaches its terminal state (US4 completion) OR the user explicitly skips it, append `{ type: 'status.changed', payload: { status: 'archived' } }` to the demo incident's timeline via the existing `IncidentsService.appendEvent()` — identical mechanism `apps/core-api/src/incidents/incident-events.ts` already projects (`readString(event.payload, 'status') ?? state.status`).

**Rationale**: Already-confirmed zero-schema-change path from prior research; "archived" is a free-form string value like any other status the existing projection already accepts.

## Summary of resolved unknowns

| # | Unknown | Resolution |
|---|---|---|
| 1 | Where LocalStack runs | New container in the existing single-EC2 docker-compose (035's `app_instance`) |
| 2 | Public exposure/rate-limit shape | New Caddy subdomain + stricter `rate_limit` zone, same directive family as the existing API zone |
| 3 | How to verify CLI connection | Browser-side poll of LocalStack's own `/_localstack/health` — an honest "shared sandbox is up" signal, not per-user tracking |
| 4 | How to verify agent connection | Reuse 021 `EdgeShareService` + poll for the timeline's `edge.joined` event / non-empty presence roster |
| 5 | Seeding trigger point | `OrganizationsService.create()`, best-effort, non-blocking |
| 6 | Synthetic tagging mechanism | One extra folded timeline event (`demo.marked`), zero schema changes |
| 7 | Auto-archive mechanism | Existing generic `status.changed` event, zero schema changes |
