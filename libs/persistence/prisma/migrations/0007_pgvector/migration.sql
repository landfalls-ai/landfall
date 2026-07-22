-- ===========================================================================
-- Migration 0007: enable pgvector (T091)
-- ---------------------------------------------------------------------------
-- Provisions the `vector` extension so future work can add embedding columns
-- and approximate-nearest-neighbour indexes for the similar-incident search
-- feature (see PRODUCT_PLAN). The `pgvector/pgvector:pg16` image used for
-- local dev / CI ships the extension objects; this migration just registers
-- them in the database.
--
-- Scope is deliberately minimal — the extension ONLY. No `vector` column is
-- added here (nor to prisma/schema.prisma) because Prisma has no native vector
-- type: the embedding columns + `ivfflat`/`hnsw` indexes will be introduced by
-- a dedicated, hand-authored migration when the similar-incident feature lands
-- (and represented in Prisma as `Unsupported("vector(...)")` or via raw SQL).
--
-- Idempotent: `IF NOT EXISTS` makes re-application a no-op.
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS vector;
