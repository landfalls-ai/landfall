# Quickstart: A Global, Org-Agnostic Connector Entry Point

**Feature**: 086 | **Date**: 2026-08-10

## 1. Local verification

```bash
pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate

pnpm nx test core-api                # unit: parseResourceUrl/buildResourceUrl widened cases
pnpm nx run core-api:test:integration --testPathPattern=mcp-connector
pnpm nx test web                     # ConnectAssistantPage org-resolution branches
```

New integration cases, in the order they matter:

1. **SC-002 regression gate**: the entire pre-existing 042 describe blocks pass with zero
   assertions changed — the per-org and incident-scoped flows are untouched.
2. **Zero orgs**: a fresh account with no memberships hits the global address → consent screen
   (simulated via the API layer in the integration spec) shows the explicit empty state; no code
   is ever mintable.
3. **Exactly one org**: auto-selected, no picker; the resulting grant's `tenantId` matches; the
   connection then answers `get_manager_brief` identically to a per-org-address connection
   (User Story 1, Acceptance 4).
4. **Several orgs**: `GET /me/organizations` returns 3; the decision endpoint refuses with no
   `slug` in the body; supplying one from that list succeeds; supplying a slug the account is
   NOT an active member of is refused with the byte-identical `authentication_failed` shape.
5. **Pinned session**: a tenant-OIDC session with `tid` set hits the global address → resolved
   directly from the pin, no `body.slug` needed at all, even when a `body.slug` naming a
   *different* org the same person might belong to is also supplied (it is ignored — proves the
   pin outranks the body, not just that the pin works when the body is absent).
6. **FR-008 substitution attempt**: mint a per-org envelope for Org A, POST the decision with
   `body.slug = 'org-b'` — the resulting grant's `tenantId` MUST be Org A's, proving the envelope
   wins over the body outright.
7. **Cross-resource battery (SC-003)**: the full 3×3 matrix from contracts/connector-addresses.md,
   all six off-diagonal cells refused, all three diagonal cells allowed.
8. **Discovery**: `GET /.well-known/oauth-protected-resource/mcp` returns `resource: {base}/mcp`.

### SC-002 confirmation — zero existing assertions changed, one conscious re-lock

The pre-existing `mcp-connector.integration-spec.ts` (042/081 blocks) passes with the entire file
green at 46/46. The one deliberate re-lock — not a behavior regression — is in the SIBLING file
`oauth-clients.store.spec.ts`: `{base}/mcp` moved from its "malformed resource" list to a new,
explicit "parses the GLOBAL resource" case, because that string is precisely what this feature
makes valid on purpose.

### A real hazard found while writing the battery, worth recording

The MCP SDK's own DCR handler (`register.js`, `clientRegistrationHandler`) carries a strict,
IP-keyed rate limit — **20 registrations/hour** — independent of and untouched by this file's own
`drainThrottle()` helper (which only drains the NestJS-level `ThrottlerStorage`). A test file that
registers a fresh OAuth client per `connectClient()`/`mintEnvelope()` call exhausts it once enough
scenarios accumulate in one file — exactly what happened while writing this feature's battery.
Fixed by registering **one** client per describe block and threading it through
(`registerTestClient()` + `TestOAuthProvider`'s new `presetClientInfo` param) — semantically
correct too, since one OAuth *client* legitimately serves many users and many organizations,
mirroring how a real assistant application works. Any future test file exercising many connector
handshakes should do the same rather than rediscovering this.

## 2. What ships live automatically

Merging to `dev` activates the global route wherever `MCP_GATEWAY_ENABLED=true` already is (dev:
on) — no Terraform change, no new secret, no flag flip.

## 3. Live smoke (operator, MCP Inspector)

```bash
npx @modelcontextprotocol/inspector
# connect to https://api-dev.landfalls.ai/mcp → OAuth sign-in (no org picked yet)
# → land on the consent screen → (picker or auto-select, depending on the signed-in account)
# → approve → tools/list → get_manager_brief on whichever org was resolved
```

## 4. What this feature does NOT do

- Submit anything to Anthropic's or any other vendor's connector directory. That is an external,
  non-engineering process — branding, a listing description, a privacy policy and terms-of-service
  URL (neither exists on the site today), and a production-hosting decision (today's live
  environment is `dev`, explicitly documented elsewhere as an interim evaluation environment) —
  all recorded as Out of Scope in spec.md, not silently assumed done.
- Change how anyone signs in. 043/045 are untouched.
