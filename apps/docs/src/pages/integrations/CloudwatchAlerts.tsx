import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function CloudwatchAlertsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · CloudWatch</div>
        <h1>Opening a war room from a CloudWatch alarm</h1>
        <p className="lead">
          When a CloudWatch alarm goes into <span className="mono">ALARM</span>, Landfall opens a
          war room for it, or attaches to the room that alarm already has open. The alarm reaches
          Landfall through SNS and a small forwarding Lambda.
        </p>
        <p>
          This page is not about reading telemetry; see{' '}
          <a href="/integrations/aws">Connecting AWS to Landfall</a>. The two are independent.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">CloudWatch alarm</div>
            <div className="fn">state change</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">SNS → Lambda</div>
            <div className="fn">forwards the alarm JSON</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Landfall accepts an automated trigger on <span className="mono">POST /triggers</span>,
          the same public ingest endpoint Datadog, Coralogix and Sentry use. It is authenticated
          by your organization's bearer ingest token, which identifies the organization. Landfall
          recognizes a CloudWatch alarm by an <span className="mono">AlarmName</span> or{' '}
          <span className="mono">NewStateValue</span> string at the top level of the body, which
          is the JSON CloudWatch publishes to an SNS topic on an alarm action.
        </p>
        <p>
          The alarm's ARN is its identity, so one alarm keeps to one room while that room is
          open. Plain SNS HTTPS subscriptions can't attach an{' '}
          <span className="mono">Authorization</span> header, so the recipe below puts a small
          forwarding Lambda between SNS and Landfall.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin seat on your Landfall organization, to mint the ingest token.</li>
          <li>
            AWS credentials that can create an SNS topic, a Lambda function and its execution
            role.
          </li>
          <li>At least one CloudWatch alarm already configured. This guide doesn't create one.</li>
          <li>The Lambda runs on Node.js 20 or later, which has a built-in fetch.</li>
        </ul>

        <h2 id="ingest-token">1. Mint the ingest token</h2>
        <p>
          If you already minted one for Datadog, Coralogix or Sentry, reuse it. The same token
          works for every source on this endpoint. The token has no screen in the app yet, so it
          is two API calls, made once with your own Landfall account.
        </p>
        <ol className="steps">
          <li>
            <h3>Get a session token or an API key</h3>
            <p>
              If your organization signs in with email and password, sign in with curl:
            </p>
            <CodeBlock title="Terminal">
              {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org>"}' \\
  | jq -r .accessToken)`}
            </CodeBlock>
            <p>
              If your organization signs in through SSO, there is no password to hand curl.
              Create a personal API key instead, under{' '}
              <strong>Your settings → API keys → New key</strong>. The key starts with{' '}
              <span className="mono">lf_key_</span> and is shown once. Use the whole key as{' '}
              <span className="mono">$SESSION</span>.
            </p>
            <CodeBlock title="Terminal">{`SESSION='<the whole key, starting lf_key_>'`}</CodeBlock>
            <p>
              Either way the credential acts as you, so you must be an admin of the organization.
              Revoke the API key from the same panel afterwards if you made it only for this.
            </p>
          </li>
          <li>
            <h3>POST /o/&lt;your-org&gt;/triggers/ingest-token</h3>
            <CodeBlock title="Terminal">
              {`curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer $SESSION"`}
            </CodeBlock>
          </li>
        </ol>
        <div className="callout warn">
          <span className="callout-label">Shown exactly once</span>
          <p style={{ margin: 0 }}>
            The response is <span className="mono">{'{ "token": "…" }'}</span>. It is a separate,
            long-lived credential, scoped to opening incidents in this one organization and
            nothing else. Landfall stores only its hash, so a lost token means minting a new one,
            which immediately invalidates the old one; there is no dual-valid window. Keep it out
            of the Lambda's code.
          </p>
        </div>

        <h2 id="point-cloudwatch">2. Point CloudWatch at Landfall</h2>
        <ol className="steps">
          <li>
            <h3>aws sns create-topic</h3>
            <p>
              If your alarms already notify an SNS topic, skip this and reuse that topic.
            </p>
            <CodeBlock title="Terminal">{`aws sns create-topic --name landfall-incident-triggers`}</CodeBlock>
          </li>
          <li>
            <h3>Add the topic to your alarm's actions</h3>
            <p>
              <span className="mono">--alarm-actions</span> notifies the topic when the alarm
              goes into <span className="mono">ALARM</span>. Add the same topic to{' '}
              <span className="mono">--ok-actions</span> if you want recoveries recorded on the
              room, and to <span className="mono">--insufficient-data-actions</span> if you want
              missing data noted there too.
            </p>
            <CodeBlock title="Terminal">
              {`aws cloudwatch put-metric-alarm --alarm-name <your-alarm> \\
  --alarm-actions <the topic arn> \\
  --ok-actions <the topic arn> \\
  <the rest of your existing alarm definition>`}
            </CodeBlock>
          </li>
          <li>
            <h3>Deploy the forwarder Lambda</h3>
            <p>
              The function forwards the alarm's own JSON unchanged. It already carries every
              field Landfall reads.
            </p>
            <CodeBlock title="index.mjs">
              {`export const handler = async (event) => {
  const token = process.env.LANDFALL_INGEST_TOKEN;

  for (const record of event.Records) {
    // CloudWatch's own alarm-notification JSON, already the shape Landfall
    // expects, forwarded as-is rather than re-parsed or rebuilt.
    const alarmPayload = record.Sns.Message;

    const res = await fetch('${API_URL}/triggers', {
      method: 'POST',
      headers: {
        Authorization: \`Bearer \${token}\`,
        'Content-Type': 'application/json',
      },
      body: alarmPayload,
    });

    if (!res.ok) {
      // Log and move on: one bad delivery shouldn't fail the whole batch.
      console.error('Landfall trigger ingest failed', res.status, await res.text());
    }
  }
};`}
            </CodeBlock>
            <CodeBlock title="Terminal">
              {`zip function.zip index.mjs

aws lambda create-function --function-name landfall-trigger-forwarder \\
  --runtime nodejs20.x --handler index.handler --zip-file fileb://function.zip \\
  --role <an execution role with basic Lambda logging permissions> \\
  --environment "Variables={LANDFALL_INGEST_TOKEN=<the token from step 1>}"

aws lambda add-permission --function-name landfall-trigger-forwarder \\
  --statement-id sns-invoke --action lambda:InvokeFunction \\
  --principal sns.amazonaws.com --source-arn <the topic arn>

aws sns subscribe --topic-arn <the topic arn> \\
  --protocol lambda --notification-endpoint <the function arn just created>`}
            </CodeBlock>
          </li>
        </ol>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>URL</th>
                <td className="mono">POST {API_URL}/triggers</td>
              </tr>
              <tr>
                <th>Header</th>
                <td className="mono">Authorization: Bearer &lt;your ingest token&gt;</td>
              </tr>
              <tr>
                <th>Body</th>
                <td>
                  The SNS record's <span className="mono">Message</span>, unchanged
                </td>
              </tr>
              <tr>
                <th>States</th>
                <td>
                  <span className="mono">ALARM</span>, and optionally <span className="mono">OK</span>{' '}
                  and <span className="mono">INSUFFICIENT_DATA</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="mapping">What CloudWatch's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>CloudWatch field</th>
                <th>In Landfall</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">AlarmName</td>
                <td>The incident title</td>
              </tr>
              <tr>
                <td className="mono">AlarmArn</td>
                <td>
                  The alarm's identity. Without it, <span className="mono">AWSAccountId</span>,{' '}
                  <span className="mono">Region</span> and <span className="mono">AlarmName</span>{' '}
                  together
                </td>
              </tr>
              <tr>
                <td className="mono">NewStateValue</td>
                <td>
                  <span className="mono">ALARM</span> opens or repeats,{' '}
                  <span className="mono">OK</span> is a recovery,{' '}
                  <span className="mono">INSUFFICIENT_DATA</span> is recorded as no data
                </td>
              </tr>
              <tr>
                <td className="mono">NewStateReason</td>
                <td>The summary on the incident's first timeline event</td>
              </tr>
              <tr>
                <td className="mono">StateChangeTime</td>
                <td>When it happened; with the state, it also identifies this one delivery</td>
              </tr>
              <tr>
                <td className="mono">Trigger.MetricName</td>
                <td>
                  The severity hint: a name containing <span className="mono">5xx</span> or{' '}
                  <span className="mono">error</span> proposes SEV2, anything else SEV3
                </td>
              </tr>
              <tr>
                <td className="mono">Trigger.Dimensions</td>
                <td>
                  The incident's entity. A <span className="mono">DistributionId</span> dimension
                  names a CloudFront distribution, a <span className="mono">TargetGroup</span> or{' '}
                  <span className="mono">LoadBalancer</span> a target group, and a{' '}
                  <span className="mono">Service</span> or <span className="mono">ServiceName</span>{' '}
                  a service
                </td>
              </tr>
              <tr>
                <td className="mono">Trigger.Threshold</td>
                <td>Recorded in the severity basis of a SEV2 proposal</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="test-it">3. Test it</h2>
        <p>Publish a test notification straight to the topic:</p>
        <CodeBlock title="Terminal · Worked example">
          {`aws sns publish --topic-arn <the topic arn> \\
  --message '{
    "AlarmName": "landfall-test-alarm",
    "NewStateValue": "ALARM",
    "NewStateReason": "Threshold crossed",
    "StateChangeTime": "2026-01-01T00:00:00.000Z",
    "Trigger": {
      "MetricName": "5xxErrorRate",
      "Namespace": "AWS/CloudFront",
      "Dimensions": [{ "name": "DistributionId", "value": "E123ABC" }]
    }
  }'`}
        </CodeBlock>
        <p>
          Within a few seconds a new incident titled{' '}
          <span className="mono">landfall-test-alarm</span> appears in your organization's
          Incidents list with the <strong>AWS CloudWatch</strong> badge, proposed at SEV2 because
          the metric name contains 5xx. The incident is about CloudFront distribution{' '}
          <span className="mono">E123ABC</span>, its first timeline event carries the reason{' '}
          <span className="mono">Threshold crossed</span>, and the proposed severity records its
          basis, <span className="mono">cloudwatch state=ALARM metric=5xxErrorRate</span>.
          Publish the same message again and nothing new is recorded, because the same state
          change time and state mark it as a redelivery.
        </p>
        <p>
          Then test a real alarm end to end, for example with{' '}
          <span className="mono">
            aws cloudwatch set-alarm-state --alarm-name &lt;your-alarm&gt; --state-value ALARM
            --state-reason "Testing Landfall"
          </span>
          .
        </p>
        <p>
          With AWS also connected as a source, Beacon can chart the alarm's metric inside the
          room.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · War room · Acme 42</div>
            </div>
            <img
              src="/images/widgets/info-panel.png"
              alt="A war room for incident Acme 42 in the Acme org, SEV2 and investigating. The canvas shows a 5xx rate chart for eu-west-1 and us-east-1 with a deploy v2.14.0 marker and an alert line at 4.5%. The widget Info panel on the right lists Source AWS CloudWatch, Operation getMetricData, Account 123456789012, and a query with namespace AWS/CloudFront, metricName 5xxErrorRate and stat Average."
              loading="lazy"
            />
          </div>
          <figcaption>
            A room in the demo org Acme. The Info panel of Beacon's chart names AWS CloudWatch as
            the source and reads the same CloudFront 5xxErrorRate metric as the test alarm above.
            123456789012 is an example account. The alarm trigger opens the room; charting the
            metric needs the AWS connection.
          </figcaption>
        </figure>

        <h2 id="repeats">Repeats and recovery</h2>
        <p>
          The alarm's ARN is the attach identity. While a room for that alarm is open, a later{' '}
          <span className="mono">ALARM</span> is recorded on it as a repeat and opens nothing new.
          An <span className="mono">OK</span> is recorded on that room as a recovery and never
          opens an incident. <span className="mono">INSUFFICIENT_DATA</span> is recorded on an
          open room, or ignored when there is none. A redelivered message, with the same state
          change time and state, is recognized and not recorded twice.
        </p>
        <p>
          A recovery never resolves the room. The alarm clearing is a fact about the alarm, and
          closing the war room is a person's decision. Once a person resolves the room, the
          alarm's next <span className="mono">ALARM</span> opens a new one. An{' '}
          <span className="mono">ALARM</span> that would open a room while an active maintenance
          window matches it is suppressed, and no room opens.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>What you see</th>
                <th>What it means</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">401 Missing trigger ingest token</td>
                <td>
                  The request had no <span className="mono">Authorization</span> header. Check the
                  Lambda's <span className="mono">LANDFALL_INGEST_TOKEN</span> variable.
                </td>
              </tr>
              <tr>
                <td className="mono">401 Invalid trigger ingest token</td>
                <td>
                  The token is wrong, or a newer mint replaced it. The two look the same. Mint a
                  new token and update the Lambda.
                </td>
              </tr>
              <tr>
                <td className="mono">422 Unrecognized trigger payload</td>
                <td>
                  The body has neither <span className="mono">AlarmName</span> nor{' '}
                  <span className="mono">NewStateValue</span>. Check that the Lambda forwards{' '}
                  <span className="mono">record.Sns.Message</span>, not the whole SNS record. No
                  incident is created.
                </td>
              </tr>
              <tr>
                <td className="mono">"outcome": "ignored", "reason": "no-open-incident"</td>
                <td>
                  An <span className="mono">OK</span> or{' '}
                  <span className="mono">INSUFFICIENT_DATA</span> arrived and that alarm has no
                  open room
                </td>
              </tr>
              <tr>
                <td className="mono">"outcome": "suppressed"</td>
                <td>An active maintenance window matched the alarm, so no room opened</td>
              </tr>
              <tr>
                <td>Nothing arrives at all</td>
                <td>
                  The alarm does not list the topic for that state, or the Lambda is not
                  subscribed to the topic or lacks the invoke permission. The function's own logs
                  show a <span className="mono">Landfall trigger ingest failed</span> line for any
                  delivery Landfall refused.
                </td>
              </tr>
              <tr>
                <td>Two rooms for one alarm</td>
                <td>
                  The first room was resolved before the second <span className="mono">ALARM</span>,
                  or a hand-built payload without <span className="mono">AlarmArn</span> changed
                  its account, region or name between sends
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Endpoint</th>
                <td className="mono">POST {API_URL}/triggers</td>
              </tr>
              <tr>
                <th>Auth</th>
                <td>
                  <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span>{' '}
                  identifies the organization directly; there is no separate org path parameter
                </td>
              </tr>
              <tr>
                <th>Issue or rotate</th>
                <td>
                  <span className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/ingest-token</span>{' '}
                  as an admin. Shown once; minting again invalidates the previous token
                </td>
              </tr>
              <tr>
                <th>Recognized by</th>
                <td>
                  An <span className="mono">AlarmName</span> or{' '}
                  <span className="mono">NewStateValue</span> string at the top level of the body
                </td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td>
                  <span className="mono">AlarmArn</span>, or{' '}
                  <span className="mono">AWSAccountId</span> + <span className="mono">Region</span>{' '}
                  + <span className="mono">AlarmName</span> when the ARN is missing
                </td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>
                  <span className="mono">ALARM</span> opens a room (201) or attaches to the open
                  one (200). <span className="mono">OK</span> records a recovery and{' '}
                  <span className="mono">INSUFFICIENT_DATA</span> records no data, on an open
                  room only. Never auto-resolves
                </td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422, no incident created; a missing or invalid token is a 401</td>
              </tr>
              <tr>
                <th>Incident badge</th>
                <td>AWS CloudWatch</td>
              </tr>
              <tr>
                <th>Also accepts</th>
                <td>
                  Datadog, Coralogix and Sentry payloads on the same endpoint with the same token.
                  See <a href="/integrations/datadog#trigger">Datadog</a>,{' '}
                  <a href="/integrations/coralogix#trigger">Coralogix</a> and{' '}
                  <a href="/triggering/sentry">Sentry</a>.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          How every trigger shares this pipeline:{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
