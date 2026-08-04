-- Story #192 (task #231) -- per-organization opt-in for declared investigation
-- intents from an engineer's own machine.
--
-- DEFAULT false is the whole safety story, not a formality. This is the one
-- Landfall surface whose input originates in a member's local shell, so the
-- shipped state for every existing organization -- and every organization
-- created before an admin has read what the feature does -- must be "off".
-- Backfilling anything else would silently arm workplace monitoring for
-- organizations that never asked for it.
--
-- OFF is enforced as a 404, not a 403 (see DeclaredIntentService): an
-- organization that has not opted in cannot distinguish the feature being
-- disabled from the route not existing.
--
-- No RLS policy change: this is a column on `organizations`, which IS the
-- tenant row and is already covered by the table's existing policies.

ALTER TABLE "organizations"
  ADD COLUMN "edge_auto_attach_enabled" BOOLEAN NOT NULL DEFAULT false;
