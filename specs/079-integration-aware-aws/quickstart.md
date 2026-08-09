# Quickstart: Integration-Aware Investigation over Real Multi-Account AWS

**Feature**: 079-integration-aware-aws

## Local verification (no AWS account needed)

```bash
pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate

# 1. Pure guard/scope units — the pairing tightening, node --test, no infra:
node --test libs/diagnosis-agent/test/guards.test.mjs libs/diagnosis-agent/test/tools.test.mjs

# 2. The recorded eval — proves SC-006 (fixture path unchanged):
node libs/diagnosis-agent/eval.mjs

# 3. Per-connection listing + resolver units:
pnpm nx test core-api --testPathPattern='tenant-plugin-registry|tenant-credential-resolver|live-data|opening-context'

# 4. Integration suite (Testcontainers — includes the new two-connection listing spec
#    and the #1156-repro diagnosis spec):
pnpm nx run core-api:test:integration
```

Manual local smoke: configure two named AWS connections (both may point at LocalStack) on one
org → `GET /o/<slug>/plugins` returns two cloudwatch entries with distinct `connectionId`s
(today: zero). Start a diagnosis on a Coralogix-configured org → timeline shows a successful
`coralogix` `agent.query` (today: `{denied: true}`).

## Operator runbook — dev (the Story 3 live swap)

Order matters; each step is verifiable before the next. The full narrative copy of this runbook
ships as `docs/integrations/aws-landfall-org-onboarding.md` (FR-023).

1. **Terraform — create the read-only role** (needs AWS admin):
   ```bash
   cd deploy/aws/envs/dev
   git fetch && git log --oneline HEAD..origin/dev   # MUST be empty or apply will rebuild images
   terraform plan  -target=module.app_instance.aws_iam_role.telemetry_readonly \
                   -target=module.app_instance.aws_iam_role_policy.assume_telemetry_readonly
   terraform apply -target=... # same targets; confirm plan touches ONLY these
   terraform output telemetry_readonly_role_arn
   ```
2. **Verify assumption works from the box** (SSM Session Manager, no SSH):
   `aws sts assume-role --role-arn <arn> --role-session-name verify` from the instance succeeds;
   from anywhere else it is denied.
3. **Swap the landfall org's connection** (org admin, via the product API/UI — never SQL):
   - `POST /o/landfall/integrations/aws/connections` with
     `{connectionId: "landfall-aws", authMode: "role", region: "us-east-1", roleArn: <arn>}`,
     label "Landfall AWS (dev)".
   - Health-check it (`POST /o/landfall/integrations/aws/health-check`) → verified
     (GetCallerIdentity against the REAL account — no `endpoint` override, so no LocalStack).
   - `DELETE /o/landfall/integrations/aws/connections/default` (the starter sandbox).
   - `GET /o/landfall/plugins` → one cloudwatch entry, `connectionId: "landfall-aws"`.
4. **Prove the investigation reads real telemetry**: declare an incident, start the
   investigation, confirm `agent.query` events return real CloudWatch data (log groups
   `/landfall/dev/*` exist and are readable) and zero vocabulary denials (SC-004).
5. **Rollback**: re-create the sandbox connection with the values in `config.demoSandbox` (the
   runbook records them non-secretly: LocalStack test keys), delete `landfall-aws`. The
   Terraform role is inert if unused; destroying it is `terraform destroy -target=...` of the
   same two resources.

Gates: steps 1–2 need an operator with AWS credentials; step 3 needs a landfall org admin.
Neither is automatable by the pipeline (CLAUDE.md apply policy) — implementation may complete
and merge with steps 1–5 UNCHECKED, tracked as the runbook's own checklist.

## Public module verification (Story 4)

In a scratch AWS account: apply `landfalls-ai/landfall-aws-onboarding//terraform` with
`landfall_principal_arn` = the dev instance-role ARN and a random `external_id`; then launch the
CloudFormation variant with the same parameters; diff the two resulting roles (trust JSON +
attached policies) — they must be identical. Paste the role ARN + external id into the
integrations wizard → healthy connection.

## What CANNOT be verified without a human

- The two `terraform apply` steps (dev role now; prod role stays written-but-unapplied).
- The live connection swap on the real landfall org (step 3) and the real-telemetry
  investigation (step 4 / US5) — needs the swap done.
- Publishing the public repo + tagged release (needs `landfalls-ai` admin, precedent 050 says
  the implementer has it).
- The scratch-account module verification above.
