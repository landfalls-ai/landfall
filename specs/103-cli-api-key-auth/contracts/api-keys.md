# Contract: Personal API Keys

All routes require an existing authenticated session (`SessionAuthGuard`) — creating/listing/
revoking a key is an account-settings action, not itself key-authenticated. All routes are
implicitly scoped to the caller's own keys; there is no route to view or act on another user's key
(FR-002 — "for themselves").

## `POST /me/api-keys`

Create a new API key for the caller, scoped to a specific organization they are an active member
of.

**Request**:
```json
{ "name": "ci-nightly-report", "orgSlug": "acme" }
```

**Response `201`** (the ONLY time the full secret is ever returned — FR-003):
```json
{
  "id": "0199...",
  "name": "ci-nightly-report",
  "key": "lf_key_<opaque high-entropy secret>",
  "createdAt": "2026-08-11T10:00:00Z"
}
```

**Errors**:
- `401` — not signed in.
- `403` — caller is not an active member of `orgSlug`.
- `409` — caller already has 10 active keys for this organization (FR-013); body tells them to
  revoke one first.
- `429` — rate limited (R4).

## `GET /me/api-keys?orgSlug=acme`

List the caller's own keys for one organization.

**Response `200`**:
```json
{
  "keys": [
    {
      "id": "0199...",
      "name": "ci-nightly-report",
      "lastFour": "9f2a",
      "createdAt": "2026-08-11T10:00:00Z",
      "lastUsedAt": "2026-08-11T12:30:00Z",
      "revokedAt": null
    }
  ]
}
```
Never includes the full key value (FR-003/FR-004) — `lastFour` only.

## `DELETE /me/api-keys/:id`

Revoke one of the caller's own keys.

**Response `204`**. Idempotent: revoking an already-revoked key also returns `204` (matches this
codebase's existing conditional-update idiom — no error for "already in the state you asked for").

**Errors**:
- `401` — not signed in.
- `404` — no such key belonging to the caller (uniform whether it never existed or belongs to
  someone else — no cross-user existence oracle).

## Authenticating a request WITH an API key

Any route already protected by `SessionAuthGuard` accepts:

```
Authorization: Bearer lf_key_<opaque secret>
```

in place of a session token. `SessionAuthGuard` recognizes the `lf_key_` prefix and verifies via
the api-keys path (R2) instead of JWT verification. On success, the resolved `Principal` has
`issuer: 'api-key'`, `amr: 'api_key'`, `tid: <the key's tenantId>`, `sub: <the key's userId>` —
otherwise indistinguishable in authority from that same user's browser-handoff session within that
organization (FR-007).

**Refusal shape** (FR-009): a missing, malformed, revoked, or unknown-organization-membership key
all produce the SAME `401` body `SessionAuthGuard` already returns for any other invalid
credential — no distinguishing detail.
