# Quickstart — Org-First Sign-In

## 0. Prerequisites

```bash
pnpm install
pnpm nx run persistence:db:generate
pnpm dev:up                 # postgres + redis (+ keycloak, for §3)
pnpm nx serve core-api      # :3001
pnpm nx serve web           # :5173
```

No migration is required by this feature. If `pnpm nx run persistence:db:migrate` wants to apply
something, it belongs to another feature.

---

## 1. The lookup, and the property that matters most

```bash
# a plain password organization
curl -s localhost:3001/o/acme/auth/methods
# {"methods":[{"kind":"password"}]}

# a slug that does not exist — compare them byte for byte
diff <(curl -s localhost:3001/o/acme/auth/methods) \
     <(curl -s localhost:3001/o/definitely-not-an-org-9f2c/auth/methods) && echo IDENTICAL
```

`IDENTICAL` is the acceptance check for SC-011's body half. The work half (identical query count and
order) is asserted in `apps/core-api/src/tenant-idp/org-signin.service.spec.ts`, which records the
Prisma call trace for both and compares it — see research D4 for why that is the assertable form of
"no timing signal" and what it does and does not prove.

---

## 2. The three branches, from one starting URL

Open `http://localhost:5173/` signed out. You get the org picker — a slug field, a recall list if
you have one, "create an organization", and "I have an invitation".

| Set up | Type this slug | Expect |
|---|---|---|
| nothing | `acme` | the email + password form |
| `UPDATE organizations SET sso_required = true WHERE slug='acme';` + an `active` provider, `TENANT_IDP_ENABLED=true` | `acme` | a redirect to the provider, and **no password field anywhere in the DOM** |
| `UPDATE organizations SET is_internal = true WHERE slug='landfall';` | `landfall` | a redirect to Keycloak |
| that, with `KEYCLOAK_URL=` (empty) | `landfall` | "Sign-in is unavailable for this organization. Contact support." — **no password affordance, no recovery link** (FR-006) |

The last row is the one to check carefully. `core-api`'s log will carry the resolver's
`operatorError`, and an `auth.branch_unavailable` audit entry will exist. Neither reaches the
browser.

---

## 3. The Keycloak round trip (FR-022 / SC-006 — the defect this feature closes)

Locally:

```bash
KEYCLOAK_URL=http://localhost:8080 KEYCLOAK_REALM=landfall pnpm nx serve core-api
```

```sql
UPDATE organizations SET is_internal = true WHERE slug = 'landfall';
-- and the person must already have a keycloak identity row:
--   user_identities(provider='keycloak', issuer='http://localhost:8080/realms/landfall', subject=<kc sub>)
```

Then sign in as `landfall` from the picker. The browser should visit
`/o/landfall/auth/keycloak/start` → Keycloak's login page → `/o/landfall/auth/keycloak/callback` →
`/auth/sso/complete?token=…` → the org dashboard.

**There is no JIT provisioning on this branch.** A Keycloak subject with no `user_identities` row is
refused with the uniform `401 {"error":"authentication_failed"}`. Link the identity by hand (or via
an existing account) before expecting a sign-in to work — the alternative would be letting an IdP
assertion mint Landfall staff.

**Then check the point of the whole exercise**: with `landfall` internal, `POST /auth/login` with
`orgSlug: 'landfall'` must be refused even with the *correct* password, because the resolver offers
that organization no password branch. That is SC-006's "disabling the password branch changes
nothing about whether sign-in succeeds".

---

## 4. A valid session never sees the picker (FR-023 / SC-007)

1. Sign in to `acme`. You land on its dashboard.
2. Navigate to `http://localhost:5173/` again.
3. You should land straight back on `acme` — **no picker, no credential prompt, no interaction.**

Now prove it is the session doing that, not browser storage:

```js
// devtools console — remove the recall list entirely, then reload
localStorage.removeItem('landfall.recentOrgs');
```

You must still land on `acme`. If removing the list changes where you land, FR-023 is violated: the
destination came from storage.

Conversely, corrupt the session and reload — you must get the **picker**, not an error page (FR-026,
SC-015):

```js
localStorage.setItem('landfall.accessToken', 'not-a-jwt');
```

---

## 5. Sign out, and the recall list (FR-024 / SC-013)

Sign out from the dashboard. You land on the picker, and `acme` is offered as a one-click choice
showing its display name. Then check what is actually stored (SC-008):

```js
JSON.parse(localStorage.getItem('landfall.recentOrgs'));
// [ { slug: 'acme', displayName: 'Acme', lastUsedAt: '2026-08-02T…' } ]
```

Exactly three keys. **No email, no user id, no organization id, no token.** The `displayName` came
from `GET /me` on an authenticated session — never from §1, which returns no name at all.

Bounds (SC-012):

```js
// 6 organizations in, only the newest 5 survive; an entry older than 90 days is gone on read.
```

Removing an entry from the picker's list must leave nothing behind — reload and confirm; if it was
the only entry, the `landfall.recentOrgs` key itself is gone.

**Staleness (SC-009):** with `acme` in the list, turn on its SSO requirement in the database, then
select it from the recall list. You must get the redirect, not a password form: selection triggers a
fresh `GET /o/acme/auth/methods` every time (FR-005/FR-014).

---

## 6. Switching organization ≠ signing out (FR-025 / SC-014)

Belong to `acme` and `globex`, both password-branch. Sign in to `acme`, then use "Switch
organization" and pick `globex`. You get a **new** session pinned to `globex`.

Then check the invariant with the *old* token:

```bash
# an acme-pinned session must not touch globex, whatever it asks for
curl -s -o /dev/null -w '%{http_code}\n' \
  -H "Authorization: Bearer $ACME_TOKEN" localhost:3001/o/globex/incidents
# 401
```

And a switch into an organization whose branch is not password (SSO-required, or internal) must
return `{"accessToken":null,"startUrl":…}` and send the browser through that branch — never a
re-mint.

---

## 7. Tests

```bash
pnpm nx run-many -t typecheck --skip-nx-cache     # 35 projects; includes test files
pnpm nx run-many -t test --skip-nx-cache
```

Specific to this feature:

```bash
pnpm exec jest --config apps/core-api/jest.config.ts org-signin keycloak-auth org-pinned-login
pnpm exec jest --config apps/web/jest.config.ts orgRecall OrgAuthGate
```

---

## 8. What a human still has to do (not done by this feature)

1. **Exercise the Keycloak round trip on `dev`.** The realm, issuer and JWKS are verified live, but
   no browser has ever completed the flow. Everything else here is unit-asserted; this one needs a
   browser and a real Keycloak. This is the only part of SC-006 that code cannot close.
2. **Decide whether `landfall` stays `is_internal = true` on `dev`.** The moment it does *and* this
   ships, password sign-in for that organization stops working through the org-first path by design
   — that is the fix, and it is also a lockout if step 1 has not been done first. **Do step 1 before
   relying on step 2.**
3. **Revisit FR-006 before the first customer organization sets `sso_required = true`.** The spec
   states the trigger precisely. Until then "operator intervention" means the operator helping
   themselves; after it, the operator is a single point of failure during someone else's outage.
4. **Reconcile 043's FR-043/SC-009** with this feature's FR-006, in one direction or the other. The
   amendment branch `fix/043-breakglass-amendment` exists for this.
