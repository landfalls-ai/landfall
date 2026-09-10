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

      <h2>Guided setup from the web app (least privilege, no keys)</h2>
      <p className="lead">
        Choosing <strong>IAM role</strong> in <span className="mono">Settings → Integrations →
        AWS (CloudWatch)</span> opens a step-by-step wizard that replaces everything you used to
        have to know by hand. You no longer invent your own external id or write your own trust
        policy, and the permission policy the wizard hands you is scoped to exactly the AWS actions
        Landfall's CloudWatch reads actually use — not the broad AWS-managed{' '}
        <span className="mono">ReadOnlyAccess</span> policy the CLI path below still uses.
      </p>
      <ol className="steps">
        <li>
          <h3>Open the wizard</h3>
          <p>
            In <span className="mono">Settings → Integrations → AWS (CloudWatch)</span>, choose{' '}
            <strong>IAM role</strong> as the authentication mode. Landfall immediately generates a
            high-entropy external id for this connection — you never type or choose one yourself.
          </p>
        </li>
        <li>
          <h3>Copy the trust policy</h3>
          <p>
            The wizard shows a complete trust-policy document, already naming Landfall's real
            current-environment principal (the same identity{' '}
            <span className="mono">/o/:slug/integrations/aws/onboarding-info</span> reports) and
            the external id from step 1 — one click copies it.
          </p>
        </li>
        <li>
          <h3>Copy the permission policy</h3>
          <p>
            The default policy grants exactly the six CloudWatch metrics/logs actions Landfall's
            telemetry reads use. You can optionally name specific CloudWatch Logs groups to scope
            the logs statements to (otherwise they stay account-wide, which the wizard explains is
            a fallback, not a shortcut), and opt into two clearly separate, honestly labeled
            add-on statements: <strong>architecture map</strong> (recommended — powers Landfall's
            automatic ECS/load-balancer architecture mapping; declining it means that map stays
            incomplete for this account) and <strong>optional capabilities</strong> (extra detail
            the investigator can use opportunistically). One click copies the finished JSON.
          </p>
        </li>
        <li>
          <h3>Create the role in your own AWS account</h3>
          <p>
            The wizard shows both an AWS console click-path and the equivalent CLI commands using
            the two documents above:
          </p>
          <pre className="mono">{`aws iam create-role \\
  --role-name landfall-readonly \\
  --assume-role-policy-document file://trust-policy.json

aws iam create-policy \\
  --policy-name landfall-readonly-policy \\
  --policy-document file://permission-policy.json

aws iam attach-role-policy \\
  --role-name landfall-readonly \\
  --policy-arn <arn from the create-policy output>`}</pre>
          <p>
            This creates a reusable, versioned customer-managed policy attached to the role — AWS's
            own recommended pattern for a role a third party assumes — rather than an inline policy
            welded to the role.
          </p>
        </li>
        <li>
          <h3>Paste back the role ARN and finish</h3>
          <p>
            Paste the resulting role ARN into the wizard's last step and submit. Landfall verifies
            the connection with the same single <span className="mono">GetCallerIdentity</span>{' '}
            call every AWS connection already goes through — success proves authentication and
            shows you <em>which</em> account it reached. Back on the Integrations list, AWS
            (CloudWatch) shows <strong>Configured</strong> alongside a live{' '}
            <span className="mono">healthy</span> check, exactly as any AWS connection does today.
          </p>
          <p>
            Once connected, the connection's status view offers an on-demand{' '}
            <strong>test resource access</strong> check that reports, separately, whether metrics
            reads and whether logs reads actually succeed against your role's real policy — useful
            for catching a too-narrow policy during setup rather than mid-incident.
          </p>
        </li>
      </ol>
      <p>
        <em>
          Annotated screenshots of each wizard step are coming in a follow-up update to this page.
        </em>
      </p>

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
