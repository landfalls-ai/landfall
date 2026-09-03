-- Feature 20260903-101046 (shared-context governance): the governance defaults.
--
-- TWO CHANGES, ONE MIGRATION, both on `organizations` (data-model.md §6,
-- research.md R7/R8). Everything else in the feature — the governance view,
-- the pull record, vote reasons, stated confidence — is either a pure fold over
-- the existing `timeline_events` table (`projectGovernance()` in
-- @landfall/vetting) or a new EVENT TYPE on it. No table was needed.
--
-- 1. `retraction_delivery_mode` — how a retraction of an item an agent has
--    already pulled is delivered (FR-021): 'urgency-routing' |
--    'always-interrupt' | 'next-interaction'. Additive and NULLABLE, following
--    the single-value-settings-are-scalar-columns convention (0016's
--    `admission_policy` is the JSONB precedent for a STRUCTURED setting; this
--    one is a single enum-string, so a scalar column). NULL means "never
--    configured" and resolves to the default, 'urgency-routing', through
--    `resolveRetractionDeliveryMode()` in @landfall/contracts. It is
--    deliberately NOT backfilled, so an organization that never chose stays
--    distinguishable from one that chose the value the default happens to be.
--
-- 2. THE ADMISSION GATE BECOMES ENFORCING FOR EVERY ORGANIZATION.
--
--    OPERATOR DECISION, 2026-09-03: the staging boundary (feature 034) is no
--    longer opt-in. Every organization's `admission_policy` is set to
--    `mode: 'on'`, INCLUDING rows an admin had explicitly set to `off` (and
--    rows in `shadow`). This is a deliberate override of a stored tenant choice,
--    not an oversight: 0016's "nothing about an existing tenant's behavior
--    changes until an admin opts in" was the posture for a new gate, and the
--    operator has decided the gate is now the product's baseline. An admin can
--    still turn it back to `shadow`/`off` afterwards through the shipped
--    admission-policy route; what changes is the starting point, not the
--    control. The application-side half — `resolveGateMode(null)` returning
--    'on' and org creation seeding `{mode:'on', enabledAt}` — lands in the same
--    feature, so a NULL row can never mean "off" again.
--
--    WHY `enabledAt` IS STAMPED, AND STAMPED NOW: grandfathering. A claim staged
--    BEFORE the gate was enabled is admitted with trigger `grandfathered`
--    (`libs/vetting/src/claims.ts:271`, `:291-294`) — the fold compares the
--    claim's staging time against `enabledAt` (surfaced as `gateEnabledAt`
--    through `admission-gate.service.ts`). Without a timestamp NOTHING is
--    grandfathered, and every claim already sitting in an open incident's
--    feed on the day of this migration would silently fall back into staging.
--    So every row that was NOT already enforcing gets `enabledAt = now()` at
--    migration time, in the same ISO-8601 UTC shape the admin route writes
--    (`new Date().toISOString()`), which is what the fold parses. A row that
--    was ALREADY `on` (explicit `mode: 'on'`, or the legacy `enabled: true`
--    with no mode) KEEPS its existing `enabledAt`: moving that tenant's
--    grandfathering line forward to the migration time would silently admit
--    every claim the gate had been holding between their opt-in and today,
--    which is the one thing a migration about the gate must never do. Rows in
--    `off` or `shadow` were holding nothing, so for them "when the gate last
--    became enforcing" is now.
--
--    `enabled` is written `true` alongside `mode: 'on'`, exactly as the admin
--    route does (`enabled: mode === 'on'`), so anything still reading the
--    legacy boolean agrees with the mode.
--
--    `kinds` — the per-engagement-kind policy overrides — are PRESERVED. The
--    `||` operator merges the written keys into the existing object (or into
--    `{}` for a NULL row), so a tightened bar an admin configured survives.

ALTER TABLE "organizations" ADD COLUMN "retraction_delivery_mode" TEXT;

UPDATE "organizations"
SET "admission_policy" = COALESCE("admission_policy", '{}'::jsonb)
  || jsonb_build_object(
       'mode', 'on',
       'enabled', true,
       'enabledAt', COALESCE(
         CASE
           WHEN "admission_policy" ->> 'mode' = 'on'
             OR ("admission_policy" ->> 'mode' IS NULL AND ("admission_policy" ->> 'enabled') = 'true')
           THEN "admission_policy" ->> 'enabledAt'
         END,
         to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
       )
     );
