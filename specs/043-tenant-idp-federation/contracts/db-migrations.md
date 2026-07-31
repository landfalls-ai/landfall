# Contract: database migrations (expand/contract)

**Feature**: 043 | **Governing rule**: at no point may either the old column or the new table be the
**sole** authority while the other is stale. That is what guarantees FR-048 — nobody is locked out at any
step, and every step before the last is reversible.

---

## The sequence

| Migration | Slice | Release | Reversible |
|---|---|---|---|
| `0018_user_identities` | 1 | N | Yes — drop the table |
| `0019_tenant_identity_providers` | 2 | N | Yes |
| `0020_org_sso_policy` | 5 | N | Yes |
| `0021_drop_keycloak_broker` | 6 | **N+1** | **No — forward-only** |

`0021` is deliberately in a **later release** than the read-flip (slice 3). If slice 3 has to be rolled
back, `users.keycloak_sub` is still there to roll back *to*. Shipping them together would make the read
flip irreversible, which is the classic way an identity migration becomes an outage.

---

## `0018_user_identities` — expand

```sql
CREATE TYPE identity_provider_kind AS ENUM ('native', 'tenant_oidc', 'keycloak', 'scim');

CREATE TABLE user_identities (
  id             uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider       identity_provider_kind NOT NULL,
  issuer         text NOT NULL,
  subject        text NOT NULL,
  tenant_id      uuid REFERENCES organizations(id),
  email          citext,
  email_verified boolean NOT NULL DEFAULT false,
  linked_at      timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz
);

-- Uniqueness on the TRIPLE, never on `subject` alone (INV-1).
CREATE UNIQUE INDEX user_identities_provider_issuer_subject_key
  ON user_identities (provider, issuer, subject);
CREATE UNIQUE INDEX user_identities_tenant_provider_subject_key
  ON user_identities (tenant_id, provider, subject) WHERE tenant_id IS NOT NULL;
CREATE INDEX user_identities_user_id_idx   ON user_identities (user_id);
CREATE INDEX user_identities_tenant_id_idx ON user_identities (tenant_id);

-- BACKFILL: exactly one row per existing user, provider derived from the prefix
-- the codebase has been stuffing into `keycloak_sub`.
INSERT INTO user_identities (id, user_id, provider, issuer, subject, email, email_verified, linked_at)
SELECT gen_random_uuid(), u.id,
       CASE WHEN u.keycloak_sub LIKE 'native:%' THEN 'native'::identity_provider_kind
            WHEN u.keycloak_sub LIKE 'scim:%'   THEN 'scim'::identity_provider_kind
            ELSE 'keycloak'::identity_provider_kind END,
       CASE WHEN u.keycloak_sub LIKE 'native:%' THEN 'landfall-core'
            WHEN u.keycloak_sub LIKE 'scim:%'   THEN 'scim:legacy'
            ELSE 'keycloak:legacy' END,
       u.keycloak_sub, u.email, u.email_verified, u.created_at
FROM users u;

ALTER TABLE user_identities ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_identities_tenant_isolation ON user_identities
  USING (tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true)::uuid);
```

**Post-conditions, asserted by `identity-migration.integration-spec.ts` (T012):**

```sql
-- 1. Every user has exactly one identity. MUST be 0.
SELECT count(*) FROM users u
 WHERE (SELECT count(*) FROM user_identities i WHERE i.user_id = u.id) <> 1;

-- 2. No NULL or empty subject. MUST be 0.
SELECT count(*) FROM user_identities WHERE subject IS NULL OR subject = '';

-- 3. The backfill introduced no collisions — guaranteed by the unique index,
--    but asserted so a FAILED migration is distinguishable from a SKIPPED one.
SELECT count(*) FROM (
  SELECT provider, issuer, subject FROM user_identities
  GROUP BY 1,2,3 HAVING count(*) > 1) x;
```

`issuer` values `keycloak:legacy` / `scim:legacy` are placeholders for rows whose true issuer is not
recoverable from the old column. They are functional (the triple is still unique and still resolves) and
are rewritten to the real issuer the first time that person authenticates. They are deliberately *not*
guessed at migration time.

**`users.keycloak_sub` is untouched by `0018`.** It remains the authority through slices 1–2.

---

## `0019_tenant_identity_providers`

Creates `tenant_identity_providers` (+ `tenant_idp_status` enum) and `tenant_domain_claims`
(+ `domain_claim_status` enum), both with RLS policies on `tenant_id` matching the existing pattern.

```sql
CREATE UNIQUE INDEX tenant_identity_providers_tenant_key ON tenant_identity_providers (tenant_id);
CREATE UNIQUE INDEX tenant_domain_claims_domain_key      ON tenant_domain_claims (domain);
```

The second is a **security control**: one domain, one organization, globally (FR-012).

**No data is migrated from `organizations.sso_config`.** Per research Decision 9 the population is
empty in every environment that exists, *and* the stored client secret must not be copied into the new
model — it must be re-entered by the admin so it lands in the secret store rather than a column. The
migration deliberately leaves `sso_config` in place and unread; slice 6 drops it.

---

## `0020_org_sso_policy`

```sql
ALTER TABLE organizations
  ADD COLUMN sso_required             boolean NOT NULL DEFAULT false,
  ADD COLUMN jit_provisioning_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN default_role_id          uuid REFERENCES roles(id),
  ADD COLUMN is_internal              boolean NOT NULL DEFAULT false,
  ADD COLUMN session_generation       integer NOT NULL DEFAULT 0;
```

Every default is the safe one: no org requires SSO, no org JIT-provisions, no org is internal. `is_internal`
is set by an operator via a documented SQL statement or a Terraform-managed seed — never by an API, and
never by an org admin. Setting it wrongly would hand a customer the personnel branch.

---

## `0021_drop_keycloak_broker` — contract, release N+1

**Gate — this query MUST return 0 before the migration is applied:**

```sql
SELECT count(*) FROM users u
 WHERE NOT EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id);
```

```sql
ALTER TABLE organizations
  DROP COLUMN keycloak_org_id,   -- the brokering identifier. Never read, anywhere, today.
  DROP COLUMN sso_config,        -- write-only, and held a client secret in PLAINTEXT.
  DROP COLUMN sso_enabled;       -- superseded by tenant_identity_providers.status

ALTER TABLE users DROP COLUMN keycloak_sub;
```

**Forward-only.** The pre-flight gate, plus one full release of the read flip soaking in production, is
what makes that acceptable. A `pg_dump` of `users` and `organizations` is taken immediately before, and
the runbook step recording it is a task (T072), not a convention.

---

## Code that must change alongside

| Migration | Code |
|---|---|
| `0018` | `libs/testing/src/factories.ts` (`keycloakSub: 'kc-…'` → build a `UserIdentity`); dual-write in `auth.service.ts`, `invitations.service.ts`, `scim.service.ts` |
| `0018` | **`me.service.ts:findUser` — remove the `User.id === sub` branch.** This is the impersonation fix and it belongs in the *first* slice, before any customer IdP can exist. |
| `0019` | `libs/contracts/src/dto/tenant-idp.ts` (new) |
| `0020` | `session-issuer.service.ts` (stamp `sgen`), `session-auth.guard.ts` (assert it) |
| `0021` | Delete `apps/core-api/src/sso/keycloak-admin.service.ts`; delete `SetSsoConfig`/`SsoConfigView` from `libs/contracts/src/dto/organizations.ts`; remove every `keycloakSub` reference (13 sites across 7 files as of 2026-08-01) |
