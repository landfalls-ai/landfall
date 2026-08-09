# Contract: Shadow-Mode Friction-Measurement Method

This is the contract for the document User Story 2 (spec.md) and FR-003/FR-004
require. Like the runbook contract, this describes what the method document
MUST establish; the prose itself is written when the corresponding task is
implemented.

## What the method promises its reader (an operator deciding shadow → on)

- **Where the data lives.** `admission.shadow.would-exclude` structured log
  lines (`apps/core-api/src/vetting/shadow-report.ts`), shipped via the
  existing CloudWatch log collection (feature 039) — the method MUST give a
  concrete Logs Insights query (or equivalent for whatever log backend the
  target environment uses) filtering on `event = "admission.shadow.would-exclude"`
  and the org's `slug`, over the release window being measured.
- **What "zero results" means, and how to tell the two cases apart.** Per
  spec.md's Edge Cases: the method MUST include a cross-check (e.g. incident
  count for the org over the same window) so an operator can distinguish
  "shadow ran and found zero friction" from "shadow never ran for this org"
  (org never in `shadow`/`on` mode for the period, or had no incidents at
  all) — reporting the latter as "zero friction" would be a false green
  signal.
- **How to aggregate.** Per FR-003: sum `count` across matching lines for a
  total would-be-exclusion count; group by `byClass` keys for a per-claim-class
  breakdown; sum each `missing.*` key across lines for "which bar held claims
  back most often." The method MUST state that these are per-boundary
  (`diagnosis`/`chat-reaction`/`edge-timeline`) emissions that can be summed
  across boundaries for an org-wide picture, or read separately if the
  question is boundary-specific (e.g. "is the edge path disproportionately
  affected?").
- **How to connect a finding to an action.** Per FR-004: if a specific
  `missing.*` key dominates for the `incident` kind, the method MUST point
  at the tighten-only per-kind override
  (`PATCH /o/:slug/admission-policy` with `kinds.incident`) as the
  remediation path, and MUST restate the tighten-only ceiling (cannot loosen
  past the shipped default, cannot cross `PRODUCT_FLOOR`) so a reader isn't
  led to expect an override the server will reject with `422`.
- **What "acceptable friction" looks like.** The method does not need to
  hand down a universal numeric threshold (that is a product judgment the
  operator makes per rollout, informed by the numbers) — but it MUST give the
  operator the vocabulary to state one: e.g. "N would-be-exclusions across M
  incidents this release, X% attributable to `missing.corroborators` on
  `incident`-kind claims" is a complete, actionable sentence the method's
  worked example should produce.

## Worked example (required content, not optional)

The method document MUST include one worked example against a small,
reproducible fixture data set (either the existing
`shadow-mode.spec.ts` unit fixtures, reused, or a small new
Testcontainers-seeded set) showing the query, its output, and the resulting
friction sentence — this is what spec.md's SC-003 tests: two different
operators following the method against the same fixture data must arrive at
the same numbers.

## What this method explicitly does NOT cover

- A dashboard, alert, or automated threshold check — this is a manual,
  operator-run method, consistent with this spec's "no production code
  change" boundary (FR-008). If continuous friction monitoring is wanted
  later, that is a follow-up feature, not this one.
- Making the actual shadow → on decision — the method informs it; the
  runbook (`admission-gate-runbook.md`) executes it once made.
