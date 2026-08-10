# Quickstart: Verifying the Widened Structural Credential Guard

No UI, no route, no deployment to verify — everything here runs as part of the existing unit test
suite.

## 1. Run the widened guard against the current tree

```bash
pnpm nx run core-api:test -- no-env-credentials
```

Confirm all four `describe` blocks pass, including the new pattern.

## 2. Confirm it would have caught issue #290 (SC-001)

```bash
git log --oneline --all | grep -i "084\|290" # locate the 084/issue-290 fix commit
git worktree add /tmp/pre-290-check <commit-immediately-before-the-084-fix>
cp apps/core-api/src/signals/no-env-credentials.spec.ts /tmp/pre-290-check/apps/core-api/src/signals/
cd /tmp/pre-290-check && pnpm nx run core-api:test -- no-env-credentials
```

Confirm the run reports `apps/core-api/src/remediation/remediation.service.ts:64` (or the
equivalent pre-fix line) as a failure. Record this output in the PR description (research.md R5).
Remove the worktree afterward — this is a verification step, not a permanent fixture.

## 3. Confirm the four exemptions stay clean (SC-003)

Re-run against the current tree (step 1) and confirm zero findings reference:
- `apps/core-api/src/object-store/*`
- `apps/core-api/src/integrations/aws-secrets-manager-backend.ts`
- `libs/simulation/*`
- `libs/config/src/*`

## 4. Confirm the other three blocks are untouched (SC-004/FR-008)

Diff the test output's block/assertion count against a pre-story baseline run — SC-002, SC-006,
and SC-021's assertions should be byte-identical in behavior (same pass/fail outcome on the
current tree) before and after this story's change.

## 5. Read the exemption comments (SC-005)

Open `no-env-credentials.spec.ts` and confirm a person unfamiliar with this story can read the
`EXEMPT_PATHS` (or equivalently named) constant and its inline comments and state, without asking
anyone, what "covered" means and why each of the four exemptions is legitimate.
