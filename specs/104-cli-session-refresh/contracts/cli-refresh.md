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

## `POST /auth/logout` semantics (existing route, behavior extended)

When called with a CLI-minted session (identifiable the same way any session already is), the
corresponding `CliRefreshChain` is looked up by `userId` (`@@index([userId])`) and revoked, not
merely having its local credential file deleted client-side (FR-008). Exact route/DTO for this is
an implementation detail resolved in `tasks.md` against whatever `landfall logout` already calls
today — no new public contract beyond "the chain ends up revoked."

## What does NOT change

- `POST /auth/cli-handoff`'s existing guard, org-pin resolution, and `amr` inheritance — untouched.
- Every other session-minting path (register/login/password-reset/tenant-OIDC callback) — no
  refresh token, no behavior change, `SessionIssuer`'s 1-hour TTL stays exactly as it is.
