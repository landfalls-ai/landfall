# landfall-aws-onboarding

The read-only IAM role that connects your AWS account to [Landfall](https://landfalls.ai)
so its incident-investigation agent can read your telemetry — metrics, logs, and resource
state — during an incident. **Read-only, revocable, no keys**: Landfall never holds a
long-lived credential of yours; it assumes this role at read time and receives short-lived
credentials, and deleting the role (or stack) revokes everything instantly.

Both variants below produce the **identical** role:

- AWS-managed `ReadOnlyAccess` attached — nothing custom to audit;
- assumable **only** by the Landfall platform principal you specify;
- **only** when Landfall presents the external id you generated (confused-deputy protection).

## Terraform

```hcl
module "landfall_onboarding" {
  source  = "github.com/landfalls-ai/landfall-aws-onboarding//terraform?ref=v0.1.0"

  landfall_principal_arn = "arn:aws:iam::<landfall-account>:role/<landfall-platform-role>" # from the wizard
  external_id            = "<generated-in-the-wizard>"
  # role_name            = "landfall-readonly"  # optional
}

output "landfall_role_arn" { value = module.landfall_onboarding.role_arn }
```

Apply, then paste `role_arn` (and the same external id) into the Landfall integrations
wizard (AWS → role-based access).

## CloudFormation

Launch `cloudformation/landfall-readonly-role.yaml` (console quick-create or CLI):

```bash
aws cloudformation deploy \
  --template-file cloudformation/landfall-readonly-role.yaml \
  --stack-name landfall-onboarding \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides \
    LandfallPrincipalArn=arn:aws:iam::<landfall-account>:role/<landfall-platform-role> \
    ExternalId=<generated-in-the-wizard>
```

Then paste the stack's `RoleArn` output into the wizard.

## Multiple accounts

Connect several accounts as separately named connections (apply this module in each), or
declare one account a **management** connection: create this role in the management account,
create a role with the same name (e.g. `landfall-readonly`) in each member account trusting
the management role, and declare the members on the Landfall connection
(`memberRoleName` + `memberAccounts`). The full guide:
[docs.landfalls.ai/integrations/aws](https://docs.landfalls.ai/integrations/aws).

## Releases

Pin a tagged release (`?ref=v0.1.0`), never a branch. Tags are immutable; the changelog is
the release notes.
