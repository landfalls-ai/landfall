# Contract: the authorization surface and its trust boundary

This is the public, internet-facing half of the feature. **Everything protocol-shaped here is served by `mcpAuthRouter` from `@modelcontextprotocol/sdk` 1.29.0** (already a dependency). Landfall implements two interfaces and one screen. This document is the contract, not a description of what we wrote.

Base URL is `PUBLIC_BASE_URL` (live dev: `https://api-dev.landfalls.ai`).

---

## 1. Endpoints

| Method | Path | Auth | Served by | Purpose |
|---|---|---|---|---|
| GET | `/.well-known/oauth-authorization-server` | none | SDK | RFC 8414 authorization-server metadata. `issuer` is **Landfall**, not any external IdP |
| GET | `/.well-known/oauth-protected-resource/o/{slug}/mcp` | none | SDK | RFC 9728 protected-resource metadata for the org-wide resource |
| GET | `/.well-known/oauth-protected-resource/o/{slug}/i/{number}/mcp` | none | SDK | …for an incident-scoped resource |
| POST | `/mcp/register` | none | SDK + Landfall policy | RFC 7591 dynamic client registration |
| GET | `/mcp/authorize` | none | SDK → Landfall provider | Starts the flow; **302s to the web consent screen** |
| POST | `/mcp/authorize/decision` | **Landfall session** | Landfall | The consent screen posts here; mints the code and 302s to the client |
| POST | `/mcp/token` | client (public, PKCE) | SDK → Landfall provider | `authorization_code` and `refresh_token` grants |
| POST | `/mcp/revoke` | client | SDK → Landfall provider | RFC 7009 revocation |
| ALL | `/o/{slug}/mcp` | **connector bearer** | Landfall | The MCP Streamable-HTTP transport (org-wide) |
| ALL | `/o/{slug}/i/{number}/mcp` | **connector bearer** | Landfall | …incident-scoped |
| GET | `/me/assistants` | Landfall session | Landfall | List this user's grants for the "connected assistants" UI |
| DELETE | `/me/assistants/{grantId}` | Landfall session | Landfall | Revoke one grant |

When `MCP_GATEWAY_ENABLED` is not `true`, **none of these exist** — the module mounts no controller. That is the kill switch (FR-039), and it is verified by observation, not assumed.

## 2. Metadata

```jsonc
// GET /.well-known/oauth-authorization-server
{
  "issuer": "https://api-dev.landfalls.ai",
  "authorization_endpoint": "https://api-dev.landfalls.ai/mcp/authorize",
  "token_endpoint":         "https://api-dev.landfalls.ai/mcp/token",
  "registration_endpoint":  "https://api-dev.landfalls.ai/mcp/register",
  "revocation_endpoint":    "https://api-dev.landfalls.ai/mcp/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported":    ["authorization_code", "refresh_token"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["mcp:read", "mcp:ack"]
}
```

```jsonc
// GET /.well-known/oauth-protected-resource/o/acme/mcp
{
  "resource": "https://api-dev.landfalls.ai/o/acme/mcp",
  "authorization_servers": ["https://api-dev.landfalls.ai"],
  "bearer_methods_supported": ["header"],
  "scopes_supported": ["mcp:read", "mcp:ack"]
}
```

**The single most important line is `"authorization_servers": ["https://api-dev.landfalls.ai"]`.** Feature 030 put a Keycloak realm URL there, which is why it could not run on an environment without Keycloak. Landfall is now its own authorization server; which identity provider authenticates the human is an internal detail behind the consent screen.

## 3. Registration (RFC 7591)

`POST /mcp/register` → `enforceSafeRegistration` (kept from 030, unchanged in substance) runs **before** the SDK handler.

| Field | Policy |
|---|---|
| `token_endpoint_auth_method` | pinned `none` — public client only. Anything else → `400 invalid_client_metadata` |
| `grant_types` | pinned `["authorization_code","refresh_token"]`. Any other value → 400 |
| `response_types` | pinned `["code"]`. Any other value → 400 |
| PKCE | `S256` required at authorize time |
| `redirect_uris` | required, non-empty. See the redirect rule below |
| `client_name` | optional; trimmed, sanitized, capped at 120 chars. **Treated as attacker-controlled throughout** |
| `scope` | narrowed to `mcp:read mcp:ack` |

The policy **pins** rather than passes through, so a crafted request can never widen a client's capability, and **refuses** rather than corrects, so a wrong request fails loudly.

### The redirect-URI rule

**Corrected from 030 in both directions** (research D4 / D16.5) — 030's rule was stricter than the standard where that blocked delivery, and laxer where that mattered for safety.

| Target | Verdict | Why |
|---|---|---|
| `https://…` any host | **allow** | |
| `http://127.0.0.1:{port}/…`, `http://[::1]:{port}/…`, `http://localhost:{port}/…` | **allow** | RFC 8252 *recommends* loopback redirection for native applications: a loopback address is not remotely reachable. **Required** — desktop assistant applications and `@modelcontextprotocol/inspector` both receive their result this way. Refusing it makes SC-002 unachievable and the feature unverifiable |
| `http://` any other host | **refuse** | a genuinely unencrypted remote target |
| `com.example.app:/callback` (reverse-DNS custom scheme) | **allow** | the standard native-application pattern |
| `javascript:`, `data:`, `file:`, `blob:`, `vbscript:` | **refuse** | 030 accepted these — its check was "any scheme that is not `http`" |
| any other scheme not shaped like a reverse-DNS identifier | **refuse** | must contain a dot, no whitespace, bounded length |

Additional controls that did not exist in 030 (which relied on a Keycloak realm policy as a second layer that no longer sits behind us):

- `MCP_DCR_ENABLED=false` disables registration entirely; a pre-registered client id still works.
- `MCP_DCR_MAX_CLIENTS` (default 500) caps total registrations; at the cap, registration **fails closed**.
- A registration never used to complete an authorization expires after 30 days and is swept.
- Rate-limited (the SDK applies `express-rate-limit` here by default; tightened and made configurable).

**A registered client grants nothing.** Access requires a human to sign in and consent.

## 4. Authorization and consent

```
client → GET /mcp/authorize?client_id&redirect_uri&code_challenge&code_challenge_method=S256
                            &state&scope&resource
       → 302 {WEB_BASE_URL}/?connectAssistant=1&slug={slug}&req={signed envelope}
```

The envelope is signed, short-lived, and carries the request parameters. The provider **authenticates nobody**; the web app does, with whatever sign-in that organization uses.

The consent screen shows:

- the client's `client_name`, **explicitly labelled unverified** — "an app calling itself *Claude*". This is attacker-controlled text on a consent screen, the classic phishing surface;
- the redirect target's host;
- the organization (and, for an incident-scoped connection, the incident by its human-readable id);
- the capabilities granted, itemised;
- a **default-unchecked** checkbox for `mcp:ack` ("let this app record that you've seen an incident");
- Approve and Decline.

Approve → `POST /mcp/authorize/decision` with the user's Landfall session → the server verifies the envelope, verifies active membership, mints a one-time code (§data-model §2), 302s to `redirect_uri` with `code` and `state`. Decline → 302 with `error=access_denied`.

## 5. Token exchange

```
POST /mcp/token
grant_type=authorization_code&code&code_verifier&redirect_uri&client_id&resource
→ { access_token, token_type: "Bearer", expires_in: 1800, refresh_token, scope }
```

PKCE `S256` is validated by the SDK. The code is single-use, 60 s, and bound to client, redirect URI, challenge, resource, subject, tenant, and scopes.

**The access token — the trust boundary (research D3):**

| | Session token (existing) | **Connector access token** |
|---|---|---|
| `aud` | absent / `landfall-edge` | **`landfall-mcp`** |
| Key | `AUTH_SESSION_SECRET` | **`MCP_TOKEN_SECRET`** |
| TTL | 8 h | **30 min** |
| Claims | user | user + `tid` + `gid` + `scope` + `resource` |
| Accepted by | REST guard, realtime, edge join | **the connector only** |

Verified by a new `verifyMcpAccessToken` in `libs/auth`, never by `verifyLandfallToken`. Two independent mechanisms keep the families apart — a distinct audience *and* a distinct key — so neither a code change nor a key mix-up alone can merge them.

Refresh tokens are opaque, stored only as a hash, **rotated on every use**, with **reuse detection**: replaying a rotated token revokes the whole grant and writes an audit record.

## 6. Per-request enforcement on the transport route

In order, before anything is read:

1. `requireBearerAuth` (SDK) → `401` + `WWW-Authenticate: Bearer resource_metadata="…"` when absent or invalid. This is what clients discover from.
2. `verifyMcpAccessToken` → signature, `aud=landfall-mcp`, expiry, `resource` matches the request path. A mismatch is refused — so a token for organization A cannot be replayed at organization B, nor an org-wide token at an incident-scoped path.
3. Grant lookup → refused if revoked or expired.
4. Organization resolved from the path; **refused if it differs from the grant's tenant**.
5. Active membership re-read under `withTenant` **with an explicit tenant filter**. Not a token claim — this is what makes a departed member lose access immediately.
6. Per-identity throttle.
7. Scope check for the requested capability.

**Refusals are indistinguishable** between an unknown organization and a non-member (FR-011): both are the same `401` with the same body, so the endpoint is not an organization-enumeration oracle.

## 7. Revocation

- The manager, from Landfall: `GET /me/assistants` lists grants (client name, organization, scopes, last used); `DELETE /me/assistants/{grantId}` revokes.
- The client, per RFC 7009: `POST /mcp/revoke`.
- Automatic: refresh-token reuse revokes the grant.

Effective within one access-token lifetime in the worst case, immediately in practice (every request re-checks the grant). SC-012 requires 5 minutes.

## 8. The refusal battery (SC-016 — run against the **live** endpoint, not only CI)

| # | Case | Expected |
|---|---|---|
| 1 | No `Authorization` header | `401` + `WWW-Authenticate`, no data |
| 2 | Expired connector token | `401`, no data |
| 3 | Connector token for organization A used at organization B | `401`, identical to an unknown organization |
| 4 | A **Landfall session token** presented to the connector | `401` — proves SC-010 |
| 5 | `tools/call` with an unknown capability name | tool error, reader never touched |
| 6 | `tools/call` with a state-changing name from the local bridge (`post_finding`, `propose_action`, `approve`) | tool error, no state change |
| 7 | Registration asking for a confidential client / a non-loopback `http` redirect / a `javascript:` redirect / an implicit grant | `400 invalid_client_metadata` each — **and** a loopback redirect registers successfully, which is the positive half of the same check |
| 8 | Request burst from one identity and from one source IP | throttled at both layers, no other tenant's data returned |

## 9. Configuration

| Variable | Default | Notes |
|---|---|---|
| `MCP_GATEWAY_ENABLED` | `false` | The kill switch. Must be `true` on live dev for this feature to exist (FR-040) |
| `MCP_TOKEN_SECRET` | *(none)* | **Required when enabled**; must differ from `AUTH_SESSION_SECRET`. Startup fails if absent or equal |
| `MCP_ACCESS_TOKEN_TTL` | `1800` s | |
| `MCP_REFRESH_TOKEN_TTL` | `30` days | sliding |
| `MCP_DCR_ENABLED` | `true` | |
| `MCP_DCR_MAX_CLIENTS` | `500` | fails closed at the cap |
| `MCP_GATEWAY_RATE_LIMIT` | `60`/min | per identity |
| `MCP_CHATGPT_COMPAT` | `false` | capability aliases; enabled only if live verification shows they are needed (research D14) |
