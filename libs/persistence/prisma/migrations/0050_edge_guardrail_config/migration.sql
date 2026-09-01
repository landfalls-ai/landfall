-- Landfall Edge (20260831-105509-landfall-edge, T159): one nullable JSON column
-- on organizations for this tenant's guardrail rule set -- which CLASSES of
-- agent action are refused, or need a named human, while an incident is open.
--
-- Same additive, no-backfill-needed precedent as workflow_config (migration
-- 0043) and admission_policy (0016). NULL means DEFAULT-OFF and never
-- configured, and is deliberately NOT backfilled to an empty-but-present object:
-- an org that never opted in must stay distinguishable from one that configured
-- an empty rule set, and the distribution route answers 404 rather than 403 for
-- a NULL (data-model.md §11's DeclaredIntentService posture).
--
-- Rule targets are validated against a CLOSED server-side enum
-- (GuardrailConfigSchema in libs/contracts) at save time, not here: a check
-- constraint over JSON would be a second, drifting declaration of the same
-- vocabulary, and the one that drifts is the one nobody edits.

ALTER TABLE "organizations" ADD COLUMN "guardrail_config" JSONB;
