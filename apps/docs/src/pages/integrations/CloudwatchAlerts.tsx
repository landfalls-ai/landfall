import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api-dev.landfalls.ai';

export function CloudwatchAlertsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Alerting</div>
        <h1>Firing CloudWatch alarms into Landfall</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment a CloudWatch alarm fires
          — not about reading telemetry. If you want the investigation agent to query CloudWatch
          metrics and logs once an incident already exists, see{' '}
          <a href="/integrations/aws">Connecting AWS to Landfall</a> instead; the two are
          independent and most teams eventually set up both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">CloudWatch alarm</div>
            <div className="fn">state change</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">SNS → Lambda</div>
            <div className="fn">forwards the alarm</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Landfall accepts an automated trigger on <span className="mono">POST /triggers</span> —
          the same public ingest endpoint a Datadog webhook uses, authenticated by a per-tenant
          bearer token rather than a signature. It recognizes a CloudWatch alarm payload by shape
          (an <span className="mono">AlarmName</span> and{' '}
          <span className="mono">NewStateValue</span> at the top level — the exact JSON CloudWatch
          publishes to an SNS topic on an alarm action) and opens a new incident from it: title,
          severity hint, and the metric/namespace/dimensions as entity context, all as provenance
          on the incident's first timeline event.
        </p>
        <p>
          Plain SNS HTTPS subscriptions can't attach an{' '}
          <span className="mono">Authorization</span> header, so the recipe below uses a small
          forwarding Lambda between SNS and Landfall — the standard pattern for exactly this gap,
          and about ten lines of code with nothing to maintain.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>AWS credentials that can create an SNS topic, a Lambda function, and its execution role.</li>
          <li>An admin seat on your Landfall organization, to mint the ingest token below.</li>
          <li>At least one CloudWatch alarm already configured (this guide doesn't create one).</li>
        </ul>

        <h2 id="ingest-token">1. Mint a trigger ingest token</h2>
        <p>
          This doesn't have a settings-page UI yet — it's one API call, made once. While signed in
          to Landfall in your browser, open devtools and read your session token from{' '}
          <span className="mono">localStorage</span>:
        </p>
        <CodeBlock title="Browser devtools console">
          {"localStorage.getItem('landfall.accessToken')"}
        </CodeBlock>
        <p>
          Then use it for a single admin-only call that mints the trigger ingest token — a
          separate, long-lived credential, scoped to opening incidents in this one organization
          and nothing else:
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer <the session token you just copied>"`}
        </CodeBlock>
        <div className="callout warn">
          <span className="callout-label">Shown exactly once</span>
          <p style={{ margin: 0 }}>
            The response is <span className="mono">{'{ "token": "…" }'}</span> — Landfall stores
            only its hash, so a lost token means minting a new one (which immediately invalidates
            the old one; there's no dual-valid window). Save it in AWS Secrets Manager or SSM
            Parameter Store, not in the Lambda's source.
          </p>
        </div>

        <h2 id="sns-topic">2. Create an SNS topic and subscribe your alarms to it</h2>
        <p>
          Standard CloudWatch alarm setup — if you already have an SNS topic your alarms notify,
          skip to the next step and reuse it.
        </p>
        <CodeBlock title="Terminal">
          {`aws sns create-topic --name landfall-incident-triggers

aws cloudwatch put-metric-alarm --alarm-name <your-alarm> \\
  --alarm-actions <the topic arn just created> \\
  # ...the rest of your existing alarm definition`}
        </CodeBlock>

        <h2 id="forwarder">3. Deploy the forwarder Lambda</h2>
        <p>
          Subscribed to the SNS topic, forwarding the alarm's own JSON straight through — no
          reshaping needed, since it already carries the exact fields Landfall expects.
        </p>
        <CodeBlock title="index.mjs">
          {`export const handler = async (event) => {
  const token = process.env.LANDFALL_INGEST_TOKEN;

  for (const record of event.Records) {
    // CloudWatch's own alarm-notification JSON, already the shape Landfall
    // expects — forwarded as-is, not re-parsed or rebuilt.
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
      // Log and move on — one bad delivery shouldn't fail the whole batch.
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
  --principal sns.amazonaws.com --source-arn <the topic arn from step 2>

aws sns subscribe --topic-arn <the topic arn from step 2> \\
  --protocol lambda --notification-endpoint <the function arn just created>`}
        </CodeBlock>
        <div className="callout tip">
          <span className="callout-label">Only want ALARM state, not every OK recovery too?</span>
          <p style={{ margin: 0 }}>
            Landfall has no way to know an <span className="mono">OK</span> notification is the
            recovery for an alarm it already opened — every delivery becomes its own new incident,
            there's no automatic linking or closing. Add a one-line filter in the handler (
            <span className="mono">
              if (JSON.parse(alarmPayload).NewStateValue !== 'ALARM') continue;
            </span>
            ) if you'd rather only open incidents on the way into an alarm state, not out of it.
          </p>
        </div>

        <h2 id="test-it">4. Test it</h2>
        <p>Publish a test notification straight to the topic and confirm an incident appears:</p>
        <CodeBlock title="Terminal">
          {`aws sns publish --topic-arn <the topic arn from step 2> \\
  --message '{
    "AlarmName": "landfall-test-alarm",
    "NewStateValue": "ALARM",
    "NewStateReason": "Threshold crossed",
    "StateChangeTime": "2026-01-01T00:00:00.000Z",
    "Trigger": { "MetricName": "5xxErrorRate", "Namespace": "AWS/CloudFront" }
  }'`}
        </CodeBlock>
        <p>
          A new incident opens in your organization within a few seconds, titled{' '}
          <span className="mono">landfall-test-alarm</span>, with the metric and namespace above
          carried as entity context. Trigger a real alarm (or force one) once this works to
          confirm the end-to-end path.
        </p>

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
                  <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span> —
                  identifies the organization; there is no separate org path parameter
                </td>
              </tr>
              <tr>
                <th>Body</th>
                <td>
                  CloudWatch's own alarm-notification JSON (the SNS <span className="mono">Message</span>{' '}
                  content), forwarded unmodified
                </td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>Opens one new incident — no dedup, no auto-close on recovery</td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422, no incident created; a missing or invalid token is a uniform 401</td>
              </tr>
              <tr>
                <th>Also accepts</th>
                <td>
                  A Datadog webhook payload on the same endpoint with the same token — this isn't
                  a CloudWatch-only surface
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
