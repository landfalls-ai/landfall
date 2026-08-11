# Data Model: CLI Session Token Refresh

## CliRefreshChain (new)

Mirrors `McpGrant`'s refresh-related columns closely enough that a reader of one recognizes the
other. Tenant-scoped-when-pinned, `FORCE ROW LEVEL SECURITY` with the SAME permissive-when-unset
policy shape `api_keys` (feature 103) and `mcp_authorization_codes` (feature 042) already use — a
presented refresh token is looked up by its hash BEFORE any tenant context exists, since resolving
that lookup is what establishes the caller's org pin (or confirms there isn't one), so the read
cannot presuppose a tenant filter.

| Field                 | Type                | Notes |
|-----------------------|---------------------|-------|
| `id`                  | `uuid` (PK, uuidv7)  | |
| `userId`              | `uuid`               | FK → `User.id`. Whose credential this is. |
| `tenantId`            | `uuid?`              | FK → `Organization.id`, nullable. The org pin, mirroring `mintCliSession`'s existing `inheritedTid` — present for a tenant-OIDC-originated session, absent for an unpinned native one. |
| `amr`                 | `text`               | How the ORIGINAL session authenticated (`pwd`/`tenant_oidc`/`keycloak`/`api_key`) — carried forward into every refreshed access token unchanged (FR-005). |
| `sgen`                | `int?`               | `Organization.sessionGeneration` as of the last successful mint/refresh — set only alongside `tenantId` (null for an unpinned chain). Compared against a FRESH read of the organization's CURRENT generation on every refresh (not trusted alone) — surfaced during implementation: without a stored comparison point, "refuse when stale" has nothing to compare the fresh read against. |
| `refreshTokenHash`    | `text`, **unique**   | SHA-256 hex of the CURRENT refresh token. Rotates on every successful refresh. |
| `previousRefreshHash` | `text?`              | The hash being replaced, kept ONLY for reuse detection (mirrors `McpGrant.previousRefreshHash`). |
| `expiresAt`           | `timestamptz`        | Sliding — reset to `now() + CLI_REFRESH_TOKEN_TTL` on every successful refresh (and at mint). |
| `createdAt`           | `timestamptz`        | Default now(). |
| `lastUsedAt`          | `timestamptz?`       | Updated on every successful refresh. |
| `revokedAt`           | `timestamptz?`       | Non-null ⇒ refuse. Set by: reuse detection (FR-004), org-wide session revocation detected at refresh time (FR-006), or explicit `landfall logout` (FR-008). |

**Indexes**: `@@unique([refreshTokenHash])` (the verification lookup), `@@index([tenantId])`
(matches every other per-tenant table's convention, even though this table's rows aren't always
tenant-scoped), `@@index([userId])` (supports `landfall logout` revoking the caller's own chain
without a hash in hand, and any future "sign out this device" self-service surface).

**Relationships**: `User` 1—N `CliRefreshChain` (a person may have logged in from more than one
machine — each `landfall login` mints its own chain, never shared). `Organization` 1—N
`CliRefreshChain` (nullable FK, only populated for pinned chains).

**Validation rules**:
- Exactly one row per successful `landfall login` browser-handoff completion (mint time).
- `refreshTokenHash` is always unique — a hash collision is cryptographically negligible with a
  256-bit token, and the unique constraint is defense-in-depth, not the primary correctness
  argument.
- A refresh MUST be refused (FR-006) if the chain is pinned (`tenantId` set) and that
  organization's current `sessionGeneration` is ahead of what was true when this chain was last
  refreshed — detected by re-reading the organization's row, not by a stored, potentially-stale
  `sgen` value on the chain itself (research.md R5).

**State transitions**:
`active` (`revokedAt IS NULL`) → `revoked` (`revokedAt` set), one-way, via a conditional
`UPDATE ... WHERE revoked_at IS NULL` (same idiom `051`'s ledger, `042`'s `McpAuthorizationCode`
consumption, and `103`'s `ApiKey` revoke already use — a concurrent double-revoke is a no-op, not
a race). Rotation (`refreshTokenHash`/`previousRefreshHash`/`expiresAt`/`lastUsedAt` updated) is
NOT a state transition in the active/revoked sense — the row stays `active` throughout its whole
sliding-window life, however many times it rotates.

## Existing entities touched (no structural change, values only)

- **`TenantAuthService.mintCliSession`**: extended to also create a `CliRefreshChain` row and
  return the raw refresh token alongside the existing `accessToken`/`expiresAt`/`orgSlug`/`port`
  response shape (feature 103, `contracts/auth-flows.md §5`).
- **`AppConfigService`**: gains `cliRefreshTokenTtlSeconds` (reads `CLI_REFRESH_TOKEN_TTL`, default
  `2_592_000` — research.md R4).
