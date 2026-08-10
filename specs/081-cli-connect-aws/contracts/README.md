# Contracts: 081-cli-connect-aws

## 1. `GET /o/:slug/integrations/aws/onboarding-info` (NEW, monorepo, admin-gated, read-only)

Rides `IntegrationsController`'s existing admin gate. Zero migrations. No secret ever.

```jsonc
// AWS-hosted deployment (identity derivable):
{ "available": true,
  "principalArn": "arn:aws:iam::692539599137:role/landfall-dev-app-instance",
  "accountId": "692539599137",
  "suggestedRegion": "us-east-1" }

// Deployment without a cloud identity (local dev) — 200, honest, distinct from 403:
{ "available": false,
  "reason": "this deployment runs without an AWS identity; use keys-mode setup instead" }
```

Non-admin → the same refusal shape as every other admin-gated integrations route (FR-003's
"distinguishable from an authorization failure" = 403 vs available:false).

## 2. `landfall connect aws` (NEW command, landfall-cli repo)

```
landfall connect aws [--org <slug>] [--name <connectionId>] [--region <r>]
                     [--terraform]
                     [--management --member <acct>[,<acct>...] [--member-role-name <name>]]
```

Flow contract (each step's failure = FR-011's what-succeeded/what-failed/how-to-resume prose):
session check → org echo (session pin; `--org` mismatch stops) → onboarding-info fetch
(404 ⇒ "deployment doesn't support automated onboarding"; available:false ⇒ its reason) →
customer preflight (`aws --version`, `aws sts get-caller-identity`; echoes the target account) →
external id (`crypto.randomBytes(24).toString('base64url')`, never logged/echoed) → template
fetch + sha256 verify (pin: `v0.1.0` /
`c075540b168619f61416d6a5474d222474b38e5040158c2625fc5afcba784ae7`) → `aws cloudformation
deploy` (spawn argv, no shell) → RoleArn via `describe-stacks` → collision check (`GET
…/connections`) → `POST …/connections` → `POST …/health-check {connectionId}` → report the
connected account.

`--terraform`: prints the pinned module snippet (principal + external id filled), executes no
AWS command, prompts for + shape-validates the role ARN, resumes at the collision check.

`--management`: validates member ids (`/^\d{12}$/`) up front; registration config adds
`memberRoleName` (default `landfall-readonly`) + `memberAccounts`; after the health check,
prints the per-member instruction (same template, `LandfallPrincipalArn=<management role ARN>`).

Registration body (existing endpoint, unchanged): `{connectionId, label, config: {authMode:
'role', region, roleArn, externalId, …member fields}}`.

## 3. CLI usage/help text

`connect aws` joins the command list in `bin/landfall.mjs`'s header + `--help`, same voice as
`install`/`hooks`.
