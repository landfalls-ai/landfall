import React from 'react';

export function AwsDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting AWS to Landfall</h1>
      <p className="lead">
        Landfall reads your AWS telemetry (CloudWatch metrics and logs, resource state) while
        Beacon, its diagnosis agent, works an incident. The recommended path hands over{' '}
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
        The <span className="mono">landfall</span> CLI runs the whole flow: it fetches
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
          At no point does Landfall see or store an AWS credential: role creation runs under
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
            that will assume your role, provided by Landfall; ask your Landfall contact or see
            your deployment's documentation) and an <strong>external id</strong> you generate
            yourself (any hard-to-guess string of 8+ characters, e.g.{' '}
            <span className="mono">openssl rand -hex 16</span>). You will enter the same external
            id on both sides.
          </p>
        </li>
        <li>
          <h3>Create the role: two commands, nothing to clone</h3>
          <p>
            With your own AWS CLI credentials (CloudFormation variant: no Terraform needed, no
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
            </a>
            . One role, the AWS-managed <span className="mono">ReadOnlyAccess</span> policy, a
            pinned trust statement, and nothing else.
          </p>
        </li>
        <li>
          <h3>Open Settings → Integrations → AWS (CloudWatch)</h3>
          <p>
            Set <span className="mono">Authentication</span> to <strong>role</strong>, enter the
            module's <span className="mono">role_arn</span> output, your region, and the same
            external id you generated above.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → AWS (CloudWatch)</div>
              </div>
              <img
                src="/images/aws/integrations-panel-empty.jpg"
                alt="Landfall's AWS (CloudWatch) integration panel with empty fields for Authentication, Region, Role ARN, Access key id, Secret access key, Session token, and External id."
              />
            </div>
          </figure>
        </li>
        <li>
          <h3>Fill in the role and save</h3>
          <p>
            The values below are examples. Use your own role's ARN, your own region, and the
            external id you generated, never anyone else's.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → AWS (CloudWatch)</div>
              </div>
              <img
                src="/images/aws/integrations-panel-filled.jpg"
                alt="The same panel filled in: Authentication set to role, an example Role ARN (arn:aws:iam::123456789012:role/landfall-readonly), a region, and a masked External id value."
              />
            </div>
            <figcaption>
              Landfall verifies the connection with a single{' '}
              <span className="mono">GetCallerIdentity</span> call: success proves authentication
              and shows you <em>which</em> account it reached, so a plausible-but-wrong account is
              visible immediately. Secret and token fields are write-only: once saved, Landfall
              never displays them back.
            </figcaption>
          </figure>
        </li>
        <li>
          <h3>Confirm it's connected</h3>
          <p>
            Back on the Integrations list, AWS (CloudWatch) shows{' '}
            <strong>Configured</strong> alongside a live{' '}
            <span className="mono">healthy</span> check.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations</div>
              </div>
              <img
                src="/images/aws/integrations-list-configured.jpg"
                alt="Landfall's Integrations list showing the AWS (CloudWatch) tile with a green Configured status and a healthy check, alongside Coralogix also showing Configured."
              />
            </div>
          </figure>
        </li>
      </ol>

      <h2>Alternative: access keys</h2>
      <p className="lead">
        Where role assumption isn't possible, the same panel also accepts an access key id +
        secret for a read-only IAM user: set <span className="mono">Authentication</span> to{' '}
        <strong>keys</strong> instead of <strong>role</strong>, and the Role ARN and External id
        fields go unused. Landfall stores the secret in its dedicated secret manager, never in
        its database, but a long-lived key is still a long-lived key: prefer the role.
      </p>

      <h2>Multiple accounts</h2>
      <p className="lead">
        Connect as many AWS accounts as you like: each shows up as its own named connection, and
        Beacon addresses reads to a specific one. Two shapes:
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
          management role. Declare the members on the connection:{' '}
          <span className="mono">memberRoleName</span> plus a{' '}
          <span className="mono">memberAccounts</span> list of account ids and labels, and each
          member becomes its own queryable target under the one connection. Members are always
          declared explicitly; Landfall never enumerates your AWS organization.
        </li>
      </ul>

      <h2>Cloud security signals: GuardDuty, Security Hub, WAF</h2>
      <p className="lead">
        The same connection also reads three AWS-native security services — <strong>no second
        connection, no extra step</strong>. The moment your AWS integration above is configured,
        Landfall and Beacon can also read:
      </p>
      <ul>
        <li>
          <strong>GuardDuty</strong> — the account's threat-detection findings (discovers the
          account's detector, then lists and retrieves findings).
        </li>
        <li>
          <strong>Security Hub</strong> — aggregated ASFF findings (GuardDuty's own findings
          plus every other AWS security service Security Hub aggregates).
        </li>
        <li>
          <strong>WAF (WAFv2)</strong> — Web ACL discovery and sampled/blocked request data, for
          both regional resources and CloudFront distributions.
        </li>
      </ul>
      <p className="lead">
        The AWS-managed <span className="mono">ReadOnlyAccess</span> policy your role already
        uses (above) already includes read access to all three — connecting AWS once is still
        the only setup step for telemetry, cloud, <em>and</em> security signals. Each service is
        independently optional in practice: GuardDuty or Security Hub not being enabled in your
        account is a normal, gracefully-degraded state, not an error.
      </p>
      <div className="callout warn">
        <span className="callout-label">Same region caveat applies here too</span>
        <p>
          GuardDuty detectors, Security Hub findings, and regional WAF Web ACLs are all scoped to
          the connection's region (WAFv2 CloudFront-scope Web ACLs are the one exception —
          they're global, served from <span className="mono">us-east-1</span> regardless of your
          connection's region). An empty result can mean "nothing to find" or "wrong region for
          this account's resources" — the same ambiguity CloudWatch already has.
        </p>
      </div>

      <h2>What Beacon does with the connection</h2>
      <p className="lead">
        When an incident opens, the agent's working context is built from{' '}
        <em>everything your organization has connected</em>: every source, every connection,
        each with its own operations. With AWS connected it can list and read CloudWatch metrics
        and log groups, GuardDuty and Security Hub findings, and WAF sampled/blocked requests —
        all from the specific account a read names — cite them as provenance in its findings, and
        chart them on the incident canvas. It is read-only by construction: there is no write
        tool, and every suggested remediation is applied by a human outside Landfall.
      </p>

      <div className="callout warn">
        <span className="callout-label">Connection verifies, but the agent finds no data?</span>
        <p>
          The verification call proves authentication, not that telemetry exists. Check that the
          region on the connection matches where your CloudWatch data actually lives; metrics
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
                Read-only: AWS-managed <span className="mono">ReadOnlyAccess</span>, no write,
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
              <td>Delete the role (or CloudFormation stack) in your account; effective immediately</td>
            </tr>
            <tr>
              <th>Multiple accounts</th>
              <td>
                Named connections per account, or a management connection with declared member
                accounts
              </td>
            </tr>
            <tr>
              <th>Security signals</th>
              <td>
                GuardDuty findings, Security Hub findings, WAF sampled/blocked requests — read
                through this same connection, no extra setup
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
