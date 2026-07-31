# Quickstart: Tenant IdP Federation (043)

How to run, exercise, and verify this feature locally and on `dev`. Written for the person implementing
it and the person reviewing it afterwards.

---

## 0. What you need to know before touching anything

Three facts shape everything below.

1. **`dev` has no Keycloak.** `deploy/aws/envs/dev` sets `deploy_keycloak = false`. The whole feature
   must work there minus the Landfall-personnel branch. If something you build needs Keycloak to boot,
   it is wrong.
2. **Row-level security is inert on `dev`.** Its `DATABASE_URL` connects as the bootstrap superuser, so
   `withTenant`'s `SET LOCAL app.tenant_id` does nothing. Application-layer checks are the only real
   boundary there. Every isolation test in this feature runs with RLS **off** for that reason.
3. **`envs/prod` has never been applied.** Which is why no organization has ever actually been brokered
   through Keycloak, and why the migration's expected population is zero.

---

## 1. Local setup

```bash
pnpm install
pnpm dev:up                                   # postgres + redis + localstack + keycloak
pnpm nx run persistence:db:generate
pnpm nx run persistence:db:migrate
pnpm nx serve core-api
```

`.env` additions:

```bash
TENANT_IDP_ENABLED=true          # DEFAULT IS false — this is slice 2+ only
TENANT_IDP_ALLOW_INSECURE=false  # http:// discovery. NEVER true outside a local box.
AUTH_SESSION_SECRET=<existing>
REDIS_URL=redis://localhost:6379
# KEYCLOAK_* stay optional. Absent ⇒ no personnel branch. Absent must NOT break boot.
```

---

## 2. A test identity provider, locally

You need a real, conformant OIDC provider to stand in for a customer's. Two options.

**Option A — the Keycloak already in `docker-compose` (recommended).** It is running anyway, and using it
as an *external customer IdP* rather than as Landfall's broker is a nice inversion that proves the point:

```bash
# A SECOND realm, standing in for a customer's Okta. Nothing to do with Landfall's own realm.
docker exec -it landfall-keycloak /opt/keycloak/bin/kcadm.sh config credentials \
  --server http://localhost:8080 --realm master --user admin --password admin
docker exec -it landfall-keycloak /opt/keycloak/bin/kcadm.sh create realms \
  -s realm=acme-corp -s enabled=true
docker exec -it landfall-keycloak /opt/keycloak/bin/kcadm.sh create clients -r acme-corp \
  -s clientId=landfall -s protocol=openid-connect -s publicClient=false \
  -s 'redirectUris=["http://localhost:3000/o/acme/auth/sso/callback"]' \
  -s standardFlowEnabled=true
# Issuer: http://localhost:8080/realms/acme-corp
```

Note the `http://` — you must set `TENANT_IDP_ALLOW_INSECURE=true` locally for this, and the config
guard must refuse to let that flag take effect when `NODE_ENV=production`. Verifying that refusal is
itself a test (T024).

**Option B — two realms, for the isolation battery.** Create `acme-corp` *and* `globex-corp` and, for
the hardest cases, deliberately give a user in each the **same** subject (`kcadm create users -s id=…`)
and the **same** email. That is battery cases 1 and 3. For case 2 (shared issuer), point two Landfall
organizations at the *same* realm.

---

## 3. Walk the happy path

```bash
SLUG=acme; TOKEN=<an admin session token for that org>

# 1. Configure — validates discovery + JWKS through the SSRF-guarded fetch.
curl -X PUT localhost:3000/o/$SLUG/identity-provider \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"displayName":"Acme SSO","issuer":"http://localhost:8080/realms/acme-corp",
       "clientId":"landfall","clientSecret":"<from keycloak>"}'
# → 200, status: "verified". NOT "active".

# 2. Confirm the secret is NOT in the database. This MUST return 0 rows.
psql $DATABASE_URL -c "SELECT * FROM tenant_identity_providers WHERE
  client_secret_ref LIKE '%<the actual secret>%';"
psql $DATABASE_URL -c "\d tenant_identity_providers"   # eyeball: no secret column exists

# 3. Test sign-in — open the returned URL in a browser, authenticate as an acme-corp user.
curl -X POST localhost:3000/o/$SLUG/identity-provider/test -H "authorization: Bearer $TOKEN"

# 4. Activate. Refused (409) if step 3 was not completed BY YOU.
curl -X POST localhost:3000/o/$SLUG/identity-provider/activate -H "authorization: Bearer $TOKEN"

# 5. Sign in as an ordinary member: open
#    http://localhost:3000/o/acme/auth/sso/start?returnTo=/
```

Decode the resulting session and confirm `amr: 'tenant_oidc'` and `tid: '<acme's uuid>'`. If `tid` is
absent, the pin is missing and the isolation invariant is not enforced — stop and fix that first.

---

## 4. Domain claims

```bash
curl -X POST localhost:3000/o/$SLUG/domains -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"domain":"acme.example"}'
# → { recordName: "_landfall-verification.acme.example", recordValue: "<256-bit>" }

# Locally, point the resolver at a stub zone rather than editing real DNS.
curl -X POST localhost:3000/o/$SLUG/domains/acme.example/verify -H "authorization: Bearer $TOKEN"
```

Then check the disclosure boundary — `/auth/discover` must never leak the organization:

```bash
curl -X POST localhost:3000/auth/discover -H 'content-type: application/json' \
  -d '{"email":"someone@acme.example"}'
# → { method: "sso", redirectUrl: "...", providerDisplayName: "Acme SSO" }
#   NO org name. NO slug. NO membership. Compare byte-for-byte against an unknown
#   domain's response for the `method: "password"` case.
```

---

## 5. The isolation battery — the part that matters

```bash
# RLS OFF, deliberately. A pass here means the APPLICATION layer alone holds,
# which is the only thing true on dev.
LANDFALL_TEST_DISABLE_RLS=true \
  pnpm nx run core-api:test:integration --testFile=tenant-isolation.integration-spec.ts
```

Twelve cases (research Decision 13). The six that would pass under a naive implementation, and therefore
the six to read the assertions of first:

| # | Case | Naive failure mode |
|---|---|---|
| 1 | A and B emit the identical `sub` | a lookup keyed on `subject` alone matches the wrong person |
| 2 | A and B share an issuer URL | issuer→org resolution picks whichever row it finds first |
| 3 | A and B assert the identical email | email-based linking attaches to the wrong account |
| 9 | Signed by B's key, claiming A's issuer | JWKS resolved from the token's `iss` instead of the org's config |
| 10 | `sub` equals a Landfall `User.id` | `me.service`'s `User.id === sub` branch — **the live defect** |
| 11 | `sub` equals another org's `keycloak_sub` | the old global unique column |

Every one must produce `401 { error: 'authentication_failed' }` — identical bytes across all twelve — with
the specific reason present only in the audit log.

### The SSRF battery

```bash
pnpm nx run core-api:test:integration --testFile=tenant-idp-ssrf.integration-spec.ts
```

Try these by hand too; each must be refused **before** any connection to the forbidden destination:

```bash
for U in "http://example.com/.well-known/openid-configuration" \
         "https://127.0.0.1/.well-known/openid-configuration" \
         "https://169.254.169.254/latest/meta-data/" \
         "https://[::ffff:169.254.169.254]/" \
         "https://10.0.0.1/" \
         "https://metadata.internal/" \
         "https://redirects-to-metadata.example.com/"; do
  curl -X PUT localhost:3000/o/$SLUG/identity-provider -H "authorization: Bearer $TOKEN" \
    -H 'content-type: application/json' \
    -d "{\"displayName\":\"x\",\"issuer\":\"$U\",\"clientId\":\"c\",\"clientSecret\":\"s\"}"
done
```

Confirm from the application logs that **no outbound connection was attempted** for the blocked ones —
"refused after connecting and reading nothing" is not the same as "refused before connecting", and only
the latter is safe against a metadata endpoint that responds to a bare GET.

---

## 6. The CLI (slice 4)

```bash
rm -f ~/.config/landfall/credentials.json
node libs/edge-bridge/src/cli.mjs login --org acme
# Browser opens the LANDFALL web app — not Keycloak. Authenticate via acme's IdP.
# The token is posted back to the loopback listener.

# Verify: the cached issuer is Landfall's, not any Keycloak realm.
jq .iss ~/.config/landfall/credentials.json   # → "landfall-core"
```

Then confirm the old credential path degrades correctly: hand-write a stale Keycloak-issued
`credentials.json` and check the CLI prints an explicit re-authentication instruction rather than failing
silently.

---

## 7. Deploying to `dev`

```bash
aws ssm put-parameter --name /landfall/dev/TENANT_IDP_ENABLED --value true --type String --overwrite
# TENANT_IDP_ALLOW_INSECURE is NEVER set in any deployed environment.
cd deploy/aws/envs/dev && terraform apply
```

Then, on `dev`, re-run §3 against a **real** external IdP — an Okta developer tenant or an Entra ID free
tenant — because a local Keycloak standing in for a customer does not exercise real-world discovery
quirks (Google's static issuer, Entra's `v2.0` suffix, Okta's org vs. custom authorization servers). This
is the step that catches what local testing cannot.

---

## 8. Rolling back

| Slice | Roll back by |
|---|---|
| 1 | Revert the read path. `user_identities` stays; `keycloak_sub` is still authoritative. |
| 2 | `TENANT_IDP_ENABLED=false`. Configuration becomes unreachable; nothing else changes. |
| 3 | The flag, or set the org's provider to `disabled`. Members fall back to password immediately. |
| 4 | Repoint the CLI. Cached credentials keep working. |
| 5 | Clear `sso_required` on the org. The owner's break-glass path already exists for the emergency case. |
| 6 | **Not reversible.** Gated on the reconciliation query returning 0 and on a `pg_dump` taken first. |

---

## 9. Verification checklist before calling this done

- [ ] `SELECT count(*) FROM users u WHERE NOT EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id=u.id);` → **0**
- [ ] Twelve isolation cases pass **with RLS disabled**
- [ ] SSRF battery refuses every case **before connecting**
- [ ] No column, log line, audit record, or API response anywhere contains a client secret
- [ ] `grep -rn "keycloakSub" apps libs --include="*.ts"` → **0 hits** (after slice 6)
- [ ] `grep -rn "upsertOrgIdentityProvider" apps libs` → **0 hits** (after slice 6)
- [ ] A Keycloak token presented for a non-internal org → **401**
- [ ] `dev` (no Keycloak) runs the whole feature; the personnel branch is cleanly absent, not broken
- [ ] An org that required SSO and then broke its IdP is recoverable by its owner in under 5 minutes
- [ ] Exactly one call site chooses the authentication branch (`resolveAuthBranch`)
