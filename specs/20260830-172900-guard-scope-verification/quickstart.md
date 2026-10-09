# Quickstart: Validating the Claim-Verification Scope Guard

This feature has no UI and no new API surface — validation is entirely through automated tests plus
one manual sanity check against a real incident.

## 1. Run the new/extended unit suite

```bash
pnpm nx test core-api --testPathPattern=verification.service.spec.ts
```

Expect (post-implementation):
- An out-of-scope `descriptorRef` (org has the source connected, but the incident's own scope does
  not include the resource) is refused with a `failed` outcome and an out-of-scope-labeled detail —
  and the mock provider port's `query` is asserted to have NEVER been called.
- An in-scope canonical `descriptorRef` behaves byte-identically to pre-feature behavior (same
  outcome, same detail, provider called with the same arguments).
- A source with no connection still produces the existing `not-configured` outcome, unchanged.
- An incident with no computed scope (empty/absent capabilities) refuses (fail-closed), not allows.

## 2. Confirm the regression proves the gap was real (SC-004)

```bash
git stash   # or: check out the branch's pre-fix commit
pnpm nx test core-api --testPathPattern=verification.service.spec.ts   # expect the new out-of-scope test to FAIL
git stash pop   # restore the fix
pnpm nx test core-api --testPathPattern=verification.service.spec.ts   # expect it to PASS
```

## 3. Manual live sanity check (optional, matches this repo's live-verification standard)

Using a real or LocalStack-backed org with a CloudWatch connection and an incident whose scope
deliberately excludes one canonical resource (e.g. by staging the claim against an incident created
for a different, narrower investigation):

1. Stage a claim on that incident with `descriptorRef` set to a canonical key NOT in that incident's
   scope (e.g. `cloudfront/errorlogs` on an incident scoped only to `alb/HealthyHostCount`).
2. Call the vetting `verify` endpoint for that claim.
3. Confirm the response/timeline event shows a `failed` outcome with the new out-of-scope detail —
   and confirm (via logs/test double in a non-prod check) that CloudWatch was never called.
4. Repeat with a `descriptorRef` that IS in scope and confirm normal re-resolution still succeeds.

## 4. Regression sweep

```bash
pnpm nx test core-api
```

No other suite should change behavior — this feature touches one call site and adds one new spec
file.
