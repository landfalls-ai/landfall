# Contract: CLI Session Refresh

## `POST /auth/cli-handoff` (extended, feature 103's existing route)

Unchanged request/guard. Response gains one field:

```json
{
  "accessToken": "<JWT, 1h>",
  "refreshToken": "lf_refresh_<opaque>",
  "expiresAt": "2026-08-11T11:00:00.000Z",
  "orgSlug": "acme",
  "port": 54321
}
```

## `POST /auth/cli-refresh` (new)

**No `SessionAuthGuard`** — the refresh token IS the credential (research.md R3). Rate-limited
like every other auth-adjacent route in `tenant-idp`.

**Request**:
```json
{ "refreshToken": "lf_refresh_<opaque>" }
```

**Response `200`** (a rotated pair — the presented refresh token is dead the instant this returns):
```json
{
  "accessToken": "<JWT, 1h, same amr/tid as the original session>",
  "refreshToken": "lf_refresh_<NEW opaque>",
  "expiresAt": "2026-08-11T12:00:00.000Z"
}
```

**Response `401`** (uniform `authentication_failed` shape, FR-011 — no distinguishing detail for
any of these causes):
- Malformed or missing `refreshToken`.
- Unknown token (never issued, or the row's own TTL expired).
- A replayed (already-rotated-away-from) token — and, side effect: the ENTIRE chain is revoked
  (FR-004).
- The chain is pinned to an organization whose `sessionGeneration` has since advanced (FR-006).
- The chain was explicitly revoked (`landfall logout`, FR-008).

## `POST /auth/cli-logout` (new)

There is no existing `POST /auth/logout` route to extend — verified by reading the source: today
`landfall logout` is purely a local action (the CLI deletes its own cached credential file, no API
call at all). FR-008 requires the refresh token to actually die server-side, so this is a new,
small, RFC 7009-shaped revocation endpoint, mirroring `McpTokenService.revokeByRefreshToken`.

**No `SessionAuthGuard`** — same reasoning as `/auth/cli-refresh`: must work even once the access
token has expired.

**Request**:
```json
{ "refreshToken": "lf_refresh_<opaque>" }
```

**Response `204`**, always — silent on an unknown/already-revoked/malformed token (RFC 7009's own
convention, already precedented by `McpTokenService.revokeByRefreshToken`'s doc comment: "Silent
on an unknown token"). Revokes the chain matching either the CURRENT or the PREVIOUS hash, so a
logout immediately after a just-completed refresh still reaches the right row.

## What does NOT change

- `POST /auth/cli-handoff`'s existing guard, org-pin resolution, and `amr` inheritance — untouched.
- Every other session-minting path (register/login/password-reset/tenant-OIDC callback) — no
  refresh token, no behavior change, `SessionIssuer`'s 1-hour TTL stays exactly as it is.
