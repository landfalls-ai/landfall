# Quickstart: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

Manual verification once implementation is complete, against a local `pnpm dev:up` + `core-api` +
`web` stack (see repo root `README.md` for the standard run commands).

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

## 3. Required rollout step: re-derive already-existing incidents (FR-006)

This is **not optional** — skipping it means the fix is invisible on data that already exists (see
research.md R5). After deploying the code change:

1. For each tenant with trigger-originated incidents created before this deploy, invoke the existing
   `IncidentsService.rebuildIncidentMetrics(slug)` once (no `incidentId` option, so it rebuilds every
   incident in the tenant). This is the same method feature 047's own rebuild path already uses —
   no new endpoint is introduced by this feature; run it via a direct script/console invocation
   against the target environment.
2. Reload Overview for that org; confirm `byStatus` now shows previously-`null`-status
   trigger-originated open incidents under `open` (SC-002), and that the "Total"/"Open" tiles were
   unaffected (they were already correct before the rebuild — this step only fixes the `byStatus`
   breakdown and any future MTTR contribution).
3. On `dev`, this is expected to reproduce the fix for the exact org (`landfall`) issue #1444 was
   filed against.

## 4. Regression check (SC-004 / FR-003 / FR-007)

1. Hand-declare an incident (`+ Declare incident`), confirm its status/severity/MTTR contribution
   is byte-identical to its pre-fix behavior (unaffected — it already has `incident.opened`).
2. Confirm an already-resolved trigger-originated incident's `resolvedAt`/`timeToResolveMs`/
   `open: false` are unchanged (Story 2 Acceptance Scenario 3) — this fix only affects incidents that
   have never received a `status.changed`.
3. Run `pnpm nx test org-metrics` and confirm `libs/org-metrics/test/metrics.spec.ts` (extended with
   `incident.triggered` cases) and `libs/org-metrics/test/rollup.spec.ts` (updated for the new
   `excludedIncidentCount` field) both pass.
4. Run the `apps/core-api` integration suite (Testcontainers — `pnpm nx run-many -t
   test:integration`, or `workflow_dispatch` in CI per this repo's three-tier pipeline) and confirm
   `incident-metrics-projection.integration-spec.ts` (updated for the new field) passes.
