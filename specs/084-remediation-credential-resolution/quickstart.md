# Quickstart: Verifying Per-Organization Remediation Write Credentials

This feature has no new UI and no new route — there is nothing new to click. Verification is
entirely through automated tests plus one manual structural read. No AWS account, real or
LocalStack-hosted beyond what CI already runs, is required beyond what the existing remediation
integration test already sets up.

## 1. Run the existing suite unmodified first (regression baseline)

```bash
pnpm nx run core-api:test           # unit tests, incl. remediation/aws-remediation-adapter specs
pnpm nx run-many -t test:integration --projects=core-api
```

Confirm `apps/core-api/test/integration/remediation.integration-spec.ts` is green **before**
touching any source — this is the baseline FR-010/SC-004 measure against.

## 2. After implementation: unit-level structural checks

- `RemediationService`'s constructor no longer references `this.config.aws` or constructs an
  `AwsRemediationAdapter` (grep for `new AwsRemediationAdapter` inside the constructor should
  return nothing).
- `AwsRemediationAdapter` holds no long-lived credential/client field reachable across two
  separate `execute()` calls on two separately-constructed instances (a unit test constructs two
  instances with two different fake credential sets and asserts each only ever sees its own).

## 3. Two-organization isolation (the epic's core proof, SC-001/SC-002/FR-005)

In the Testcontainers integration spec:

1. Seed two organizations, each with its own AWS connection (`integration_configs`) pointed at a
   distinct fake account id (via the existing LocalStack/mock AWS request-recording harness the
   spec already uses for other providers).
2. Propose + approve the same action type (e.g. an ECS force-new-deployment) in each organization.
3. Execute both.
4. Assert, **at the outbound AWS SDK request handler** (not by inspecting which credentials the
   resolver returned), that organization A's request carries organization A's credentials/account
   and organization B's request carries organization B's — never crossed.

## 4. Fail-closed cases (SC-003/FR-008)

For an organization with:
- no AWS connection configured,
- two AWS connections and no connection named,
- a named connection that does not exist,

approve + execute an AWS-supported action type and assert:
- the call resolves to `failed` (or the existing equivalent rejected/error shape) with a reason
  distinguishing which case occurred,
- zero outbound AWS SDK requests were made (assert on the request-recording harness's call count,
  not merely on the returned status).

## 5. Approval gate untouched (SC-004/FR-006)

Run the existing approval-gate test(s) (`canExecute` coverage) unmodified and confirm they still
pass without edits — this is the structural proof this feature did not touch when/whether
execution is authorized, only which credential an authorized execution uses.

## 6. Stale comments (FR-009)

Manual read-through: `remediation.service.ts:6`, `remediation.module.ts:3`,
`libs/remediation/src/adapter.ts:4-6` no longer claim "dry-run only" / "no real production writes"
/ "requires explicit human-configured credentials (a later increment)" — they describe the
now-current, per-organization-credentialed behavior.
