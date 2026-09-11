# Quickstart: 604-aws-iam-onboarding

## Local verification

```bash
# Pure generators (no AWS call, no network, no LocalStack — safe to run anywhere).
# Corrected 2026-09-10 (senior design review nit): the config lives at
# libs/integrations/jest.config.ts — there is no root jest.config.ts in this repo.
pnpm exec jest --config libs/integrations/jest.config.ts --runInBand aws-policy-generator   # trust/permission policy builders
pnpm exec jest --config libs/integrations/jest.config.ts --runInBand aws-external-id       # entropy/uniqueness
pnpm exec jest --config libs/integrations/jest.config.ts --runInBand aws-adapter           # feature 046, unchanged

# Draft lifecycle + new controller routes (unit), including the M1 regression test (two tenants,
# one fake SecretsBackend, asserting delete() is never called for the reserved draft id):
pnpm exec jest --config apps/core-api/jest.config.ts --runInBand aws-role-draft
pnpm exec jest --config apps/core-api/jest.config.ts --runInBand aws-resource-access

# FR-015 drift test (senior design review S2 — lives in apps/core-api, not libs/integrations,
# because it must import both @landfall/integrations and @landfall/signals):
pnpm exec jest --config apps/core-api/jest.config.ts --runInBand aws-permission-policy-drift

# Existing suites this feature must not regress:
pnpm exec jest --config apps/core-api/jest.config.ts --runInBand aws-onboarding-info   # feature 081, unchanged

# Extended/integration coverage (Testcontainers — Postgres + the existing secrets backend):
pnpm nx run core-api:test:integration -- --testPathPattern integrations
```

## Manual walkthrough (dev environment, `pnpm dev:up` + `pnpm nx serve core-api` + `pnpm nx serve web`)

1. Settings → Integrations → AWS (CloudWatch) → choose **IAM role**.
2. Confirm the wizard shows a generated external id immediately, with no text field to type one
   into.
3. Copy the trust-policy JSON; confirm it names this environment's real role (matches
   `AwsOnboardingInfoService`'s existing `/o/:slug/integrations/aws/onboarding-info` answer) and the
   same external id from step 2.
4. Copy the permission-policy JSON with no log groups named; confirm the `notes` explain the
   metrics account-wide limitation, the `DescribeLogGroups` account-wide limitation, and the
   "no log group named" fallback for the remaining logs actions (three notes, senior design review
   S4). The **architecture-map** add-on should already be checked by default; leave it checked and
   confirm it appears as its own `LandfallArchitectureMap` statement. Additionally toggle the
   **optional-capabilities** add-on and confirm it appears as its own, separate
   `LandfallOptionalCapabilities` statement — never merged with the architecture-map one.
5. Against a real or LocalStack AWS account: create the role using the wizard's own CLI snippet
   (`aws iam create-role` → `aws iam create-policy` → `aws iam attach-role-policy`), paste the
   resulting ARN into the wizard's final step, submit — this calls `POST .../role-setup/complete`
   (senior design review S5), not `addConnection` directly.
6. Confirm the connection saves and passes the existing authenticate-only health check exactly as
   any role-mode connection does today.
7. From the connection's status view, run "test resource access"; confirm metrics and logs each
   report reachable (full `ReadOnlyAccess`-equivalent LocalStack role) or, against a deliberately
   narrowed test role, confirm the narrowed capability reports blocked with AWS's real denial
   message while the other stays reachable. Confirm this reaches AWS through the same
   `TenantPluginRegistry.invoke()` path a real investigation would (senior design review S7) — e.g.
   by pointing `AWS_ENDPOINT_URL` at LocalStack and confirming the diagnostic actually hits it
   rather than real AWS.
8. Refresh the browser mid-wizard (after step 2, before step 5); confirm `GET .../role-setup`
   returns the same external id rather than 404 — the draft survived the reload, and confirm the
   client called `GET` (not `POST`) on that remount (senior design review S6 — check the network
   tab).
9. Re-open the wizard from scratch a second time without finishing the first attempt (click
   "start over" — `DELETE .../role-setup`); confirm the external id shown is now different, and
   confirm no second draft row accumulates (`GET /o/:slug/integrations/aws/connections` still shows
   zero or one AWS entries, never a phantom one for the abandoned attempt — this is the M2 fix,
   `listConnections()` filtering on `configured`). Then complete the wizard fully for a **second**,
   different organization sharing the same deployment/secrets backend, and confirm it also
   completes cleanly — the M1 regression scenario, exercised manually here as a sanity check on top
   of the automated regression test.
10. Confirm the existing static-keys AWS flow (`authMode: 'keys'`) is pixel-identical to before —
    still routed through the generic `ProviderDetail` form, unaffected by any of the above.

## Rollout order

1. **This monorepo PR** — server generators/routes + web wizard, all additive; existing
   `authMode:'keys'` and the existing `verify()` gate are untouched, so nothing about today's AWS
   connections changes the moment this merges. **Revised 2026-09-10 (senior design review S8)**:
   this PR ALSO corrects `apps/docs/src/pages/integrations/Aws.tsx`'s manual-alternative section
   copy (it currently tells an administrator to generate their own external id and write their own
   trust policy — actively wrong once this ships) — this is a blocking task in this feature's own
   `tasks.md`, not deferred to a follow-up PR, because it is a correction to make now rather than net
   -new documentation that can wait.
2. **Docs follow-up PR** (once the UI exists to screenshot) — add the new annotated screenshots of
   the wizard's own steps to the already-corrected copy from step 1, and update the "Integrations
   Architecture" page's AWS section (Integration DoD item 4, plan.md).
3. No CLI-repo change is required — `landfall connect aws` (feature 081) is untouched; it remains a
   separate, still-`ReadOnlyAccess`-based path this feature does not alter (spec Out of Scope, and
   see spec.md's Assumptions section on the resulting three-way "Landfall's AWS role" divergence).
