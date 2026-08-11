-- Story #213 (task #547) -- per-organization warning window for an on-call
-- handoff that falls DURING an open incident.
--
-- NULLABLE WITH NO DEFAULT, deliberately. NULL is not "unset pending a
-- backfill": it is the valid, expected state meaning "use the platform default"
-- (30 minutes). Writing DEFAULT 30 here would make every existing organization
-- indistinguishable from one that had actively chosen 30, and would freeze
-- today's default into rows forever -- so a later change to the platform default
-- would silently skip every organization that never expressed a preference. The
-- resolution (NULL -> platform default) therefore lives in the reading code, in
-- one place, rather than being scattered across a million rows.
--
-- No RLS policy change: this is a column on `organizations`, which IS the tenant
-- row and is already covered by that table's existing policies. Same shape as
-- 0028_edge_auto_attach.
--
-- No admin endpoint sets this value yet (a named follow-up on story #213); the
-- column lands first so the handoff-warning logic reads a genuinely per-org
-- value from the start rather than a constant it would later have to unpick.

ALTER TABLE "organizations"
  ADD COLUMN "on_call_handoff_warning_minutes" INTEGER;
