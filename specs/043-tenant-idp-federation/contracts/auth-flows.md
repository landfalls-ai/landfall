# Contract: authentication flows

**Feature**: 043 | **Slices**: 3 (web), 4 (CLI + connector) | **Guards**: unauthenticated by design;
every route is rate-limited and fail-closed.

---

## 1. Discovery — which provider does this person use?

### `POST /auth/discover` (unauthenticated, rate-limited 20/min/source)

```ts
export const DiscoverIdpSchema = z.object({ email: z.string().email().max(320) });

export const DiscoverIdpViewSchema = z.object({
  /** 'password' — use the existing email+password form.
   *  'sso'      — redirect to `redirectUrl`. */
  method: z.enum(['password', 'sso']),
  /** Present iff method === 'sso'. Starts a sign-in (§2) for the resolved org. */
  redirectUrl: z.string().url().optional(),
  /** The PROVIDER's display name, e.g. "Okta". NEVER the organization's name or
   *  slug — that would disclose membership to anyone who can guess an email. */
  providerDisplayName: z.string().optional(),
});
```

**Resolution**: normalize the domain → look up a `TenantDomainClaim` with `status: 'verified'` → if found,
and that organization has an `active` provider, and `TENANT_IDP_ENABLED` is on → `method: 'sso'`. Anything
else → `method: 'password'`.

**Disclosure boundary.** The response reveals *that* a domain has SSO and *which product* the IdP is.
That is inherent to any domain-based discovery and is how every comparable product behaves (research
Decision 2). It never reveals the organization's name, slug, membership, or whether the specific email
exists. The response for "no such domain", "domain not verified", and "org has no provider" is
byte-identical.

**No network call.** DNS is not consulted here; the claim table is. Discovery of an unverified domain
cannot be turned into a DNS amplification vector.

---

## 2. Sign-in start

### `GET /o/:slug/auth/sso/start?returnTo=<path>&mode=signin|test|cli[&cliPort=<n>]`

Unauthenticated. Rate-limited 30/min/org.

1. Resolve the organization from `:slug`. Unknown → generic `404`.
2. Load its provider. Not `active` (and `mode !== 'test'`) → generic `404`. **Never** a distinguishing
   error — the caller learns nothing about the org's configuration.
3. Generate `state` (256-bit), `nonce` (256-bit), and a PKCE verifier (S256).
4. **Write the state record to Redis** with `organizationId` — *the isolation anchor*. This happens
   **before** the provider is contacted, and nothing the provider returns can change it (FR-015).
5. Build the authorization URL from `discoveredMetadata` — **no network call** (FR-023).
6. `302` to the provider.

`returnTo` is validated against a same-origin path allow-list (must start with `/`, must not start with
`//`, no scheme, no `..`). Anything else → the default landing path. Open-redirect prevention.

`mode: 'cli'` additionally records `cliCallbackPort`, which must be in `1024..65535` and is only ever used
to build a `http://127.0.0.1:<port>` URL — never a hostname the caller supplies.

> **This is the OLD push mechanism, not yet migrated (see §5's 2026-08-11 note).** §5's own CLI handoff
> (the `password`/native and `personnel`-Keycloak-authenticated path) moved to polling; this tenant-OIDC
> entry point did not. Carries the same Safari failure mode §5 fixed elsewhere. Not yet exercised in
> production (no org has `sso_required` live).

---

## 3. Sign-in callback

### `GET /o/:slug/auth/sso/callback?code=…&state=…`

Unauthenticated. **This is where the isolation invariant is enforced.**

```
 1. Load the state record by `state`. Missing/expired  → refuse (generic).
 2. DELETE it immediately (single-use — FR-016). A replay finds nothing.        [battery case 5]
 3. Cross-check: the `:slug` in the path must resolve to `state.organizationId`.
    Mismatch → refuse + audit.                                                  [battery case 4]
    ── This is a CROSS-CHECK. The state record, not the path, is authoritative.
 4. Load the provider by `state.providerId`; assert it still belongs to that org
    and is still `active` (or `verified` when `state.mode === 'test'`).          [battery case 12]
 5. Exchange `code` at the provider's token endpoint, via the SSRF-guarded fetch,
    with PKCE `code_verifier` from the state record and the client secret read
    from the SecretsBackend.
 6. Validate the ID token with `openid-client`, against THIS provider's JWKS:
      • iss   === provider.issuer            (exact)                            [battery case 9]
      • aud   === provider.clientId          (and azp when present)             [battery case 8]
      • exp / iat / nbf within skew (±60s)
      • nonce === state.nonce                                                    [replay]
      • alg   ∈ the provider's advertised asymmetric algorithms; never `none`,
              never symmetric
      A `kid` miss triggers AT MOST ONE JWKS refetch per provider per 300s.
 7. Resolve the identity — `identity-resolution.md`. The lookup key is
    (state.organizationId, 'tenant_oidc', claims.sub). A bare-subject lookup does
    not exist.                                            [battery cases 1,2,3,10,11]
 8. Require an active membership in state.organizationId, or JIT-provision if the
    org allows it AND the email is verified AND its domain is a verified claim.
 9. Issue the Landfall session (§4), pinned: tid = state.organizationId.
10. Audit the outcome — organization, subject, reason, outcome. Success or refusal.
11. Redirect to state.returnTo (web), or POST to 127.0.0.1:<port> (cli — the OLD
    push mechanism, see the note under §2 and §5's 2026-08-11 note), or render
    the test result (test).
```

**Every refusal returns the same generic response** (FR-029). The specific reason lives only in the audit
record. An attacker probing the callback learns nothing about which check failed.

---

## 4. The Landfall session

The only credential any Landfall interface accepts. HS256, `iss: 'landfall-core'`, signed with
`AUTH_SESSION_SECRET` — unchanged from feature 037 except for three added claims:

```ts
{
  iss: 'landfall-core',
  sub: '<Landfall User.id>',       // ALWAYS the internal id. NEVER an IdP subject.
  email: '<verified email>',
  exp: <now + 1h>,

  // ── added by 043 ──────────────────────────────────────────────────────────
  /** How this person authenticated. Enables `ssoRequired` enforcement (FR-020). */
  amr: 'pwd' | 'tenant_oidc' | 'keycloak',
  /** THE ORGANIZATION PIN. MANDATORY when amr === 'tenant_oidc'; single-valued.
   *  Absent for a native session, which may span every org the person belongs to. */
  tid?: '<organization uuid>',
  /** Organization.sessionGeneration at issue time. Enables revoke-all (FR-044). */
  sgen?: number,
}
```

**The pin assertion**, added to `SessionAuthGuard` and to the realtime gateway's handshake:

```
if (principal.tid) {
  const routeTenant = resolveTenantFromRoute(request);   // from :slug / :incidentId
  if (!routeTenant || routeTenant !== principal.tid) throw new UnauthorizedException();
  if (org.sessionGeneration > (principal.sgen ?? -1))   throw new UnauthorizedException();
}
```

This runs in the **application layer**, before any query, and therefore holds on `dev` where row-level
security is inert. [battery case 7]

`Principal` in `libs/auth/src/token-verifier.ts` gains `issuer: 'native' | 'keycloak' | 'tenant-oidc'`,
`tid?: string`, and `amr?: string`. **`SessionAuthGuard` currently discards `principal.issuer`** when
building `SessionUser` — it must stop doing so; that dropped field is what makes downstream identity
resolution issuer-blind today.

---

## 5. The CLI handoff (slice 4)

Replaces `libs/edge-bridge/src/auth.mjs`'s hard-coded Keycloak flow. The CLI speaks no OIDC to anyone.

> **Superseded 2026-08-11 (feature 105).** The diagram and description below described the ORIGINAL
> mechanism (a loopback listener the browser pushed a session to). That mechanism is gone — see the
> "Why this changed" note after the current diagram for the full history. The one caller of `mint_cli_session`
> in this flow's OWN implementation (`CliHandoffController`) is updated; the SEPARATE `mode: 'cli'` /
> `cliCallbackPort` path in §2/§3 (the tenant-OIDC sign-in start/callback) is **NOT** — it still builds
> `http://127.0.0.1:<port>` and hands the session back the old way, which carries the identical Safari
> failure mode this feature fixed everywhere else. Flagged, not fixed: no organization has `sso_required`
> live yet, so no `landfall login` has actually taken this branch in production. Fixing it means either
> teaching that path to store a poll grant too, or teaching `resolveAuthBranch`'s CLI entry to redirect
> through the SAME `/cli-auth` page §5 now uses regardless of which branch the org is on — a real decision,
> not a mechanical port of this fix, and out of scope for the session that found it.

```
CLI                          browser                   Landfall web        core-api
 │ open ────────────────────► /cli-auth?nonce=<nonce>&org=…
 │                                │
 │                                ├─ not signed in? redirect to sign-in, `returnTo` back
 │                                │  to this exact URL (`safeReturnTo` special-cases
 │                                │  `/cli-auth` as org-agnostic — the org comes from
 │                                │  the session/URL, never from the picker)
 │                                │
 │                                ├─ authenticate via WHICHEVER branch this org uses —
 │                                │  password, tenant OIDC, or (personnel only)
 │                                │  Keycloak. One resolver.
 │                                │
 │                                └─ POST /auth/cli-handoff ──────────────► mint a
 │                                     { port?, orgSlug, nonce }            CLI-audience
 │                                                                          session AND
 │                                                                          STORE a
 │                                                                          redeemable
 │                                                                          grant, keyed
 │                                                                          by nonceHash
 │                                                                          (cli_handoff_
 │                                                                          grants, 5-min
 │                                                                          TTL, single
 │                                                                          use)
 │
 │ poll ── POST /auth/cli-handoff/poll {nonce} ───────────────────────────► redeem the
 │         (unauthenticated — the nonce IS the credential, same trust        grant, mint
 │         model as an OAuth authorization-code exchange; every 1.5s        AGAIN (fresh
 │         until it succeeds or HANDOFF_TIMEOUT_MS, 5 min)                  1h clock),
 │                                                                          delete it
 │ ◄──────────────────────────────────────────────── { accessToken, refreshToken, … }
 │ write ~/.config/landfall/credentials.json (0600)
```

- **Why this changed.** The original design pushed the finished session from the browser to a loopback
  `http.createServer` the CLI bound. That needed three separate patches in one day and was still broken:
  Chrome's Private Network Access policy silently failed the push unless the CORS preflight carried an
  extra header (fixed); Safari refused the push regardless of that header, and neither `127.0.0.1` nor
  `localhost` as the target host fixed it, because the real cause — confirmed live in Safari's own Network
  panel, zero request entry at all for the callback — is that WebKit refuses to even ATTEMPT an `https:`
  page's `fetch()` to any `http:` target, loopback or not. No hostname choice fixes a categorical block.
  Polling moves the CLI's half of the flow to a plain outbound HTTPS request the CLI itself makes —
  server-to-server, no browser involved, so CORS/mixed-content/Private-Network-Access simply do not apply.
- **Why a stored grant, not the minted token itself.** `cli_handoff_grants` stores the CLAIMS needed to
  mint a session (`userId`, `email`, `orgSlug`, `inheritedTid`, `inheritedAmr`) — never a live bearer or
  refresh token at rest. `mintCliSession()` runs again at redemption, mirroring `McpAuthorizationCode`'s
  established shape (feature 042): an intent record, exchanged once, later, rather than a second place a
  live credential could leak from.
- **The original push is KEPT, best-effort.** When the CLI still supplies a `port` (both the push and the
  poll can run from the same `landfall login` invocation), `CliAuthHandoff.tsx` still attempts the local
  push first — near-instant in Chromium/Firefox, where it still works — but its failure is no longer
  fatal; the poll grant already covers every browser regardless. A CLI new enough to poll-only omits
  `port` from the URL entirely, and the page skips the push attempt altogether.
- Single-use enforced by a conditional `UPDATE ... WHERE consumedAt IS NULL` (not a read-then-write), the
  same discipline `McpAuthorizationCode` and `CliRefreshChain` already use — a retried poll (the CLI has
  no way to know a previous request landed) can never redeem the same grant twice.
- A 404 from the poll route means "not yet, or never existed, or already consumed" — indistinguishable on
  purpose (no caller here is entitled to which); the CLI just keeps polling until its own timeout.
- The minted session is the same shape as §4 (same pin, same `amr`), with a CLI audience so it is
  distinguishable in audit.
- **Existing cached Keycloak credentials keep working until they expire.** On expiry the refresh fails and
  the CLI prints an explicit `landfall login` instruction. Never a silent failure (FR-055, US5 §6).
- Daily sweep (`CliHandoffSweepService`, mirrors `McpSweepService`) deletes expired-or-consumed grant rows
  — this table has its OWN `ScheduleModule.forRoot()` import rather than relying on the MCP gateway's
  (which only loads when `MCP_GATEWAY_ENABLED` is set), because this table's owning module is always
  mounted.
- Landed as monorepo PRs #1906–#1912 and `landfalls-ai/landfall-cli` PR #24 (`v0.4.2` → `v0.4.3`).

**The connector (feature 042)** consumes the same resolver at its `authorize()` step. It does not
reimplement any of the above; see `identity-resolution.md`.

---

## 6. Outbound fetch policy

Applies to **every** fetch of an organization-supplied URL — discovery, JWKS, token, userinfo — and
identically to every redirect hop. Injected into `openid-client` via its `customFetch` hook, so it *is*
the library's network layer rather than a parallel one.

| Control | Value |
|---|---|
| Scheme | `https` only. Plain text requires `NODE_ENV !== 'production'` **and** `TENANT_IDP_ALLOW_INSECURE=true`. Both. |
| Refused destinations | loopback, `10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `169.254/16` (**incl. `169.254.169.254`**), `fc00::/7`, `fe80::/10`, `::1`, multicast, reserved, and the IPv4-mapped-IPv6 form of every one of them |
| Refused hostnames | `.local`, `.internal`, `.localhost`, bare single-label names |
| DNS rebinding | resolve once → validate that IP → **connect to that IP** with `Host`/SNI preserved. A name resolving to a mix of permitted and forbidden addresses is refused. |
| Redirects | ≤ 3 hops, every hop re-validated against all of the above |
| Timeouts | 3 s connect · 5 s per request · 10 s for the whole discovery+JWKS sequence |
| Size caps | discovery ≤ 64 KiB · JWKS ≤ 256 KiB · token ≤ 64 KiB. Read is **aborted at** the cap. |
| Content type | `application/json` (or `application/jwk-set+json` for JWKS) |
| Key policy | reject `alg: none`, reject `oct`, reject RSA < 2048, reject > 20 keys. Accept RS/PS/ES 256-512, EdDSA. |
| JWKS cache | per provider; min TTL 300 s, max 24 h; unknown `kid` → ≤ 1 refetch per provider per 300 s |
| Failure | **fail closed** — that org's sign-ins fail generically; issued sessions unaffected; other orgs unaffected |

---

## 7. Error responses

Every unauthenticated route on this contract returns one of exactly these, and nothing more specific:

| Status | Body | When |
|---|---|---|
| `400` | `{ error: 'invalid_request' }` | malformed input |
| `401` | `{ error: 'authentication_failed' }` | **every** authentication refusal, whatever the cause |
| `404` | `{ error: 'not_found' }` | unknown org, inactive provider, org has no provider |
| `429` | `{ error: 'rate_limited', retryAfter }` | throttled |
| `502` | `{ error: 'provider_unavailable' }` | the org's IdP was unreachable |
| `503` | `{ error: 'unavailable' }` | Redis/state store unavailable — **fail closed** |

`401` is deliberately uniform across expired state, replayed state, wrong org, bad signature, wrong
audience, unknown subject, and no membership (FR-029). The audit record distinguishes all of them.
