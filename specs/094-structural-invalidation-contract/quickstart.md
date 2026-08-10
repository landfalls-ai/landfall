# Quickstart: Make the invalidation contract structural

## Prerequisites

- Story #308 (`specs/091-credential-cache-invalidation/`) landed — Check 1 asserts against
  `invalidator?.invalidate(` call sites `IntegrationsService` doesn't have until then.
- Story #291 (`specs/085-credential-guard-widen/`) landed — Check 2 is an additive block on the
  file that story widens; re-read its landed code (not just its planned research.md) before
  writing the assertion, since the exact exempt-list symbol name is its own implementation
  decision (research.md, this feature's contracts/structural-checks.md).

## Proving both checks can actually fail (FR-010) — do this before considering either check done

1. **Check 1**: temporarily comment out the `invalidator?.invalidate(...)` call inside
   `IntegrationsService.removeConnection()`. Run
   `pnpm nx test core-api -- credential-invalidation-contract.spec.ts`. It MUST fail. Restore the
   call; re-run; it MUST pass.
2. **Check 1, derivation canary**: temporarily add a throwaway sixth method to the `ConfigStore`
   interface in `libs/integrations/src/config-store.ts` (e.g. `noop(): Promise<void>;`), without
   adding it to `NOT_CREDENTIAL_RELEVANT`. Run the same test file. The canary assertion
   (`mustInvalidate` no longer equals `['remove', 'save']`) MUST fail, proving the derivation is
   live rather than a hardcoded pass. Revert the throwaway method.
3. **Check 2**: temporarily add an uncommented, undocumented entry to story #291's exempt list.
   Run `pnpm nx test core-api -- no-env-credentials.spec.ts`. The new block's assertion MUST fail.
   Revert.

Record the observed pass/fail transitions in the PR description per FR-010 — a screenshot or
pasted terminal output of each failing run, immediately followed by the reverted, passing run.

## Regression check

- `apps/core-api/src/signals/no-env-credentials.spec.ts`'s pre-existing SC-002/SC-006/SC-013/SC-021
  blocks (story #291's own scope, and the file's original scope before that) continue to pass
  unmodified — this story's addition is a new `describe` block, not an edit to existing ones.
- `apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts` and
  `apps/core-api/src/signals/tenant-credential-resolver.spec.ts` (story #308's own suite) continue
  to pass unmodified.
- No production file changes behavior as a result of this story (FR-009) — a `git diff` restricted
  to `*.spec.ts` files (plus, if story #291's exempt-list symbol needs a name this story references
  by exact match, zero production edits either way) is the acceptance proof.

## Running everything

`pnpm nx test core-api` — both checks run in the standard unit pass (FR-007), no Testcontainers,
no database, no network.
