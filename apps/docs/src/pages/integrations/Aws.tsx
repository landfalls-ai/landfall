import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function AwsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting AWS to Landfall</h1>
        <p className="lead">
          Beacon, the room's AI agent, reads your CloudWatch metrics and logs through a read-only
          IAM role you create in your own account. Landfall assumes the role at read time, so no
          long-lived key leaves your account, and deleting the role ends Landfall's access.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> an IAM role Landfall assumes (recommended), or an access
            key for a read-only IAM user. Beacon reads CloudWatch metrics and logs, and GuardDuty,
            Security Hub and WAF once the role allows it.
          </li>
          <li>
            <strong>As a trigger:</strong> a CloudWatch alarm opens a war room through SNS and a
            small forwarding Lambda, with your organization's ingest token. See{' '}
            <a href="/integrations/cloudwatch-alerts">CloudWatch alerts</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your AWS account</div>
            <div className="fn">read-only role</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">assumes it at read time</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Beacon</div>
            <div className="fn">CloudWatch reads</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            AWS credentials allowed to create an IAM role and a customer-managed policy in the
            account you're connecting.
          </li>
          <li>An admin seat on your Landfall organization. The Integrations page is admin-only.</li>
          <li>
            The region your CloudWatch data lives in. Each connection reads one region.
          </li>
        </ul>

        <h2 id="start-wizard">1. Start the IAM role wizard in Landfall</h2>
        <p>
          The wizard writes the two policy documents for you. The permission policy it hands you
          is scoped to exactly the AWS actions Landfall's CloudWatch reads use, not the broad
          AWS-managed <span className="mono">ReadOnlyAccess</span> policy the command-line path
          still uses.
        </p>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → AWS (CloudWatch) → IAM role (recommended)</h3>
            <p>
              Open <strong>Integrations</strong> in the left menu and pick{' '}
              <strong>AWS (CloudWatch)</strong> under Context sources. The panel asks{' '}
              <em>How do you want to authenticate?</em> Choose{' '}
              <strong>IAM role (recommended)</strong>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · AWS (CloudWatch)</div>
                </div>
                <img
                  src="/images/aws/auth-picker.jpg"
                  alt="The AWS (CloudWatch) panel asking How do you want to authenticate, with the buttons Static access keys and IAM role (recommended)."
                  loading="lazy"
                />
              </div>
              <figcaption>The AWS (CloudWatch) panel before you choose how to connect.</figcaption>
            </figure>
          </li>
          <li>
            <h3>1. Your external id</h3>
            <p>
              Landfall immediately generates a high-entropy external id for this connection; you
              never type or choose one yourself. It goes into the trust policy in the next
              section. <strong>Start over (generate a new external id)</strong> replaces it, and
              any trust policy you already copied stops matching.
            </p>
          </li>
          <li>
            <h3>2. Trust policy</h3>
            <p>
              The wizard shows a complete trust-policy document that already names Landfall's AWS
              principal and the external id from step 1. One click copies it.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · AWS (CloudWatch) · IAM role</div>
                </div>
                <img
                  src="/images/aws/role-wizard-trust.jpg"
                  alt="The IAM role wizard's first two sections: the generated external id with a Copy button and a Start over link, then the trust policy JSON with its own Copy button."
                  loading="lazy"
                />
              </div>
              <figcaption>The external id and the trust policy, generated for this connection. Captured on a local test stack, so the principal shows the placeholder account 000000000000; yours names Landfall's AWS account.</figcaption>
            </figure>
          </li>
          <li>
            <h3>3. Permission policy</h3>
            <p>
              The base policy grants the six CloudWatch metrics and logs actions Landfall's reads
              use. Three choices shape the rest:
            </p>
            <ul>
              <li>
                <strong>Log group names/ARNs (optional, one per line)</strong> scopes the two logs
                read actions to those groups, for example{' '}
                <span className="mono">arn:aws:logs:us-east-1:123456789012:log-group:/my-app</span>.
                Left blank, they are account-wide. The metrics actions and{' '}
                <span className="mono">logs:DescribeLogGroups</span> are always account-wide,
                because AWS does not let them be scoped, and the wizard says so under the policy.
              </li>
              <li>
                <strong>Architecture map (recommended)</strong> is on by default. It adds the ECS
                and load-balancer discovery actions behind the{' '}
                <a href="/integrations/architecture-map">architecture map</a> Landfall builds
                daily. Without it the map stays empty for this account.
              </li>
              <li>
                <strong>Optional capabilities</strong> is off by default. It adds{' '}
                <span className="mono">ecs:DescribeServices</span> and{' '}
                <span className="mono">cloudtrail:LookupEvents</span>, which Beacon uses when they
                are there.
              </li>
            </ul>
            <p>One click copies the finished JSON.</p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · AWS (CloudWatch) · IAM role</div>
                </div>
                <img
                  src="/images/aws/role-wizard-permission.jpg"
                  alt="The permission policy section: the optional log group field, Architecture map switched on, Optional capabilities switched off, the generated permission policy JSON, and notes on which statements are always account-wide."
                  loading="lazy"
                />
              </div>
              <figcaption>The permission policy with the architecture map add-on on and no log group named, so the notes under it say which statements stay account-wide.</figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="create-role">2. Create the role in your AWS account</h2>
        <p>
          Use the two documents from the wizard. Its own section{' '}
          <strong>4. Create the role in AWS</strong> repeats these steps.
        </p>
        <ol className="steps">
          <li>
            <h3>IAM → Roles → Create role → Custom trust policy</h3>
            <p>Paste the trust policy and choose Next.</p>
          </li>
          <li>
            <h3>Attach the permission policy</h3>
            <p>
              On the permissions step, choose Create policy. It opens a new tab. On its JSON tab,
              paste the permission policy, name it{' '}
              <span className="mono">landfall-readonly-policy</span> and create it. Back in the
              role wizard, attach that policy.
            </p>
          </li>
          <li>
            <h3>Copy the role ARN</h3>
            <p>
              Name the role <span className="mono">landfall-readonly</span> and create it. Open the
              role and copy its ARN, which looks like{' '}
              <span className="mono">arn:aws:iam::123456789012:role/landfall-readonly</span>.
            </p>
          </li>
        </ol>
        <p>
          From the command line instead, save the two documents as{' '}
          <span className="mono">trust-policy.json</span> and{' '}
          <span className="mono">permission-policy.json</span> first:
        </p>
        <CodeBlock title="Terminal">
          {`aws iam create-role \\
  --role-name landfall-readonly \\
  --assume-role-policy-document file://trust-policy.json

aws iam create-policy \\
  --policy-name landfall-readonly-policy \\
  --policy-document file://permission-policy.json

aws iam attach-role-policy \\
  --role-name landfall-readonly \\
  --policy-arn <arn from the create-policy output>`}
        </CodeBlock>
        <p>
          Either way you get a reusable, versioned customer-managed policy attached to the role,
          which is AWS's recommended pattern for a role a third party assumes, rather than an
          inline policy.
        </p>

        <h2 id="connect">3. Finish in Landfall</h2>
        <ol className="steps">
          <li>
            <h3>5. Paste the resulting role ARN</h3>
            <p>
              Back in the wizard, fill <strong>Role ARN</strong> and <strong>Region</strong>. The
              region is filled in for you when this Landfall deployment suggests one.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · AWS (CloudWatch) · IAM role</div>
                </div>
                <img
                  src="/images/aws/role-wizard-finish.jpg"
                  alt="The wizard's last two sections: the console click path and the three aws iam commands, then the Role ARN and Region fields and the Connect button."
                  loading="lazy"
                />
              </div>
              <figcaption>Creating the role in AWS, then pasting its ARN and choosing Connect.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Connect</h3>
            <p>
              Landfall assumes the role with the external id, then makes the same single{' '}
              <span className="mono">GetCallerIdentity</span> call every AWS connection goes
              through. This happens before anything is saved. A role it cannot assume is refused
              with AWS's own message, and nothing is stored. On success AWS (CloudWatch) reads{' '}
              <strong>Configured</strong> under Context sources, and the panel switches to the
              connection's status view, which shows the role ARN, the region and a{' '}
              <strong>Resource access</strong> section.
            </p>
          </li>
          <li>
            <h3>Test resource access</h3>
            <p>
              In that view, <strong>Test resource access</strong> checks whether CloudWatch
              metrics reads and CloudWatch logs reads actually succeed against your role's real
              policy, and reports each one as reachable or blocked. Use it to catch a too-narrow
              policy during setup rather than mid-incident. It runs only when you click it and
              does not change the connection's status.
            </p>
          </li>
        </ol>

        <h2 id="security-reads">4. Optional: Let Beacon read GuardDuty, Security Hub and WAF</h2>
        <p>
          The same connection also reads three AWS security services, with no second connection.
          A wizard role does not include their read actions. Add this statement to the{' '}
          <span className="mono">Statement</span> list of{' '}
          <span className="mono">landfall-readonly-policy</span> (IAM → Policies →
          landfall-readonly-policy → Edit → JSON) and save it:
        </p>
        <CodeBlock title="Statement to add">
          {`{
  "Sid": "LandfallSecuritySignals",
  "Effect": "Allow",
  "Action": [
    "guardduty:ListDetectors",
    "guardduty:ListFindings",
    "guardduty:GetFindings",
    "securityhub:GetFindings",
    "wafv2:ListWebACLs",
    "wafv2:GetSampledRequests"
  ],
  "Resource": "*"
}`}
        </CodeBlock>
        <p>
          A role from <span className="mono">landfall connect aws</span> uses{' '}
          <span className="mono">ReadOnlyAccess</span> and already reads all three. Either way it
          is the same single connection.
        </p>
        <div className="callout warn">
          <span className="callout-label">These reads are regional too</span>
          <p style={{ margin: 0 }}>
            GuardDuty detectors, Security Hub findings and regional WAF Web ACLs belong to the
            connection's region (the one exception is WAFv2 CloudFront-scope Web ACLs, which are
            global and served from <span className="mono">us-east-1</span> whatever your
            connection's region). An empty result can mean 'nothing to find', 'the service is not
            enabled' or 'wrong region for this account's resources', the same ambiguity CloudWatch
            has.
          </p>
        </div>

        <h2 id="other-ways">Other ways to connect</h2>
        <h3>From the terminal: landfall connect aws</h3>
        <p>
          The <span className="mono">landfall</span> CLI runs the whole flow with your own AWS CLI
          and credentials:
        </p>
        <CodeBlock title="Terminal">
          {`brew tap landfalls-ai/landfall && brew install landfall
landfall login
landfall connect aws`}
        </CodeBlock>
        <p>
          It fetches Landfall's principal, generates an external id, and deploys a pinned
          CloudFormation template as the stack <span className="mono">landfall-onboarding</span>,
          which creates the role <span className="mono">landfall-readonly</span> with the
          AWS-managed <span className="mono">ReadOnlyAccess</span> policy. It checks the
          template's checksum before running anything. It then registers the connection and runs
          a health check, which prints the account it reached:{' '}
          <span className="mono">
            Connected ✓ Authenticated to AWS account 123456789012 in us-east-1 via
            arn:aws:iam::123456789012:role/landfall-readonly
          </span>
          . Landfall never sees an AWS credential on this path.
        </p>
        <p>
          With <span className="mono">--terraform</span> the CLI prints the pinned module snippet
          instead of running anything, then asks for the role ARN it outputs.{' '}
          <span className="mono">--region</span> picks the region.
        </p>

        <h3>Access keys instead of a role</h3>
        <p>
          Where role assumption isn't possible, choose <strong>Static access keys</strong> in the
          same panel. Set <strong>Authentication</strong> to <span className="mono">keys</span>,
          fill <strong>Region</strong>, <strong>Access key id</strong> and{' '}
          <strong>Secret access key</strong> for a read-only IAM user, and leave Role ARN and
          External id empty. <strong>Test connection</strong> shows{' '}
          <span className="mono">Authenticated to AWS account &lt;id&gt; in &lt;region&gt;</span>,
          and <strong>Save integration</strong> runs the same check before saving. Landfall stores
          the secret in its secret manager, never in its database. A long-lived key is still a
          long-lived key, so prefer the role.
        </p>

        <h3>Several AWS accounts</h3>
        <p>
          Each account is its own named connection. Once you have more than one, every read names
          the connection it uses, and Landfall never guesses between them.
        </p>
        <ul>
          <li>
            <strong>One connection per account.</strong> Run{' '}
            <span className="mono">landfall connect aws</span> with credentials for each account.
            Each run adds a connection named <span className="mono">aws-&lt;account id&gt;</span>,
            or the name you pass with <span className="mono">--name</span>.
          </li>
          <li>
            <strong>A management account reaching member accounts.</strong> Run{' '}
            <span className="mono">landfall connect aws --management --member &lt;accountId&gt;</span>{' '}
            in the management account, repeating <span className="mono">--member</span> for each
            member. The CLI then prints the commands to run in each member account: a role with
            the same name (<span className="mono">landfall-readonly</span> unless you pass{' '}
            <span className="mono">--member-role-name</span>) that trusts the management role.
            Each member becomes its own queryable target under the one connection, up to 24.
            Members are always declared; Landfall never enumerates your AWS organization.
          </li>
        </ul>

        <h2 id="result">What it looks like</h2>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · War room · Canvas</div>
            </div>
            <img
              src="/images/widgets/chart.png"
              alt="A line chart widget titled 5XX ERROR RATE FOR DISTRIBUTION E123ABC with incident window, AWS and live chips. The series starts at 14:00 near 0.2, climbs to between 1.4 and 2.6 from about 14:08 to 14:30, then drops back to about 0.3."
              loading="lazy"
            />
          </div>
          <figcaption>
            A CloudWatch chart on a war room canvas. It plots the 5xx error rate for E123ABC, an
            example CloudFront distribution, and the AWS chip names the source.
          </figcaption>
        </figure>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operation</th>
                <th>What comes back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">cloudwatch/listMetrics</td>
                <td>The metrics that exist: namespace, name and dimensions</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/getMetricStatistics</td>
                <td>One metric's statistic series over a window</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/getMetricData</td>
                <td>One or more metric queries or expressions over a window</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/describeLogGroups</td>
                <td>The log groups that exist</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/describeLogStreams</td>
                <td>The streams in one log group</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/filterLogEvents</td>
                <td>Log events from one group in a window, with an optional filter pattern</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/listEcsClusters, listEcsServices</td>
                <td>ECS clusters and the services running in each (Architecture map add-on)</td>
              </tr>
              <tr>
                <td className="mono">
                  cloudwatch/listLoadBalancers, listTargetGroups, describeTargetHealth
                </td>
                <td>Load balancers, their target groups and target health (Architecture map add-on)</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/describeServices</td>
                <td>ECS service task counts and deployments (Optional capabilities add-on)</td>
              </tr>
              <tr>
                <td className="mono">cloudwatch/lookupEvents</td>
                <td>CloudTrail management events in a window (Optional capabilities add-on)</td>
              </tr>
              <tr>
                <td className="mono">guardduty/listDetectors, listFindings, getFindings</td>
                <td>The region's detector, then finding ids, then full findings</td>
              </tr>
              <tr>
                <td className="mono">securityhub/getFindings</td>
                <td>ASFF findings, optionally filtered and sorted</td>
              </tr>
              <tr>
                <td className="mono">wafv2/listWebAcls</td>
                <td>Web ACLs in the REGIONAL or CLOUDFRONT scope</td>
              </tr>
              <tr>
                <td className="mono">wafv2/getSampledRequests</td>
                <td>Sampled requests for one Web ACL rule, from the last 3 hours only</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Each read returns AWS's own response, from the account the read names.
          These operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span>. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from AWS</h2>
        <p>
          A CloudWatch alarm can open a war room through SNS and a forwarding Lambda; see{' '}
          <a href="/integrations/cloudwatch-alerts">CloudWatch alerts</a>. GuardDuty, Security Hub
          and WAF findings cannot open a room yet.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Connect or Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              Landfall shows AWS's own message and saves nothing. Check that the role's trust
              policy is the one the wizard showed, with the same external id.
            </li>
            <li>
              <strong>This draft was regenerated since you loaded this page</strong> means another
              tab, or Start over, made a new external id. Choose Reload, then update the role's
              trust policy if it holds the old one.
            </li>
            <li>A role created a moment ago may still be propagating in IAM. Wait a minute and try again.</li>
            <li>
              <strong>IAM role setup unavailable</strong> means this Landfall deployment has no AWS
              identity of its own to assume your role with. Use static access keys instead.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The verification call proves authentication, not that telemetry exists. Check that
              the region on the connection matches where your CloudWatch data actually lives;
              metrics and log groups are regional, and a connection pointed at the wrong region
              reads as empty rather than failing.
            </li>
            <li>Run Test resource access to see whether the policy blocks metrics or logs.</li>
            <li>
              GuardDuty, Security Hub and WAF need the statement in step 4 on a wizard role.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">No AWS (CloudWatch) card under Context sources?</span>
          <p style={{ margin: 0 }}>
            An admin turned off the <strong>Use in investigations</strong> switch in the AWS card
            on the Integrations page. Turn it back on there.
          </p>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Authentication</td>
                <td>IAM role (recommended) or Static access keys</td>
              </tr>
              <tr>
                <td>External id</td>
                <td>
                  Generated for each role connection by the wizard or by{' '}
                  <span className="mono">landfall connect aws</span>; stored as a secret
                </td>
              </tr>
              <tr>
                <td>Region</td>
                <td>One AWS region per connection, required</td>
              </tr>
              <tr>
                <td>Role ARN</td>
                <td>
                  The role you created, for example{' '}
                  <span className="mono">arn:aws:iam::123456789012:role/landfall-readonly</span>;
                  required in role mode
                </td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  The <span className="mono">cloudwatch</span>,{' '}
                  <span className="mono">guardduty</span>, <span className="mono">securityhub</span>{' '}
                  and <span className="mono">wafv2</span> operations above
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Read-only, with no write operation. Wizard role: the six CloudWatch actions plus
                  the add-ons you chose, and the step 4 statement for security reads. CLI role:
                  AWS-managed <span className="mono">ReadOnlyAccess</span>
                </td>
              </tr>
              <tr>
                <td>Credentials</td>
                <td>
                  Role mode: short-lived STS credentials at read time, nothing long-lived stored.
                  Keys mode: the secret is held in Landfall's secret manager, never its database
                </td>
              </tr>
              <tr>
                <td>In your CloudTrail</td>
                <td>
                  Landfall's reads use the session name{' '}
                  <span className="mono">landfall-telemetry-read</span>
                </td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Delete the role, or the <span className="mono">landfall-onboarding</span>{' '}
                  CloudFormation stack the CLI created
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST {API_URL}/triggers</span>, for CloudWatch alarms (see{' '}
                  <a href="/integrations/cloudwatch-alerts">CloudWatch alerts</a>)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
