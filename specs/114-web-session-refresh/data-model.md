# Data Model: Web Session Silent Refresh

No new table, no migration. This feature reuses the existing `CliRefreshChain`
Prisma model (`libs/persistence/prisma/schema.prisma:461+`, unchanged) as the
web session's own refresh chain — see research.md R2 for why a new,
structurally-identical table was rejected.

## Reused, unmodified: `CliRefreshChain`

| Field | Meaning for a web-originated chain |
|---|---|
| `userId` | The signed-in person, same as any other chain |
| `tenantId` | Set when the session is org-pinned (tenant-OIDC sign-in, org-switch); null for a native multi-org session, exactly as today |
| `amr` | Carries the ACTUAL method that authenticated the person — `pwd`, `magic_link`, `tenant_oidc`, etc. — never hardcoded to a CLI-specific value |
| `sgen` | `Organization.sessionGeneration` at mint time, when pinned; re-verified fresh on every refresh (unchanged logic) |
| `refreshTokenHash` / `previousRefreshHash` | Unchanged rotate-on-use + reuse-detection mechanics |
| `expiresAt` / `createdAt` / `lastUsedAt` / `revokedAt` | Unchanged |

## New: `POST /auth/session-refresh` request/response DTOs

Byte-identical in shape to the existing `POST /auth/cli-refresh` contract
(both wrap `CliRefreshService.refresh()`'s own `RefreshedSession` type):

```ts
// Request
{ refreshToken: string }

// Response (200)
{ accessToken: string; refreshToken: string; expiresAt: string /* ISO-8601 */ }

// Response (401, any refusal cause — uniform, no cause disclosed)
{ error: 'authentication_failed' }
```

## Modified response DTOs: every existing session-minting endpoint

Each of the 8 endpoints behind the confirmed `setAccessToken(` call sites
gains one additive field, `refreshToken: string`, alongside its existing
`accessToken` field. No existing field is removed or renamed — this is a
pure addition, so any client not yet updated to read `refreshToken` is
unaffected.

## New (frontend only): `landfall.refreshToken` localStorage key

Mirrors the existing `landfall.accessToken` key exactly (same storage
mechanism, same failure-tolerant read/write wrapper). Not a new concept —
the same pattern applied to a second value.
