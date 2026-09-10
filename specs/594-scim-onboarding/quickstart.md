# Quickstart — 594 Self-Service Identity Onboarding

## 1. Build and check

```bash
pnpm install
pnpm nx run persistence:db:generate      # after the 0062 schema change
pnpm nx run-many -t typecheck
pnpm nx run-many -t test
```

## 2. Apply the migration (local only)

```bash
pnpm dev:up
pnpm nx run persistence:db:migrate
```

**Do not run this against the live `dev` database.** `0062_scim_group_role_mappings` is purely
additive (one new table) but is still an unreleased migration — follow the CLAUDE.md rule of a
PR merged to `dev`, never a manual apply against the AWS `dev` environment.

## 3. Give a local org the `scim` entitlement

The `EntitlementsGuard` fix (FR-007) means every route in this feature now genuinely requires the
`scim` entitlement, including in local dev — and, as of this feature, in the live `dev`
environment too: every organization there is on `starter` by default, which does NOT carry `scim`
(`PlansSeedService` seeds `starter` with `featureFlags: {}`; only the `team` plan carries `{ sso:
true, scim: true }`). Move your test org onto `team`:

```bash
# Via psql / a Prisma script against your local DB:
UPDATE subscriptions
SET plan_id = (SELECT id FROM plans WHERE key = 'team'), state = 'active'
WHERE tenant_id = (SELECT id FROM organizations WHERE slug = 'acme');
```

or, equivalently, from `core-api`'s own billing endpoint the web app already uses (owner/
billing_admin only): `POST /o/acme/billing/subscription` with `{ "planKey": "team" }`.

## 4. Enable SCIM from the API (sanity check before touching the UI)

```bash
curl -X POST localhost:3000/o/acme/scim/enable \
  -H "Authorization: Bearer $SESSION"
# → 201 { "token": "…" } — shown once. Copy it now.
```

Calling this again rotates: a fresh token is returned, the previous one is dead as of that call.

An org without the `scim` entitlement now gets:

```json
{ "error": "plan_upgrade_required", "feature": "scim", "message": "SCIM user provisioning is available on a paid plan. Any existing provisioning continues to work; upgrade to change this configuration." }
```

(`402`) — this is the behavior FR-007 adds; before this feature, the same call succeeded regardless
of entitlement.

## 5. Configure a group→role mapping directly (no IdP needed to test)

**Note (senior design review, S8): the group name is addressed via the request body on `PUT` and a
query parameter on `DELETE`, never a raw `:groupName` path segment** — a real directory group name
can contain `/`, `.`, or spaces, which a path segment cannot safely carry.

```bash
curl -X PUT localhost:3000/o/acme/scim/groups \
  -H 'Content-Type: application/json' -H "Authorization: Bearer $SESSION" \
  -d '{"groupName":"platform-admins","roleKey":"admin"}'

curl localhost:3000/o/acme/scim/groups -H "Authorization: Bearer $SESSION"
# → [{ "groupName": "platform-admins", "roleKey": "admin", "updatedAt": "...", "updatedBy": "you@acme.com" }]

# Removing a mapping (query-addressed, not path-addressed):
curl -X DELETE "localhost:3000/o/acme/scim/groups?groupName=platform-admins" \
  -H "Authorization: Bearer $SESSION"
```

## 6. Prove durability (Story 2's actual point)

```bash
# Restart core-api (or kill and re-serve it) between these two calls:
pnpm nx serve core-api    # ctrl-C it after step 5, then re-run it here

curl -X POST localhost:3000/scim/v2/acme/Users \
  -H "Authorization: Bearer $SCIM_TOKEN_FROM_STEP_4" -H 'Content-Type: application/json' \
  -d '{"userName":"new.hire@acme.com","emails":[{"value":"new.hire@acme.com"}],"groups":[{"display":"platform-admins"}]}'
```

The provisioned user must come back with the `admin` role — proving the mapping survived the
restart without the in-memory `Map` it used to live in. Before this feature, the identical sequence
would have provisioned `new.hire@acme.com` into the `responder` default role instead, silently.

## 6a. Prove the M1 regression: an IdP group-sync push cannot demote the mapping

The `POST /Groups` route above is what a real IdP calls to sync its directory. Prove it can no
longer touch the mapping you just set:

```bash
curl -X POST localhost:3000/scim/v2/acme/Groups \
  -H "Authorization: Bearer $SCIM_TOKEN_FROM_STEP_4" -H 'Content-Type: application/json' \
  -d '{"displayName":"platform-admins"}'

curl localhost:3000/o/acme/scim/groups -H "Authorization: Bearer $SESSION"
# → still [{ "groupName": "platform-admins", "roleKey": "admin", ... }] — unchanged. Before the
# senior design review's M1 fix, this push would have silently overwritten the mapping back to
# the naming-convention's result (here, "responder", since "platform-admins" is not itself a
# system role key) — a real privilege demotion for everyone in that group.
```

## 7. Web UI

```bash
pnpm nx serve web
```

Navigate to `Settings → Security`. The new SCIM panel renders below the existing "Single sign-on"
panel (`IdentityProviderSettings`) and above `Domain claims`. Enable SCIM, confirm the token is
shown once, add a group mapping via the panel's table, confirm it round-trips against `GET
/o/:slug/scim/groups`.

## 8. Docs site

```bash
pnpm nx serve docs
```

Navigate to the new identity setup guides under **Get started**. Confirm all four
(Okta/Azure AD-Entra ID/Google Workspace/generic OIDC) render, each names the exact SCIM base URL
format from step 4 and the callback URL format `IdentityProviderSettings.tsx` already computes
(`${origin}/o/${slug}/auth/sso/callback`), and each states its provider-doc verification date.
