# Quickstart: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

Manual verification once implementation is complete, against a local `pnpm dev:up` + `core-api` +
`web` stack (see repo root `README.md` for the standard run commands), or against deployed `dev`
(`app.landfalls.ai`/`api.landfalls.ai`) per this repo's `use-app-landfalls-ai` operator directive.

**Note (2026-09-10)**: the specific numbers this spec's "Why now" section quotes from `dev` org
`landfall` on 2026-08-26 (`totalIncidents:7`, `openIncidents:7`, `byStatus:{"archived":2}`) will
not reproduce verbatim today — an independent fix (feature `20260904-090804`) already stopped
archived incidents from inflating the Open tile (research.md R6). Take a fresh `GET
/o/landfall/metrics` reading at verification time rather than expecting the original citation to
still match; the qualitative gap (undisclosed filter, `byStatus` missing trigger-originated
incidents) is unaffected.

## 1. Verify the disclosure note (Story 1 / FR-001 / FR-007)

1. Sign in to an org that has run the guided demo at least once (or seed one — see feature 036's own
   quickstart for how the demo incident is created) or has at least one self-monitoring incident.
2. Open the org's Home/Overview tab.
3. Confirm a visible note near the MTTR/MTTA/Open/Resolved/Total tiles states that demo and
   self-monitoring incidents are excluded from these totals.
4. Manually count the org's non-demo, non-self-monitoring incidents on the Incidents tab; confirm it
   matches Overview's "Total".
5. Sign in to (or seed) an org with **zero** demo/self-monitoring incidents. Confirm Overview does
   not misleadingly render the note as if something was filtered from this specific view (per the
   spec's Edge Cases — either omitted, or phrased as a standing policy statement).

## 2. Verify the trigger-originated status fix (Story 2 / FR-002–FR-004)

1. Trigger a real (or simulated, per the trigger simulation harness — `specs/002-trigger-telemetry-
   sim`) alert-originated incident (PagerDuty/Opsgenie/Datadog/CloudWatch/Coralogix) so it goes
   through the trigger gateway path (`incident.triggered` + `severity.proposed`, no
   `incident.opened`).
2. Confirm the new incident appears in Overview's "Open" count **and** in "By status" under `open` —
   not silently missing from `byStatus` the way it would before this fix.
3. Resolve the incident (append `status.changed` → a resolved-like status, e.g. via the existing
   `ResolveControl` in the war room — feature `20260817-095429`). Confirm it moves to "Resolved" and
   `byStatus` reflects the resolved status — this already worked before this fix (research.md R1) and
   must keep working identically.
4. Separately, confirm archiving an incident (any origin) still marks it not-open without a
   `resolvedAt`/contribution to MTTR — this is pre-existing behavior from feature `20260904-090804`,
   unaffected by (and not part of) this fix; it's called out here only so a reviewer doesn't
   mistake it for new behavior this feature introduced.

## 3. Rollout step: already-existing incidents self-heal on the next read (FR-006/M1)

**No manual step required** — this is a behavior change from an earlier draft of this spec, which
named `rebuildIncidentMetrics(slug)` "via a direct script/console invocation" as the rollout
mechanism. The senior design review (M1) found that mechanism doesn't exist in this repo (it's a
NestJS service instance method behind a full DI graph; nothing here stands up a standalone Nest
context to call it from outside a request). The chosen mechanism instead: `getOrgMetrics`'s
existing lazy-backfill path (the same one that already writes a fresh row for a never-folded
incident) now also re-folds and rewrites any row it finds with a persisted `status: null` — the
exact signature a pre-fix row was left in. This means:

1. There is nothing to run after deploying the code change. The first `GET /o/:slug/metrics` (i.e.
   the first Overview load) for any org with a stale `status: null` row self-heals it in place.
2. To verify: reload Overview for an org that had trigger-originated incidents before this deploy;
   confirm `byStatus` now shows previously-`null`-status trigger-originated open incidents under
   `open` (SC-002), and that the "Total"/"Open" tiles were unaffected (they were already correct
   before the fix — this step only fixes the `byStatus` breakdown and any future MTTR contribution).
3. On `dev`, check this for org `landfall` (the exact org issue #1444 was filed against): record a
   `GET /o/landfall/metrics` reading, confirm any `status: null`-shaped incidents are gone from a
   second read — per the note above, do not expect the numbers to match the original 2026-08-26
   citation, since an unrelated fix has already changed the Open/archived split independently.
4. **Do not use `checkIncidentMetrics` as evidence the self-heal worked** — it is structurally blind
   to a fold-logic change: it only compares each row's persisted `lastSeq` against the timeline's
   current max `seq` (feature 047 US3, an out-of-date-projection detector), not the *content* of
   `byStatus`. A row healed by this feature has an unchanged `lastSeq` (no new timeline event
   occurred) — `checkIncidentMetrics` will report it as already up to date whether or not `status`
   was ever actually null. Check `byStatus` on a live `GET /o/:slug/metrics` response directly
   instead.

## 4. Regression check (SC-004 / FR-003 / FR-007)

1. Hand-declare an incident (`+ Declare incident`), confirm its status/severity/MTTR contribution
   is byte-identical to its pre-fix behavior (unaffected — it already has `incident.opened`).
2. Confirm an already-resolved trigger-originated incident's `resolvedAt`/`timeToResolveMs`/
   `open: false` are unchanged (Story 2 Acceptance Scenario 3) — this fix only affects incidents that
   have never received a `status.changed`.
3. Run `pnpm nx test org-metrics` and confirm `libs/org-metrics/test/metrics.spec.ts` (extended with
   `incident.triggered` cases, alongside the pre-existing, unaffected `20260904-090804` archived
   test) and `libs/org-metrics/test/rollup.spec.ts` (updated for the new `excludedIncidentCount`
   field) both pass.
4. Run the `apps/core-api` integration suite (Testcontainers — `pnpm nx run-many -t
   test:integration`, or `workflow_dispatch` in CI per this repo's three-tier pipeline; run one
   integration test file at a time locally per the `integration-tests-local-caveats` operator note)
   and confirm `incident-metrics-projection.integration-spec.ts` (updated for the new field) passes.
