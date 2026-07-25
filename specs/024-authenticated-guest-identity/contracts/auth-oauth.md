# Contract — Native OAuth (CLI/MCP) & Unified Token Verification

## Keycloak public client (new)

Add to `deploy/docker/keycloak/landfall-realm.json` (realm `landfall`):

```
clientId: landfall-cli
publicClient: true
standardFlowEnabled: true
directAccessGrantsEnabled: false
attributes: { "pkce.code.challenge.method": "S256" }
redirectUris: [ "http://127.0.0.1/*", "http://localhost/*" ]   # loopback, ephemeral port
```
(Also fix the pre-existing `landfall-core` `serviceAccountsEnabled:false` vs client-credentials mismatch while editing the realm.)

## CLI commands (`landfall`)

```
landfall login        # run Auth-Code + PKCE, cache tokens, print the signed-in identity
landfall logout       # clear the cached tokens
landfall serve        # if a valid/refreshable token is cached, use it; else prompt to `login`
```

### PKCE flow (browser, loopback)
1. Generate `code_verifier` (43–128 chars) + `code_challenge = S256(code_verifier)`.
2. Start a loopback listener on `http://127.0.0.1:<ephemeral>/callback`; open the browser to
   `${KEYCLOAK_URL}/realms/landfall/protocol/openid-connect/auth?response_type=code&client_id=landfall-cli&redirect_uri=<loopback>&scope=openid%20email%20profile&code_challenge=<c>&code_challenge_method=S256&state=<random>`.
3. On redirect, validate `state`, exchange `code`+`code_verifier` at `.../token`.
4. Persist `{access_token, refresh_token, expires_at, iss}` to `~/.config/landfall/credentials.json` (`0600`).
5. Headless fallback (no browser): print the URL + instruct the user to open it and paste the resulting code (device-code grant is a future option).

**Token use**: the bridge sends `Authorization: Bearer <access_token>` on REST calls and `handshake.auth.token` on the socket (same as edge tokens today). On 401/expiry → silent refresh → else `login`.

**Security**: never log token material (the `[landfall]` stderr logger must redact); tokens are per-user machine-local.

## Server: unified dual-issuer verifier (`libs/auth`)

`verifyToken(token): Principal` — used by `SessionAuthGuard` (REST), `RealtimeGateway.verifySession` (WS), and edge join.

```
Principal {
  sub: string
  email?: string
  displayName?: string          // from Keycloak claim if present; else resolved from User
  kind: 'member' | 'guest' | 'agent'
  edge?: { slug: string; incidentId: string }   // present only on edge/guest tokens
  roles?: string[]              // Keycloak realm roles if present
}
```

Rules:
- Branch on `iss`:
  - `landfall-core` → verify **HS256** with `AUTH_SESSION_SECRET`, `algorithms:['HS256']`.
  - `${KEYCLOAK_URL}/realms/landfall` → verify **RS256** via `createRemoteJWKSet`, `algorithms:['RS256']`.
  - anything else → reject.
- **Never** cross algorithms/keys (alg-confusion). JWKS cached in-process.
- Preserve `edgeScopeFromClaims` default-deny: a token with no `edge` claim is a plain session and can NEVER match edge-scope; an `edge`-claimed token is confined to its `slug`+`incidentId`.
- REST/WS acceptance is uniform: a token accepted by one surface is accepted by all (FR-005).

## Authenticated member joins without a share link

Existing `POST /o/:slug/incidents/:incidentId/edge/join` (guarded `SessionAuthGuard` + `PoliciesGuard('member', organization)`) is the target — the CLI, once it holds a Keycloak access token, calls it directly instead of redeeming a ticket. No new endpoint needed; the change is that the guard now accepts Keycloak-issued tokens (via the unified verifier) and the member is resolved to a `User` (`keycloakSub`/`email`).
