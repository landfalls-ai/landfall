# Data Model: CLI/API Key Authentication

## ApiKey (new)

Tenant-scoped, `FORCE ROW LEVEL SECURITY`, matching the isolation posture of every other per-tenant
table in this codebase.

| Field         | Type                | Notes |
|---------------|---------------------|-------|
| `id`          | `uuid` (PK, uuidv7)  | |
| `tenantId`    | `uuid`               | FK → `Organization.id`. The organization this key may act within. |
| `userId`      | `uuid`               | FK → `User.id`. The person this key was minted for. |
| `name`        | `text`               | Human-chosen label (e.g. "ci-nightly-report"). Not unique — a user may reuse a name; the key identity is `id`/`keyHash`, never the name. |
| `keyHash`     | `text`, **unique**   | SHA-256 hex digest of the raw secret. The raw secret is never stored. |
| `lastFour`    | `text`               | Last 4 chars of the raw secret, stored in plaintext purely for the user to recognize "which key is this" in the list UI — never enough to reconstruct the key. |
| `createdAt`   | `timestamptz`        | Default now(). |
| `lastUsedAt`  | `timestamptz?`       | Nullable; updated (best-effort, not synchronously blocking the request) on successful authentication. |
| `revokedAt`   | `timestamptz?`       | Nullable. Non-null ⇒ refuse (FR-006/FR-009). |

**Indexes**: `@@unique([keyHash])` (verification lookup), `@@index([tenantId, userId])` (list-my-keys
query), `@@index([tenantId])` (matches existing per-tenant table convention, e.g. `Session`).

**Relationships**: `Organization` 1—N `ApiKey`; `User` 1—N `ApiKey`. No cascade delete from
`User`/`Organization` beyond what the schema already does elsewhere for owned rows — an orphaned
key (owner removed from the org) is handled at the **authorization** layer (FR-008: void the moment
membership ends), not by a destructive cascade, so the audit trail of "this key existed and did
X" is never silently erased.

**Validation rules** (from FR-002 through FR-013):
- `name`: required, non-empty, reasonable max length (mirror existing text-field limits in this
  schema, e.g. `Organization.name`'s bound) — exact bound is an implementation-time detail, not a
  new architectural decision.
- Creation refused (FR-013) when the caller already has 10 non-revoked `ApiKey` rows for that
  `tenantId`.
- Creation refused when the caller is not an active member of the target `tenantId` (same
  membership check every other tenant-scoped write already performs).

**State transitions**: `active` (`revokedAt IS NULL`) → `revoked` (`revokedAt` set, one-way,
conditional `UPDATE ... WHERE revoked_at IS NULL` so a concurrent double-revoke is a no-op rather
than a race — the same conditional-update idiom `051`'s ledger and `042`'s `McpAuthorizationCode`
consumption already use). No other transition exists; a revoked key is never reactivated — the
user creates a new one.

## Principal (existing, `libs/auth/src/token-verifier.ts`) — extended, not restructured

- `Principal.issuer` gains `'api-key'` alongside the existing `'native' | 'keycloak' |
  'tenant-oidc'`.
- `Principal.sub` for an api-key-authenticated caller is the Landfall `User.id` (matching every
  other Landfall-issued credential's convention — only a raw third-party Keycloak token uses a
  non-Landfall `sub`).
- `Principal.tid` is set to the key's `tenantId` — an api-key credential is **always** org-pinned,
  the same as a tenant-OIDC session, never spanning multiple organizations the way an unpinned
  native browser session can (mirrors the existing `tid` contract in `token-verifier.ts`).
- `Principal.amr` (`AuthMethod`) gains `'api_key'` alongside `'pwd' | 'tenant_oidc' | 'keycloak'`,
  so any policy that reads how a caller authenticated (e.g. a future `sso_required`-adjacent check)
  can see this distinctly — consistent with FR-011's decision that API keys are a deliberately
  separate class, made *observable* rather than merely asserted.

No change to `Session`, `UserIdentity`, or any other existing model.
