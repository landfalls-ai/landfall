# Quickstart: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

Manual verification once implementation is complete, against a local `pnpm dev:up` + `core-api` +
`web` stack (see repo root `README.md` for the standard run commands).

## 1. Verify the disclosure note (Story 1 / FR-001)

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
2. Confirm the new incident appears in Overview's "Open" count and in "By status" under `open` —
   not silently missing from `byStatus` the way it would before this fix.
3. Resolve the incident (append `status.changed` → a resolved-like status, e.g. via the existing
   `ResolveControl` in the war room — feature `20260817-095429`).
4. Confirm the incident moves from "Open" to "Resolved" in Overview, and — once at least one such
   incident has a real `timeToResolveMs` — MTTR/MTTA no longer read "—" for an org whose incidents
   are exclusively trigger-originated.

## 3. Regression check (SC-004 / FR-003)

1. Hand-declare an incident (`+ Declare incident`), confirm its status/severity/MTTR contribution
   is byte-identical to its pre-fix behavior (unaffected — it already has `incident.opened`).
2. Run `pnpm nx test org-metrics` and confirm the full existing `metrics.spec.ts`/`rollup.spec.ts`
   suites still pass, plus the new `incident.triggered`-only cases added by this feature.
