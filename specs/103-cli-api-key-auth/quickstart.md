# Quickstart / Manual Verification

## 1. Regression fix — `landfall login` works again

```bash
# Against a deployment with TENANT_IDP_ENABLED unset (the default):
landfall logout
landfall login --save
# → browser opens /cli-auth?port=...&nonce=...
# → sign in with the org's native password
# → CLI reports success; credentials.json is written
landfall instance   # sanity: confirms which instance is cached
```
Directly: `curl -X POST {api}/auth/cli-handoff -d '{"port":1,"orgSlug":null}'` should return `400`
(bad port) or a real validation error — **never** the Express/Nest `404 Cannot POST` this feature
started from, on a deployment with `TENANT_IDP_ENABLED` unset.

## 2. Mint and use an API key (no browser)

```bash
# In the web app: Profile → API keys → "New key" → name it → copy the shown value ONCE.
curl -H "Authorization: Bearer lf_key_..." https://api.landfalls.ai/o/acme/incidents
# → succeeds, attributed to the key's owning user, with no browser/session involved.
```

## 3. Revoke

```bash
# Web app: Profile → API keys → revoke the key just created.
curl -H "Authorization: Bearer lf_key_..." https://api.landfalls.ai/o/acme/incidents
# → 401, same shape as a request with no Authorization header at all.
```

## 4. IdP-connected org sign-in (Story 4)

On an organization with a tenant IdP connected (043): `landfall login` opens the browser, which
redirects through that organization's own IdP rather than a Landfall password form; the CLI still
ends up with a working, org-pinned credential — no CLI-visible difference from the no-IdP case.

## 5. Sign-in page redesign (Story 5)

Load the sign-in page in a browser: confirm Beacon + the storm-to-shore animation render above a
clean form with a voyage-themed line. Toggle OS-level "reduce motion" and confirm the form remains
fully usable and the animation respects it. Resize to a small viewport and confirm the form is
never pushed off-screen.

## Regression gates (must stay green, unmodified assertions)

- `apps/core-api/test/integration/mcp-connector.integration-spec.ts` (042/086) — untouched.
- Any existing `tenant-idp`/`org-signin` unit specs — untouched, since the federation-gated routes
  keep their exact current behavior.
- `apps/web` existing `LoginForm`/`CliAuthHandoff` component tests — behavior unchanged (Story 5
  is visual-only, FR-019).
