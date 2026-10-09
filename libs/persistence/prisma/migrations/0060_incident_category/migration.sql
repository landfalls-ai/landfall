-- 0060_incident_category — specs/639-incident-classification (epic #639).
--
-- Two additive columns on the existing `incidents` table: `category` (an
-- open, nullable text projection of the incident's "color" — security/
-- infra/app today, extensible without a migration, exactly like the
-- existing `status`/`severity`/`title` columns) and `category_confirmed`
-- (false while `category` reflects only an unreviewed system suggestion,
-- true once a human has confirmed or overridden it).
--
-- No backfill, no data migration: every pre-existing row gets
-- `category = NULL, category_confirmed = false` for free, satisfying FR-012
-- ("MUST NOT retroactively classify existing incidents").

ALTER TABLE "incidents"
  ADD COLUMN "category" TEXT,
  ADD COLUMN "category_confirmed" BOOLEAN NOT NULL DEFAULT false;
