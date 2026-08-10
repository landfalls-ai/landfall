import React from 'react';

export function AwsDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting AWS to Landfall</h1>
      <p className="lead">
        Landfall reads your AWS telemetry — CloudWatch metrics and logs, resource state — while
        its investigation agent works an incident. The recommended path hands over{' '}
        <strong>no key at all</strong>: you create a read-only IAM role in your account with our
        ready-made module, Landfall assumes it at read time, and deleting the role revokes
        everything instantly.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Your AWS account</div>
          <div className="fn">read-only role</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>Your own AWS credentials, allowed to create an IAM role in the account you're connecting.</li>
        <li>An admin seat on your Landfall organization.</li>
      </ul>

      <h2>Connect with one command (recommended)</h2>
      <p className="lead">
        The <span className="mono">landfall</span> CLI runs the whole flow — it fetches
        Landfall's principal, generates a strong external id, creates the read-only role with{' '}
        <em>your own</em> AWS CLI from the pinned published template, registers the connection,
        and health-checks it. You type three commands and zero ARNs:
      </p>
      <pre className="mono">{`brew tap landfalls-ai/landfall && brew install landfall
landfall login
landfall connect aws`}</pre>
      <ul>
        <li>
          Terraform shop? <span className="mono">landfall connect aws --terraform</span> prints
          the pinned module snippet instead of running anything, and takes the resulting role ARN
          back.
        </li>
        <li>
          Several accounts?{' '}
          <span className="mono">landfall connect aws --management --member &lt;accountId&gt;</span>{' '}
          declares member accounts on a management connection and prints the exact per-member
          role instructions.
        </li>
        <li>
          At no point does Landfall see or store an AWS credential — role creation runs under
          your own AWS identity, and the command tells you which account it connected.
        </li>
      </ul>

      <h2>Manual alternative</h2>
      <p className="lead">
        Everything the command does, by hand. The role is deliberately auditable in one screen:
        the AWS-managed <span className="mono">ReadOnlyAccess</span> policy, a trust statement
        pinned to Landfall's platform principal, and a required <em>external id</em> so nobody
        else can ask Landfall to assume your role on their behalf (confused-deputy protection).
        Both variants of the published module produce the identical role.
      </p>
      <ol className="steps">
        <li>
          <h3>Get the two Landfall-side values</h3>
          <p>
            The module needs Landfall's <strong>platform principal ARN</strong> (the identity
            that will assume your role — provided by Landfall; ask your Landfall contact or see
            your deployment's documentation) and an <strong>external id</strong> you generate
            yourself (any hard-to-guess string of 8+ characters, e.g.{' '}
            <span className="mono">openssl rand -hex 16</span>). You will enter the same external
            id on both sides.
          </p>
        </li>
        <li>
          <h3>Create the role — two commands, nothing to clone</h3>
          <p>
            With your own AWS CLI credentials (CloudFormation variant — no Terraform needed, no
            repository visit needed):
          </p>
          <pre className="mono">{`curl -fsSLo landfall-role.yaml \\
  https://raw.githubusercontent.com/landfalls-ai/landfall-aws-onboarding/v0.1.0/cloudformation/landfall-readonly-role.yaml

aws cloudformation deploy \\
  --template-file landfall-role.yaml \\
  --stack-name landfall-onboarding \\
  --capabilities CAPABILITY_NAMED_IAM \\
  --parameter-overrides \\
    LandfallPrincipalArn=<landfall platform principal> \\
    ExternalId=<your generated external id>

aws cloudformation describe-stacks --stack-name landfall-onboarding \\
  --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text`}</pre>
          <p>Or, if your infrastructure is Terraform, the same role as a pinned module:</p>
          <pre className="mono">{`module "landfall_onboarding" {
  source                 = "github.com/landfalls-ai/landfall-aws-onboarding//terraform?ref=v0.1.0"
  landfall_principal_arn = "<landfall platform principal>"
  external_id            = "<your generated external id>"
}`}</pre>
          <p>
            Want to read what you're about to run first? The template and module are ~50 audited
            lines each in{' '}
            <a href="https://github.com/landfalls-ai/landfall-aws-onboarding">
              landfalls-ai/landfall-aws-onboarding
            </a>{' '}
            — one role, the AWS-managed <span className="mono">ReadOnlyAccess</span> policy, a
            pinned trust statement, and nothing else.
          </p>
        </li>
        <li>
          <h3>Paste the role ARN back</h3>
          <p>
            Enter the module's <span className="mono">role_arn</span> output and your region in
            the wizard and save. Landfall verifies the connection with a single{' '}
            <span className="mono">GetCallerIdentity</span> call — success proves authentication
            and shows you <em>which</em> account it reached, so a plausible-but-wrong account is
            visible immediately.
          </p>
        </li>
      </ol>

      <h2>Alternative: access keys</h2>
      <p className="lead">
        Where role assumption isn't possible, the wizard also accepts an access key id + secret
        for a read-only IAM user. Landfall stores the secret in its dedicated secret manager —
        never in its database — but a long-lived key is still a long-lived key: prefer the role.
      </p>

      <h2>Multiple accounts</h2>
      <p className="lead">
        Connect as many AWS accounts as you like — each shows up as its own named connection, and
        the investigation agent addresses reads to a specific one. Two shapes:
      </p>
      <ul>
        <li>
          <strong>One connection per account.</strong> Repeat the steps above in each account and
          add each role as a named connection (e.g. <span className="mono">prod</span>,{' '}
          <span className="mono">staging</span>).
        </li>
        <li>
          <strong>A management account reaching member accounts.</strong> Create the role in your
          management account, then create a role with the <em>same name</em> (e.g.{' '}
          <span className="mono">landfall-readonly</span>) in each member account, trusting the
          management role. Declare the members on the connection —{' '}
          <span className="mono">memberRoleName</span> plus a{' '}
          <span className="mono">memberAccounts</span> list of account ids and labels — and each
          member becomes its own queryable target under the one connection. Members are always
          declared explicitly; Landfall never enumerates your AWS organization.
        </li>
      </ul>

      <h2>What the investigation agent does with the connection</h2>
      <p className="lead">
        When an incident opens, the agent's working context is built from{' '}
        <em>everything your organization has connected</em> — every source, every connection,
        each with its own operations. With AWS connected it can list and read CloudWatch metrics
        and log groups from the specific account a read names, cite them as provenance in its
        findings, and chart them on the incident canvas. It is read-only by construction: there
        is no write tool, and every proposed remediation waits for a human approval.
      </p>

      <div className="callout warn">
        <span className="callout-label">Connection verifies, but the agent finds no data?</span>
        <p>
          The verification call proves authentication, not that telemetry exists. Check that the
          region on the connection matches where your CloudWatch data actually lives — metrics
          and log groups are regional, and a connection pointed at the wrong region reads as
          empty rather than failing.
        </p>
      </div>

      <div className="table-wrap">
        <table>
          <tbody>
            <tr>
              <th>Access</th>
              <td>
                Read-only: AWS-managed <span className="mono">ReadOnlyAccess</span> — no write,
                no admin
              </td>
            </tr>
            <tr>
              <th>Credential</th>
              <td>
                None stored (role mode): short-lived STS credentials at read time. Keys mode:
                secret held in Landfall's secret manager, never its database
              </td>
            </tr>
            <tr>
              <th>Revocation</th>
              <td>Delete the role (or CloudFormation stack) in your account — effective immediately</td>
            </tr>
            <tr>
              <th>Multiple accounts</th>
              <td>
                Named connections per account, or a management connection with declared member
                accounts
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
