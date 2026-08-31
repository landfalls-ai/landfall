# Contract: Admission Gate Rollout/Rollback Runbook

This is the contract for the document User Story 3 (spec.md) and FR-005/FR-006
require. It describes what the runbook MUST contain and promise — the actual
prose is written when this spec's corresponding task is implemented (this
file is the spec for that document, not the document itself, mirroring
`specs/050-extract-cli-homebrew/contracts/homebrew-formula.md`'s convention).

## What the runbook promises its reader (an operator)

- **Precondition check, first.** Before any per-org step: confirm
  `ADMISSION_GATE_ENABLED` (the product-level kill switch,
  `libs/config/src/config.schema.ts`) is `true` in the target environment.
  The runbook MUST state plainly that this switch is authoritative over every
  org's own setting — an org set to `on` while the product switch is `false`
  is still fully off (`AdmissionGateService.effectiveGate`'s `off` short
  circuit). This is what spec.md's US3 acceptance scenario 3 tests for.
- **Enable shadow for one org.** The exact `PATCH /o/:slug/admission-policy`
  request body (`{"mode": "shadow"}`) via the shipped
  `AdmissionPolicyConfig.tsx` admin UI, and the exact `GET` response field
  (`mode: "shadow"`) that confirms it took effect. MUST state explicitly that
  this step changes **no** agent-visible or room-feed behavior — only shadow
  logging turns on.
- **Read the friction data.** A pointer to
  `contracts/friction-measurement-method.md` (US2) — the runbook does not
  re-derive the method, it references it, so the two documents cannot drift.
- **Move to `on`.** The same `PATCH` with `{"mode": "on"}`, and what changes
  the moment it takes effect: claims that have crossed their bar (evaluated
  against the *stored* `enabledAt` grandfathering timestamp, per
  `admission-gate.service.ts`) become excluded from agent context if they
  have not; claims staged before `enabledAt` remain grandfathered admitted.
  The runbook MUST state this grandfathering behavior correctly — a common
  wrong assumption to guard against is "turning the gate on retroactively
  excludes everything staged before it was ever considered."
- **Roll back.** The same `PATCH` with `{"mode": "shadow"}` or
  `{"mode": "off"}`, and — this is the one fact spec.md calls out by name
  (US3 acceptance scenario 2) — an explicit statement that admission is
  **sticky**: a claim already admitted under `on` is NOT retroactively
  un-admitted by moving back to `shadow` or `off` (per `claims.ts`'s own
  documented invariant, "ADMISSION IS STICKY"). The runbook MUST NOT imply
  rollback "undoes" any content decision already made.
- **Per-kind tuning, if friction analysis calls for it.** A pointer to the
  tighten-only override (`PATCH /o/:slug/admission-policy` with a `kinds`
  payload) and an explicit statement of its ceiling: it can move a kind's bar
  toward — or exactly to — the shipped default from a looser value, or
  tighten past the default, but a `PATCH` that would cross
  `PRODUCT_FLOOR` (`libs/vetting/src/kinds.ts`) is rejected with `422` and a
  named violation reason. The runbook MUST NOT promise a floor-crossing
  change will succeed.

## What the runbook explicitly does NOT cover

- Any new admin API, database migration, or code change — every documented
  step uses an interface that exists today (FR-006). If a step in a draft of
  this runbook requires something that doesn't exist yet, that is a sign the
  draft has scope-crept past this spec and the step should be cut, not
  implemented ad hoc.
- The actual decision of *which* organization to roll out to first, or *when*
  — that remains an operator judgment call the runbook supports, not one it
  makes.

## Verification

Per spec.md SC-001: a reviewer unfamiliar with the admission-gate code
follows this runbook against a scratch organization and completes
`off → shadow → on → shadow` in under 15 minutes using only the document.
