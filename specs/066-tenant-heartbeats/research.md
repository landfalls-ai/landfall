# Phase 0 Research: Heartbeat Registration + Ping Endpoint

**Re-verified 2026-09-11 against `origin/dev` tip (`291fb8b5`)** — this branch (`066-tenant-heartbeats`)
went stale after the 2026-08-08 draft below; every reuse claim in this file was re-checked against
live source rather than carried forward from memory. Where current `dev` changed the picture, the
diff is called out explicitly. Continued on branch `199-tenant-heartbeats`.

## R1: Storage shape

**Decision (unchanged)**: A new Prisma model `Heartbeat` — tenant-scoped, RLS-protected (`FORCE ROW
LEVEL SECURITY`, identical shape to `voice_recordings` migration `0027` and `integration_configs`
migration `0017`), with columns `id`, `tenantId`, `name`, `expectedIntervalSeconds`, `graceSeconds`,
`lastSeenAt` (nullable), `createdAt`, `updatedAt`. A unique constraint on `(tenantId, name)`.

**Re-verification**: `libs/persistence/prisma/schema.prisma` has no `Heartbeat` model and no
`heartbeats` table today — the route and the storage are both genuinely unclaimed. Migration
numbering has moved on: the highest migration on `dev` is now `0063_scim_group_role_mappings`
(`0060_incident_category`, `0061_vendor_status_watch`, `0062_maintenance_windows`,
`0063_scim_group_role_mappings` are the four most recent), so this feature's migration is
**`0064_heartbeats`**, not `0030` as the stale draft said.

**Rationale**: unchanged from the original draft — a heartbeat is ordinary mutable tenant
configuration + current state (like an integration connection), not an immutable append-only fact;
FR-010 explicitly forbids per-ping accumulation, ruling out an event-sourced timeline entry per ping.

**Alternatives considered**: unchanged (folding into `integration_configs`; an event-sourced
`heartbeat.pinged` timeline event per ping) — both rejected for the same reasons as the original
draft.

## S4 (senior design review): the "byte-identical rejection" precedent citation was wrong, and the ping guard needs an audit step

**Correction**: R3 below (and the original draft) cited `TriggerWebhookGuard.verifyIngestToken()` as
an existing "byte-identical rejection convention" precedent. Re-verified directly against that
guard's live source: it does NOT do this — it throws two DISTINGUISHABLE `UnauthorizedException`
bodies, `'Missing trigger ingest token'` for no token and `'Invalid trigger ingest token'` for an
unresolvable one. This doesn't block FR-008/FR-009/SC-003 (a uniform rejection is still fully
achievable), it just means this feature is building the byte-identical property as new work, not
inheriting it for free the way the original citation implied.

**Second gap the same re-verification found**: `verifyIngestToken` audits every rejection via a
`auditIngestRejection(reason)` best-effort helper (`actorType: 'system'`, `action: 'trigger.
rejected'`, `outcome: 'denied'`, `metadata: { reason }` — never blocking the response). The
original draft's ping-guard contract had no audit step at all. Fixed: `HeartbeatPingGuard` gets the
same best-effort audit call on every rejection path (bad token / wrong tenant / unknown name), with
the REAL reason in `metadata` (audit records are operator-facing, not attacker-facing — the
no-oracle requirement is about the HTTP response body only, never about what an operator can see in
their own audit log). Matches both the corrected precedent and Principle II (audit-by-default).

## R2: Ping authentication

**Decision (refined)**: Reuse the existing per-tenant ingest-token concept —
`Organization.triggerIngestTokenHash`, still present unchanged in `schema.prisma`
(`triggerIngestTokenHash String? @map("trigger_ingest_token_hash")`) — but the exact verification
call changed shape since the original draft. **Re-verification found a simpler, more direct reuse
than the original plan**: `POST /triggers`'s guard chain now goes through
`TriggerWebhookGuard.verifyIngestToken()` (`apps/core-api/src/triggers/trigger-webhook.guard.ts`),
which SHA-256-hashes the presented bearer token and resolves the owning organization via
`resolveOrgByIngestTokenHash(prisma, hash)` (`libs/persistence/src/tenant/resolve-ingest-secret.ts`)
— a pre-tenant, `SECURITY DEFINER` SQL lookup (`landfall_resolve_org_by_ingest_token`, migration
`0039`) that returns `{ id, slug }` for the token, with a `db push`-tolerant Prisma
`findFirst({ where: { triggerIngestTokenHash: hash } })` fallback for schemas where the SQL
function doesn't exist yet (integration-test harness).

Because this function already returns the resolved org's `slug`, the heartbeat ping guard does
**not** need a new "look up this specific tenant's hash by slug first" SQL path (the original
draft's plan) — it can call the exact same `resolveOrgByIngestTokenHash` `POST /triggers` already
uses, unmodified, and then check `resolved.slug === request.params.slug`. A slug mismatch is folded
into the same uniform rejection as an unknown/invalid token (FR-008/FR-009's no-oracle requirement),
because it is observationally identical: "this token doesn't work for the tenant named in the URL."

**Rationale**: reusing the identical, already-hardened function (not a new SQL lookup) means zero
new persistence-layer code for authentication, and the pre-tenant/pre-RLS SECURITY DEFINER
resolution problem feature 040/054 already solved is inherited for free rather than re-solved.

**Alternatives considered** (updated):
- A new SQL lookup scoped by slug first (`WHERE organizations.slug = $1`, then compare hash) —
  rejected: no functional benefit over resolving by hash first and checking slug after, and it
  would duplicate `landfall_resolve_org_by_ingest_token`'s SECURITY DEFINER logic instead of calling
  it.
- A brand-new `heartbeatIngestTokenHash` field — rejected, same reasoning as the original draft
  (doubles the credential-rotation surface for no product benefit; the epic explicitly asks for the
  *same* posture as `POST /triggers`).

## R3: No-oracle rejection (FR-008/FR-009)

**Decision (unchanged in spirit, refined mechanics)**: The ping handler validates, in cost-ascending
order: (1) presented-token format, (2) `resolveOrgByIngestTokenHash` finds an org AND that org's
`slug` matches the path's `:slug`, (3) `:name` matches an existing heartbeat for that tenant — and on
failure at *any* step, returns the exact same response shape/status. **S4 correction**: this is NOT,
as the original draft claimed, an existing convention inherited from `TriggerWebhookGuard.
verifyIngestToken` — that guard's own two failure modes return two DISTINGUISHABLE messages
(`'Missing trigger ingest token'` vs `'Invalid trigger ingest token'`), verified directly against
its live source. This feature builds the byte-identical-response property itself (a single fixed
401 body/status for all three failure modes, e.g. `{ error: 'unauthorized' }`), a strictly stronger
posture than its own cited precedent, not an inherited one — worth being accurate about since
`/speckit.analyze` or a later reviewer would otherwise go looking for a shared implementation that
does not exist.

**Rationale**: unchanged — FR-008/FR-009 require indistinguishability across all three failure
reasons to prevent an enumeration oracle.

## R4: Admin gating

**Decision (unchanged, re-verified)**: Registration/list/update/delete endpoints reuse
`SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('admin', { objectType: 'organization',
param: 'slug' })`. Re-verified against **two** live precedents rather than one: `integrations.
controller.ts` (`@UseGuards(SessionAuthGuard, PoliciesGuard)` + one class-level
`@RequirePermission('admin', ...)`) and the more recent (2026-09-10)
`maintenance-windows.controller.ts`, which uses the identical `@UseGuards` pair but declares
`@RequirePermission` **per method** rather than per class — `member` for its read route, `admin` for
its three write routes. This feature follows the more recent, per-method convention: `GET` routes
(list, single-heartbeat read) are `member`-gated (reading configuration is not itself a
configuration action), and `POST`/`PATCH`/`DELETE` stay `admin`-gated — spec.md FR-004 only
requires admin-gating on register/update/delete, not on reads, so this is a tightening-free, more
precise match to spec than the original draft's "all five routes admin-only" plan.

**Rationale**: matches the codebase's own most current sibling feature exactly, and is a strictly
better fit to the spec's own FR-004 wording ("Heartbeat registration, update, and deletion MUST be
restricted to organization admins") than gating reads too.

## R5: Rate limiting

**Decision (refined further after S5/S6, senior design review)**: `@nestjs/throttler`'s
`ThrottlerGuard`, subclassed the way `McpThrottlerGuard`
(`apps/core-api/src/mcp-gateway/mcp-throttle.guard.ts`) already does — overriding `getTracker()` to
key on an authenticated identity rather than IP. Nit: re-verification found `AppThrottlerGuard`
(`apps/core-api/src/app-throttler.guard.ts`) DOES already key WebSocket traffic on a resolved
`slug`+`sub` pair (`` `ws:${slug}:${sub}` ``, for `RealtimeGateway`'s subscribe/resync handlers) —
so a tenant-aware tracker is not entirely unprecedented in this codebase; the overall conclusion
stands unchanged, though: no existing guard keys **HTTP** throttling on a tenant id the way this
feature needs, so building `HeartbeatPingThrottleGuard` is still new work, just not the *first*
tenant-aware tracker of any kind.

**S5 (real design-fork, resolved)**: the original draft's tracker,
`` `heartbeat:${request.triggerOrg?.id ?? 'ip:' + ip}` ``, silently depended on `request.
triggerOrg` already being set by `HeartbeatPingGuard` (R2) BEFORE the throttle guard's
`getTracker()` runs — which depends entirely on `@UseGuards()` declaration order, an unstated
assumption the original draft never resolved. Nest runs guards in declared order: if the throttle
guard is declared first, `request.triggerOrg` is undefined every time (tenant-bucketing never
engages, everything falls back to IP-keyed limiting — silently defeating the whole point of a
tenant-keyed guard); if the auth guard is declared first, the SHA-256 hash + `resolveOrgByIngestTokenHash`
DB lookup runs on EVERY request, including a pure flood of garbage tokens, before the flood is
capped at all — directly contradicting FR-011's "cheapest rejection checks first." Both cited
guard precedents (`McpThrottlerGuard`, `AppThrottlerGuard`'s WS guard) sidestep this exact trap
entirely by deriving their tracker key directly from the RAW request themselves, independent of any
other guard's side effects (`McpThrottlerGuard.getTracker` decodes the bearer JWT itself, uninvolved
with guard order).

**Fix, matching that same independence property**: `HeartbeatPingThrottleGuard.getTracker()` computes
its own key directly from the raw request — `` `heartbeat:${request.params?.slug ?? 'unknown'}` ``
(the route's own `:slug` path param, always present and free to read regardless of what any other
guard has or hasn't set yet; using the CLAIMED tenant from the URL, not a verified one, is
acceptable for a rate-limit bucket key — a mis-keyed bucket only mis-buckets a flood, it never
grants or denies access) — and `HeartbeatPingThrottleGuard` is declared FIRST in `@UseGuards
(HeartbeatPingThrottleGuard, HeartbeatPingGuard)` on the ping route, so the cheap, no-DB rate check
runs before the token-hash-and-lookup work FR-011 requires to be gated. This removes the guard-
ordering dependency entirely rather than merely picking one order and hoping it stays right.

**S6 (double-enforcement, real gap)**: the original draft's citation of `McpThrottlerGuard`'s fix
was only HALF adopted. Re-verified against that guard's own header comment and
`mcp-throttle-double-enforcement.spec.ts` (a dedicated regression test for exactly this trap): the
actual fix has TWO parts — (1) the guard supplies its OWN self-contained `throttlers` array to
`super()` (already planned here — `HeartbeatPingThrottleGuard` never reads the shared, `@Global()`
`THROTTLER_OPTIONS`), AND (2) the route is marked `@SkipThrottle({ default: true })` so the global
`APP_GUARD`'s own `default`-named throttler (`apps/core-api/src/rate-limit/throttler-options.ts`,
currently the ONLY named throttler registered globally) does not ALSO enforce its 300-req/60s IP
bucket on top of this guard's tenant-keyed one. Since this feature's own throttler is named
`heartbeat-ping` (not registered globally at all — mirrors `McpThrottlerGuard`'s `mcp` naming), there
is nothing to remove from `app.module.ts`/`throttler-options.ts`'s global registration (it never
listed `heartbeat-ping`); the required change is exclusively the `@SkipThrottle({ default: true })`
decorator on the ping route, mirroring `McpGatewayController`'s three MCP routes exactly.

**Rationale**: FR-011/SC-004 require cheap-rejection-first + no cross-tenant degradation;
`@nestjs/throttler` is the adopted building block (Principle I / VI). Deriving the tracker
independently of guard order, and skipping the global `default` throttler explicitly, closes both
gaps the senior design review found rather than re-discovering them during implementation.

## R6: Coordination with sibling story #226 (S1) and the docs Definition-of-Done (S10)

**S1 (route collision, resolved on the #226 side)**: sibling story #226's own `GET /o/:slug/
heartbeats/coverage` draft would have collided with this story's `GET /o/:slug/heartbeats/:name` —
both under the same wildcard-taking `heartbeats` resource path in different controllers/modules,
with Express/Nest route matching depending on `AppModule` import order alone. Fixed on #226's side
(`specs/067-heartbeat-sweep/research.md` R6): its coverage endpoint moved to its own top-level path
segment, `GET /o/:slug/heartbeat-sweep/coverage`, mirroring `self-monitoring`'s own sibling-segment
precedent. This story's five routes (`specs/066-tenant-heartbeats/contracts/heartbeats.md`) are
unchanged by that fix — noted here only so the two specs stay consistent with each other; no code
in this story needs to change.

**S10 (senior design review, docs Definition-of-Done)**: the original draft's Constitution Check
silently omitted the constitution's binding integration Definition-of-Done (CLAUDE.md "Engineering
foundations," item 4) rather than marking it N/A with reasoning. Corrected in plan.md's Constitution
Check section: items 2 ("dynamic agent discovery") and 4 ("Integrations Architecture page") are
genuinely N/A for a Landfall-native, tenant-configures-their-own-endpoint feature (not a third-party
connector), but item 1 (a public docs-site setup guide) is NOT N/A here — unlike sibling story
#226 (which has nothing further for a customer to configure), THIS story is exactly the kind of
externally-facing surface a customer needs instructions for: the ping URL shape
(`POST /o/:slug/heartbeats/:name/ping`), the `Authorization: Bearer <ingest token>` header, and how
to register a heartbeat from the admin UI/API before a cron job can ping it. A new FR (added to
spec.md) requires an `apps/docs` setup guide page for this — see plan.md's Constitution Check and
spec.md's FR-013.

## Summary of resolved unknowns

No `NEEDS CLARIFICATION` markers remain. Every reuse claim in this file was checked against live
`apps/core-api/src`/`libs/persistence`/`libs/contracts` source on `origin/dev` tip (`291fb8b5`), not
carried forward from the stale 2026-08-08 draft. The one new thing this feature must build that has
no existing precedent is the tenant-ID-keyed throttle guard (R5) — everything else is direct reuse.
