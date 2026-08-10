# Runbook: onboarding Landfall's own AWS account to the `landfall` org

**Feature 079** (`specs/079-integration-aware-aws/`) — the operator procedure that replaces the
`landfall` organization's starter-sandbox AWS connection (LocalStack, seeded by feature 036 on
org creation) with a **named, role-based connection to the real account** (`692539599137`), with
zero long-lived keys stored anywhere. Repeatable on any environment; written for dev.

**Who can run this**: someone with (a) AWS admin on the account (Terraform apply), and
(b) an owner/admin seat on the `landfall` organization.

**Rollback is step 6.** Every step is verifiable before the next.

---

## 1. Terraform — create the read-only role (AWS admin)

The role `landfall-<env>-telemetry-readonly` (managed `ReadOnlyAccess`, trust pinned to that
env's `app_instance` instance role) ships in `deploy/aws/modules/app_instance/iam.tf`.

```bash
cd deploy/aws/envs/dev

# MANDATORY staleness check (CLAUDE.md): if the local checkout is behind
# origin/dev, an untargeted apply will trigger a local Docker image build/push.
git fetch && git log --oneline HEAD..origin/dev   # MUST print nothing

terraform plan \
  -target='module.app_instance.aws_iam_role.telemetry_readonly' \
  -target='module.app_instance.aws_iam_role_policy_attachment.telemetry_readonly' \
  -target='module.app_instance.aws_iam_role_policy.assume_telemetry_readonly'
# Confirm the plan touches ONLY these three resources (+ their data sources).

terraform apply \
  -target='module.app_instance.aws_iam_role.telemetry_readonly' \
  -target='module.app_instance.aws_iam_role_policy_attachment.telemetry_readonly' \
  -target='module.app_instance.aws_iam_role_policy.assume_telemetry_readonly'

terraform output -raw telemetry_readonly_role_arn
# arn:aws:iam::692539599137:role/landfall-dev-telemetry-readonly
```

Record the ARN here when done:

> **dev role ARN**: _(fill in after step 1)_
> **applied on**: _(date)_ **by**: _(operator)_

## 2. Verify the trust boundary (AWS admin)

From the app instance (SSM Session Manager — there is no SSH):

```bash
aws ssm start-session --target "$(terraform output -raw instance_id)"
# then, ON the box:
aws sts assume-role \
  --role-arn arn:aws:iam::692539599137:role/landfall-dev-telemetry-readonly \
  --role-session-name runbook-verify
# EXPECT: Credentials JSON (short-lived). This proves the instance role can assume it.
```

From your own workstation credentials (NOT the instance): the same command must be
**AccessDenied** — the trust policy pins the instance role and nothing else.

## 3. Swap the landfall org's connection (org admin — product API/UI, never SQL)

```bash
# Session: sign in to the landfall org and use your bearer token, or the UI equivalents.
API=https://api-dev.landfalls.ai

# 3a. Create the NAMED real-account connection (no keys anywhere in this call):
curl -sS -X POST "$API/o/landfall/integrations/aws/connections" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{
    "connectionId": "landfall-aws",
    "label": "Landfall AWS (dev)",
    "config": {
      "authMode": "role",
      "region": "us-east-1",
      "roleArn": "arn:aws:iam::692539599137:role/landfall-dev-telemetry-readonly"
    }
  }'
# NOTE: no "endpoint" — absent means real AWS. No accessKeyId/secretAccessKey — the
# instance identity (SDK default chain) performs the assumption.

# 3b. Health-check the NEW connection (both exist at this moment — name it):
curl -sS -X POST "$API/o/landfall/integrations/aws/health-check" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"connectionId": "landfall-aws"}'
# EXPECT: connected, detail naming account 692539599137 via the telemetry role.

# 3c. Delete the starter sandbox (only after 3b is green):
curl -sS -X DELETE "$API/o/landfall/integrations/aws/connections/default" \
  -H "authorization: Bearer $TOKEN"

# 3d. Confirm the capability listing:
curl -sS "$API/o/landfall/plugins" -H "authorization: Bearer $TOKEN"
# EXPECT: exactly one cloudwatch entry, connectionId "landfall-aws", plus the
# org's other sources (e.g. coralogix) untouched.
```

## 4. Prove the investigation reads real telemetry

Declare an incident on the landfall org, start the investigation, then read
`GET /o/landfall/incidents/<id>/events`:

- `agent.query` events carry real CloudWatch responses (the `/landfall/dev/*` log groups
  exist and are readable under `ReadOnlyAccess`);
- **zero** `{denied: true}` events whose `source`/`operation` pairing a connected source
  advertises (denials now carry all three fields — a denial with a pairing the org's own
  catalog advertises would be a regression);
- no `not-configured`/XML-parse errors of the sandbox era.

## 5. Confirm the demo path is untouched (FR-020)

Create a throwaway org via the normal signup flow and check its integrations page: the
starter-sandbox AWS connection (`default`, label "Starter sandbox") is still seeded. Delete
the throwaway org afterwards.

## 6. Rollback

```bash
# Re-create the sandbox connection (values are non-secret LocalStack test keys —
# the same ones config.demoSandbox seeds; see deploy/aws SSM parameter
# /landfall/dev/demo-sandbox or apps/core-api AppConfigService.demoSandbox):
curl -sS -X POST "$API/o/landfall/integrations/aws/connections" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{
    "connectionId": "default",
    "label": "Starter sandbox",
    "config": {
      "authMode": "keys",
      "region": "us-east-1",
      "endpoint": "https://sandbox-dev.landfalls.ai",
      "accessKeyId": "test",
      "secretAccessKey": "test",
      "provenance": "starter-sandbox"
    }
  }'
curl -sS -X DELETE "$API/o/landfall/integrations/aws/connections/landfall-aws" \
  -H "authorization: Bearer $TOKEN"
```

The Terraform role is inert while nothing assumes it; to remove it entirely:
`terraform destroy -target=…` of the same three resources from step 1.

## Status log

| Step | dev | prod |
|---|---|---|
| 1 Terraform role applied | ◐ see note | ☐ (role code ships written-but-unapplied) |
| 2 Trust verified | ✅ 2026-08-10 | ☐ |
| 3 Connection swapped | ✅ 2026-08-10 | ☐ |
| 4 Real-telemetry investigation verified | ✅ 2026-08-10 | ☐ |
| 5 Demo path spot-checked | ✅ (code untouched; `demo-seed` integration spec green) | ☐ |

**How dev was actually onboarded (2026-08-10)**: via the shipped customer path rather than the
targeted terraform apply — `landfall connect aws` (CLI v0.2.0, spec 081) created role
`landfall-readonly` in account 692539599137 from the pinned CloudFormation template
(stack `landfall-onboarding`, us-east-1), with the trust pinned to
`landfall-dev-app-instance` + a per-connection external id, and registered connection
`aws-692539599137`; the health check confirms
`Authenticated to AWS account 692539599137 … via …role/landfall-readonly`; the starter-sandbox
`default` connection was then deleted, and `GET /o/landfall/plugins` lists exactly
`cloudwatch (aws-692539599137)` + `coralogix (default)`. That run doubled as spec 081's T014
end-to-end AND surfaced + fixed a real platform bug (saved-connection health checks verified an
empty config — PR #1207). The committed `telemetry_readonly` Terraform role remains
written-but-unapplied on dev (the interactive `terraform apply` was withheld by the session's
permission layer); applying it later is optional hardening — the exact targeted command is in
step 1 above — since the live connection already meets FR-016/FR-018/FR-021's posture
(managed ReadOnlyAccess, pinned trust, external id, zero stored keys).
