# Research: CLI Session Token Refresh

## R1 — Reuse `McpGrant`'s rotate + reuse-detection design, not a new one

**Decision**: `CliRefreshChain` mirrors `McpGrant`'s refresh columns exactly: `refreshTokenHash`
(current, unique-indexed for direct lookup), `previousRefreshHash` (the immediately-prior hash,
kept only for reuse detection), `expiresAt` (sliding — reset on every successful rotation),
`revokedAt`. `CliRefreshService.resolveRefreshToken` is a near-line-for-line port of
`McpTokenService.resolveRefreshToken`'s three-outcome shape (`{chain}` current / `{reused: true,
chain}` replay / `null` unknown-or-expired).

**Rationale**: This exact design already exists, is already tested, and is already trusted in this
codebase for a directly comparable problem (a public client — the CLI, like an MCP connector client
— holding a long-lived refresh credential it cannot keep perfectly secret). Re-deriving a second
design for the same threat model would be pure risk with no offsetting benefit.

**Alternatives considered**: A sliding-window scheme with multiple simultaneously valid refresh
tokens (some OAuth2 implementations allow this for clock-skew tolerance) — rejected: `McpGrant`'s
single-active-token model already handles the CLI's actual failure mode (a slow network exchange)
by simply letting that exchange fail and retry with the still-current token, and adding a window
would weaken reuse detection's guarantee ("exactly one token is ever valid") for a benefit this
feature doesn't need.

## R2 — A new table, not a repurposed `Session`

**Decision**: `CliRefreshChain` is a new Prisma model. (Already resolved as a Clarification in
spec.md — recorded here for the paper trail linking the spec decision to its grounding.)

**Rationale**: Verified by reading the code, not assumed: grep across every session-minting path
(`auth.service.ts` register/login, `password-reset.service.ts` confirm, `tenant-auth.service.ts`'s
OIDC callback and CLI handoff) shows none of them ever touch the `Session` Prisma model — every one
mints a stateless JWT via `SessionIssuer.signSession` and persists nothing. `Session` is reachable
in the schema but has no write path in the current codebase. Repurposing it would be a separate,
larger, riskier change (understanding and possibly fixing whatever left it unwritten) than adding
one new table with a shape already proven elsewhere.

## R3 — The refresh endpoint is unauthenticated by session

**Decision**: `POST /auth/cli-refresh` carries no `SessionAuthGuard`. It authenticates the caller
BY the presented refresh token itself — the same shape `McpTokenService`'s token endpoint already
uses (a `POST /mcp/token` with no bearer session, just a body-carried refresh token).

**Rationale**: This has to work precisely when the access token has ALREADY expired — that is the
entire point of refresh — so gating it behind a guard that verifies the (expired) access token
would make refresh permanently self-defeating the moment it's actually needed. This is also
standard OAuth2 token-endpoint shape, which is the vocabulary the operator's own request ("like
oauth2") invoked.

## R4 — Refresh token TTL: reuse `MCP_REFRESH_TOKEN_TTL`'s own default, don't invent a new number

**Decision**: New env var `CLI_REFRESH_TOKEN_TTL`, `z.coerce.number().int().default(2_592_000)` —
30 days, byte-identical default to the existing `MCP_REFRESH_TOKEN_TTL` (feature 042). Sliding: a
successful refresh resets the window from that moment.

**Rationale**: `libs/config/src/config.schema.ts` already answers "how long should a refresh token
live in this product" for the directly comparable MCP-connector case, and there is no
domain-specific reason for the CLI's answer to differ. A separate env var (not a shared constant)
because the two systems may need independent tuning later, and `config.schema.ts`'s existing
convention is one env var per concern even when the DEFAULT values happen to match (see
`MCP_ACCESS_TOKEN_TTL` vs `SessionIssuer`'s own separate 1-hour constant — already two names for
similar-magnitude values in this exact area of the codebase).

**Alternatives considered**: A fixed (non-sliding) 30-day window from mint time — rejected: it would
force a re-login every 30 days regardless of active use, which is a worse experience than "used at
least once a month stays signed in" for no security benefit (sliding is standard OAuth2 refresh
token behavior).

## R5 — Org-wide revocation re-check, at refresh time, not just at access-token-verify time

**Decision**: `CliRefreshChain` carries a nullable `tenantId` (the org pin, mirroring how
`mintCliSession` already threads `inheritedTid`). `CliRefreshService.refresh()` re-reads that
organization's current `sessionGeneration` (the same `landfall_resolve_org_pin`/fallback path
`SessionAuthGuard.resolveOrgPin` already uses) and refuses — revoking the chain, not merely
declining — if a stale generation is presented implicitly by the chain's own stored value being
behind current.

**Rationale**: Access tokens already carry `sgen` and get this check on every request
(`assertOrgPin` in `session-auth.guard.ts`). Without an equivalent check at refresh time, "revoke
all sessions" would stop mattering the moment a CLI held a still-valid refresh token — it would
just mint itself a fresh access token with a stale-but-unchecked `sgen` claim, defeating the
revocation. This is exactly Clarification/User-Story-3's concern, grounded here in the specific
existing code path being reused (`resolveOrgPin`) rather than a new lookup.

**Alternatives considered**: Storing `sgen` on the chain and comparing without a fresh read (like
the access token's own claim) — rejected: the access token's claim is fine to trust for its own
1-hour life because that's the whole security model of a short-lived stateless token, but a
refresh chain lives for 30 days; trusting a 30-day-old cached `sgen` value defeats the very
revocation check it exists to perform. A fresh read on each refresh (infrequent — at most once per
access-token expiry, i.e. hourly at the very most) is cheap enough that caching it isn't warranted.

## R6 — CLI-side silent-refresh trigger (cross-repo, not built here)

**Decision**: Tracked as a follow-up task in the separate `landfalls-ai/landfall-cli` repo,
mirroring exactly how feature 103's T041 (API-key CLI support) was sequenced — the monorepo API
ships and is independently useful (any HTTP client can call `/auth/cli-refresh`, not only the CLI)
before the CLI repo needs a new tagged release to consume it silently.

**Rationale**: Consistent precedent, already established and already shipped once in this exact
feature area.
