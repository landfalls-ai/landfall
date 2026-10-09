-- 0073_signup_campaign: campaign codes carried through registration
-- (paid-test measurement, 2026-10-06, item M5).
--
-- A visit that arrives from a campaign link carries up to five codes
-- (utm_source, utm_medium, utm_campaign, utm_content, utm_term). The web app
-- sends them with the registration request, core-api validates them again and
-- stores them here, and stamps them on the server-side `signup.completed` and
-- `org.created` analytics events. Server events cannot be dropped by an ad
-- blocker, so this column is what lets a paid click be tied to an account at
-- all.
--
-- Nullable, no default: an account created without campaign codes keeps NULL,
-- and every existing row stays NULL. Adding a nullable column without a default
-- rewrites nothing.
--
-- The CHECK is the database half of the privacy rule "never store anything but
-- the five campaign keys". Prisma cannot express a CHECK, so it lives only
-- here (the lesson from 0070: a CHECK is invisible to `prisma db push`
-- databases and to unit tests, so test it against a `prisma migrate deploy`
-- database). It refuses:
--   * anything that is not a JSON object, and an empty object (store NULL);
--   * any key other than the five;
--   * any value that is not a string of 1 to 64 lowercase letters, digits,
--     dots, dashes or underscores (the same rule the browsers and core-api
--     apply, libs/product-analytics/src/browser-posture.ts).
--
-- users is not tenant-scoped and has no RLS; landfall_app already holds
-- table-level grants on it (0006), which cover a new column.

ALTER TABLE "users" ADD COLUMN "signup_campaign" JSONB;

ALTER TABLE "users" ADD CONSTRAINT "users_signup_campaign_check" CHECK (
  "signup_campaign" IS NULL
  OR (
    jsonb_typeof("signup_campaign") = 'object'
    AND "signup_campaign" <> '{}'::jsonb
    AND ("signup_campaign" - ARRAY['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) = '{}'::jsonb
    AND NOT jsonb_path_exists(
      "signup_campaign",
      '$.* ? (@.type() != "string" || !(@ like_regex "^[a-z0-9._-]{1,64}$"))'
    )
  )
);

COMMENT ON COLUMN "users"."signup_campaign" IS
  'Campaign codes (utm_source, utm_medium, utm_campaign, utm_content, utm_term only) the visit that created this account arrived with. NULL when none. Written once at registration and stamped on the server-side signup.completed and org.created analytics events.';
