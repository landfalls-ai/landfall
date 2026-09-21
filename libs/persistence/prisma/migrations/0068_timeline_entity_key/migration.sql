-- 0068_timeline_entity_key — specs/20260921-112107-widget-resource-identity
-- (data-model.md §3, research.md R3).
--
-- One partial expression index so the resource page can answer "every
-- incident whose widgets / trigger named this entity" with a bounded number
-- of indexed reads instead of scanning N timelines. The read side uses the
-- IDENTICAL `payload->>'entityKey'` expression through `$queryRaw` so the
-- planner can match it. No table change; RLS unchanged. No CONCURRENTLY:
-- Prisma migrations run inside a transaction.

CREATE INDEX IF NOT EXISTS timeline_events_entity_key ON timeline_events (tenant_id, type, (payload->>'entityKey'), occurred_at DESC) WHERE (payload->>'entityKey') IS NOT NULL;
