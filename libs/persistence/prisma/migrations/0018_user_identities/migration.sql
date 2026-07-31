-- Feature 043, slice 1 -- EXPAND half of the expand/contract identity migration.
--
-- `users.keycloak_sub` is one GLOBALLY-unique namespace currently holding four
-- different kinds of subject (`native:<uuid>`, `scim:<uuid>`, a Keycloak
-- subject, and -- once customers configure their own providers -- whatever
-- their IdP emits). A subject is only meaningful WITHIN the issuer that minted
-- it, so global uniqueness on a bare subject string is wrong on its own terms:
-- two customer providers may legitimately emit the same value, and a global
-- constraint would let whichever registered first block or capture the second.
--
-- This migration adds the replacement and backfills it. It DOES NOT touch
-- `users.keycloak_sub` -- that column stays the authority through slices 1-2,
-- reads stop in slice 3, and it is dropped by `0021` in a LATER RELEASE so a
-- rollback of the read flip has somewhere to land. Shipping them together is
-- the classic way an identity migration becomes an outage.

CREATE TYPE "identity_provider_kind" AS ENUM ('native', 'tenant_oidc', 'keycloak', 'scim');

CREATE TABLE "user_identities" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" "identity_provider_kind" NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "tenant_id" UUID,
    "email" CITEXT,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "linked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6),

    CONSTRAINT "user_identities_pkey" PRIMARY KEY ("id")
);

-- Uniqueness on the TRIPLE, never on `subject` alone (INV-1). There is
-- deliberately NO index on `subject` by itself: an index would invite a lookup,
-- and a bare-subject lookup is precisely the defect this table exists to remove.
CREATE UNIQUE INDEX "user_identities_provider_issuer_subject_key"
  ON "user_identities"("provider", "issuer", "subject");
CREATE UNIQUE INDEX "user_identities_tenant_id_provider_subject_key"
  ON "user_identities"("tenant_id", "provider", "subject");
CREATE INDEX "user_identities_user_id_idx"   ON "user_identities"("user_id");
CREATE INDEX "user_identities_tenant_id_idx" ON "user_identities"("tenant_id");

ALTER TABLE "user_identities" ADD CONSTRAINT "user_identities_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_identities" ADD CONSTRAINT "user_identities_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- BACKFILL: exactly one row per existing user, provider derived from the prefix
-- the codebase has been stuffing into `keycloak_sub`.
--
-- `keycloak:legacy` / `scim:legacy` are placeholders for rows whose true issuer
-- is NOT recoverable from the old column. They are functional (the triple is
-- still unique and still resolves) and are rewritten to the real issuer the
-- first time that person authenticates. They are deliberately not guessed at
-- migration time -- a wrong guess would be indistinguishable from a right one.
INSERT INTO "user_identities" ("id", "user_id", "provider", "issuer", "subject", "email", "email_verified", "linked_at")
SELECT gen_random_uuid(),
       u."id",
       CASE WHEN u."keycloak_sub" LIKE 'native:%' THEN 'native'::"identity_provider_kind"
            WHEN u."keycloak_sub" LIKE 'scim:%'   THEN 'scim'::"identity_provider_kind"
            ELSE 'keycloak'::"identity_provider_kind" END,
       CASE WHEN u."keycloak_sub" LIKE 'native:%' THEN 'landfall-core'
            WHEN u."keycloak_sub" LIKE 'scim:%'   THEN 'scim:legacy'
            ELSE 'keycloak:legacy' END,
       u."keycloak_sub",
       u."email",
       u."email_verified",
       u."created_at"
FROM "users" u;

-- Row-level security. Rows with a NULL `tenant_id` (native, keycloak) are not
-- tenant-scoped and are reachable only through the identity resolver, never
-- through a tenant-scoped query.
--
-- NOTE: this is DEFENCE IN DEPTH, not the boundary. `dev` connects as the
-- database superuser, which Postgres exempts from RLS, so on the only live
-- environment this is inert. The isolation battery therefore runs with RLS
-- explicitly DISABLED, and the guarantees it proves are application-layer ones.
ALTER TABLE "user_identities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_identities" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "user_identities"
  USING ("tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid);
