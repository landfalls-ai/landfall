-- Feature 031: per-organization human-readable incident number.
--
-- Each incident gets a stable, per-org incremental `number` (rendered as
-- "{org name} {number}", e.g. "Acme 42") so the raw UUID is never shown to a
-- user. `organizations.incident_counter` is the per-org monotonic allocator,
-- atomically incremented (row-locked) inside the incident-create transaction.
-- Both are tenant-isolated: the counter lives on the tenant's own org row, and
-- `number` is unique only within its tenant (@@unique([tenantId, number])).

-- 1) Per-org allocator (last-issued number). Mirrors the other org toggle cols.
ALTER TABLE "organizations"
  ADD COLUMN "incident_counter" INTEGER NOT NULL DEFAULT 0;

-- 2) The per-incident number. Added nullable so existing rows can be backfilled
--    before the NOT NULL + UNIQUE constraints are applied.
ALTER TABLE "incidents" ADD COLUMN "number" INTEGER;

-- 3) Backfill: number every existing incident deterministically, per org, in
--    creation order (oldest = 1), tie-broken by id for stability.
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "tenant_id"
      ORDER BY "created_at" ASC, "id" ASC
    ) AS n
  FROM "incidents"
)
UPDATE "incidents" i
SET "number" = ranked.n
FROM ranked
WHERE i."id" = ranked."id";

-- 4) Seed each org's counter to its current max so new incidents continue the
--    sequence without colliding with backfilled numbers.
UPDATE "organizations" o
SET "incident_counter" = COALESCE(
  (SELECT MAX("number") FROM "incidents" WHERE "tenant_id" = o."id"),
  0
);

-- 5) Now that every row has a number, enforce NOT NULL + per-org uniqueness.
ALTER TABLE "incidents" ALTER COLUMN "number" SET NOT NULL;
CREATE UNIQUE INDEX "incidents_tenant_id_number_key"
  ON "incidents"("tenant_id", "number");
