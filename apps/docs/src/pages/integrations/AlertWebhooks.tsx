import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function AlertWebhooksDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Alerting</div>
        <h1>Firing Datadog and Coralogix alerts into Landfall</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment a Datadog monitor or a
          Coralogix alert fires. It is not about reading telemetry — if you want the investigation
          agent to query your data once an incident already exists, see{' '}
          <a href="/integrations/coralogix">Connecting Coralogix</a> or{' '}
          <a href="/integrations/aws">Connecting AWS</a> instead. The two are independent, and
          most teams eventually set up both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Datadog / Coralogix</div>
            <div className="fn">alert fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Outbound webhook</div>
            <div className="fn">your JSON template</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Both platforms send outbound webhooks whose body is a{' '}
          <strong>template you write</strong>, not a fixed schema. That is the whole reason this
          page exists: Landfall can only map an alert it recognizes, so the JSON you paste into
          your platform has to carry the field names below. Get the template right once and every
          subsequent alert works; get it wrong and you will see a{' '}
          <span className="mono">422</span> with no incident created.
        </p>
        <p>
          Both platforms post to the same endpoint —{' '}
          <span className="mono">POST /triggers</span> — authenticated by a per-tenant bearer
          token. Landfall works out which platform sent the alert from the{' '}
          <em>shape</em> of the body, not from a URL path, a query parameter or a header, so there
          is one URL and one token for every source. The same endpoint also accepts CloudWatch
          alarms (see <a href="/integrations/cloudwatch-alerts">CloudWatch alerts</a>).
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin seat on your Landfall organization, to mint the ingest token below.</li>
          <li>
            Permission to add an outbound webhook in Datadog (
            <span className="mono">Integrations → Webhooks</span>) or Coralogix (
            <span className="mono">Integrations → Outbound Webhooks</span>).
          </li>
          <li>At least one monitor or alert already configured — this guide doesn't create one.</li>
        </ul>

        <h2 id="ingest-token">1. Mint a trigger ingest token</h2>
        <p>
          This doesn't have a settings-page UI yet, so it's two API calls, made once with your own
          Landfall account: sign in to get a session token, then use that session token to mint
          the actual ingest token.
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer $SESSION"`}
        </CodeBlock>
        <p>
          If your organization signs in through SSO instead, there is no password to hand curl:
          sign in normally in your browser, then open devtools and read{' '}
          <span className="mono">localStorage.getItem('landfall.accessToken')</span> for a session
          token to use as <span className="mono">$SESSION</span> above.
        </p>
        <div className="callout warn">
          <span className="callout-label">Shown exactly once</span>
          <p style={{ margin: 0 }}>
            The response is <span className="mono">{'{ "token": "…" }'}</span>. It is a separate,
            long-lived credential from the session token above, scoped to opening incidents in
            this one organization and nothing else. Landfall stores only its hash, so a lost token
            means minting a new one, which immediately invalidates the old one; there is no
            dual-valid window. The same token works for Datadog, Coralogix and CloudWatch — you do
            not need one per platform.
          </p>
        </div>

        <h2 id="datadog">2. Datadog</h2>
        <p>
          In Datadog, go to <span className="mono">Integrations → Webhooks</span> and add a new
          webhook. Datadog requires custom headers to be JSON, which is how the bearer token gets
          attached.
        </p>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Name</th>
                <td className="mono">landfall</td>
              </tr>
              <tr>
                <th>URL</th>
                <td className="mono">{API_URL}/triggers</td>
              </tr>
              <tr>
                <th>Custom headers</th>
                <td className="mono">
                  {'{ "Authorization": "Bearer <your ingest token>", "Content-Type": "application/json" }'}
                </td>
              </tr>
              <tr>
                <th>Encode as form</th>
                <td>Leave unchecked — Landfall expects a JSON body</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>Paste this into the Payload field:</p>
        <CodeBlock title="Datadog · Payload">
          {`{
  "title": "$ALERT_TITLE",
  "alert_type": "$ALERT_TYPE",
  "priority": "$ALERT_PRIORITY",
  "body": "$EVENT_MSG",
  "tags": ["service:$TAGS[service]"]
}`}
        </CodeBlock>
        <div className="callout warn">
          <span className="callout-label">Why the tags line looks like that</span>
          <p style={{ margin: 0 }}>
            The obvious version — <span className="mono">"tags": "$TAGS"</span> — does not work
            for entity resolution, and it fails <em>quietly</em>. Datadog renders{' '}
            <span className="mono">$TAGS</span> as a <strong>comma-separated string</strong>, not
            a JSON array, and Landfall only reads <span className="mono">tags</span> when it is
            genuinely an array. Your incident would still open, but with no service attached to
            it. The per-key form <span className="mono">$TAGS[service]</span> pulls one tag's
            value, and wrapping it in a literal array gives Landfall the shape it reads. If the
            monitor has no <span className="mono">service</span> tag the entry renders empty and
            is skipped — harmless. Add more entries (
            <span className="mono">"env:$TAGS[env]"</span>) if you want them carried as context.
          </p>
        </div>

        <h3 id="datadog-mapping">What Datadog's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Template field</th>
                <th>Datadog variable</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">title</td>
                <td className="mono">$ALERT_TITLE</td>
                <td>The incident title. Defaults to "Datadog alert" if absent.</td>
              </tr>
              <tr>
                <td className="mono">alert_type</td>
                <td className="mono">$ALERT_TYPE</td>
                <td>
                  Severity when no priority is set: <span className="mono">error</span> → sev2,{' '}
                  <span className="mono">warning</span> → sev3.
                </td>
              </tr>
              <tr>
                <td className="mono">priority</td>
                <td className="mono">$ALERT_PRIORITY</td>
                <td>
                  Severity, and it wins over <span className="mono">alert_type</span>:{' '}
                  <span className="mono">P1</span>→sev1, <span className="mono">P2</span>→sev2,{' '}
                  <span className="mono">P3</span>→sev3, <span className="mono">P4</span>/
                  <span className="mono">P5</span>→sev4.
                </td>
              </tr>
              <tr>
                <td className="mono">body</td>
                <td className="mono">$EVENT_MSG</td>
                <td>The summary line on the incident's first timeline event.</td>
              </tr>
              <tr>
                <td className="mono">tags</td>
                <td className="mono">$TAGS[key]</td>
                <td>
                  Entity context. A <span className="mono">service:&lt;name&gt;</span> entry
                  resolves the incident to that service.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Landfall recognizes a body as Datadog's when it carries an{' '}
          <span className="mono">alert_type</span> string or a <span className="mono">tags</span>{' '}
          array, so keep at least <span className="mono">alert_type</span> in the template even if
          you drop everything else.
        </p>

        <h2 id="coralogix">3. Coralogix</h2>
        <p>
          In Coralogix, go to{' '}
          <span className="mono">Integrations → Outbound Webhooks → Generic Webhook</span>, then
          attach the webhook to the alerts you want to open incidents.
        </p>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Name</th>
                <td className="mono">landfall</td>
              </tr>
              <tr>
                <th>URL</th>
                <td className="mono">{API_URL}/triggers</td>
              </tr>
              <tr>
                <th>Method</th>
                <td className="mono">POST</td>
              </tr>
              <tr>
                <th>Headers</th>
                <td className="mono">
                  {'{ "Authorization": "Bearer <your ingest token>", "Content-Type": "application/json" }'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>Paste this into the webhook body:</p>
        <CodeBlock title="Coralogix · Body">
          {`{
  "alertName": "$ALERT_NAME",
  "severity": "$EVENT_SEVERITY",
  "applicationName": "$APPLICATION_NAME",
  "subsystemName": "$SUBSYSTEM_NAME",
  "query": "$QUERY_TEXT"
}`}
        </CodeBlock>

        <h3 id="coralogix-mapping">What Coralogix's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Template field</th>
                <th>Coralogix placeholder</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">alertName</td>
                <td className="mono">$ALERT_NAME</td>
                <td>The incident title. Defaults to "Coralogix alert" if absent.</td>
              </tr>
              <tr>
                <td className="mono">severity</td>
                <td className="mono">$EVENT_SEVERITY</td>
                <td>
                  <span className="mono">Critical</span>→sev1,{' '}
                  <span className="mono">Error</span>→sev2, everything else (
                  <span className="mono">Warning</span>, <span className="mono">Info</span>)→sev3.
                  Case doesn't matter.
                </td>
              </tr>
              <tr>
                <td className="mono">applicationName</td>
                <td className="mono">$APPLICATION_NAME</td>
                <td>The service the incident is about.</td>
              </tr>
              <tr>
                <td className="mono">subsystemName</td>
                <td className="mono">$SUBSYSTEM_NAME</td>
                <td>
                  Carried as context; used as the service if{' '}
                  <span className="mono">applicationName</span> is empty.
                </td>
              </tr>
              <tr>
                <td className="mono">query</td>
                <td className="mono">$QUERY_TEXT</td>
                <td>The signal, shown in the incident's summary line.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="callout tip">
          <span className="callout-label">Metric alerts</span>
          <p style={{ margin: 0 }}>
            <span className="mono">$QUERY_TEXT</span> is empty for some metric alerts. Add{' '}
            <span className="mono">"metricName": "$METRIC_KEY"</span> to the body — Landfall falls
            back to it when there is no query, and it also feeds severity heuristics.
          </p>
        </div>
        <p>
          Recognition needs at least one of <span className="mono">alertName</span>,{' '}
          <span className="mono">applicationName</span> or{' '}
          <span className="mono">subsystemName</span> to be present and non-empty. A body carrying
          only generic fields like <span className="mono">severity</span> or{' '}
          <span className="mono">query</span> is deliberately <em>not</em> accepted as Coralogix —
          those names are too common to prove where the alert came from, and guessing would mean
          filing someone else's payload as a Coralogix incident.
        </p>

        <h2 id="test-it">4. Test it</h2>
        <p>
          Both platforms have a "test" button that sends the template with placeholder values,
          which is worth clicking. To check the mapping itself, post a realistic filled-in body
          yourself — this is exactly what your platform will send once the placeholders render:
        </p>
        <CodeBlock title="Terminal · Datadog worked example">
          {`curl -i -X POST ${API_URL}/triggers \\
  -H "Authorization: Bearer <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "[P2] 5xx rate above 2% on web-edge",
    "alert_type": "error",
    "priority": "P2",
    "body": "5xx rate 4.1% over the last 5 minutes, threshold 2%.",
    "tags": ["service:web-edge"]
  }'`}
        </CodeBlock>
        <p>
          Opens an incident titled <span className="mono">[P2] 5xx rate above 2% on web-edge</span>{' '}
          at <span className="mono">sev2</span> (from <span className="mono">P2</span>), about the
          service <span className="mono">web-edge</span>.
        </p>
        <CodeBlock title="Terminal · Coralogix worked example">
          {`curl -i -X POST ${API_URL}/triggers \\
  -H "Authorization: Bearer <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "alertName": "Checkout error spike",
    "severity": "Critical",
    "applicationName": "checkout",
    "subsystemName": "payments",
    "query": "level:error AND service:checkout"
  }'`}
        </CodeBlock>
        <p>
          Opens an incident titled <span className="mono">Checkout error spike</span> at{' '}
          <span className="mono">sev1</span> (from <span className="mono">Critical</span>), about
          the service <span className="mono">checkout</span>.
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
                <td className="mono">401</td>
                <td>
                  The token is missing, malformed or no longer current. Minting a new ingest token
                  invalidates the previous one — check you pasted the latest.
                </td>
              </tr>
              <tr>
                <td className="mono">422</td>
                <td>
                  The body matched none of the three known shapes, and no incident was created.
                  Almost always a template that lost its identifying fields — keep{' '}
                  <span className="mono">alert_type</span> for Datadog, and one of{' '}
                  <span className="mono">alertName</span>/
                  <span className="mono">applicationName</span>/
                  <span className="mono">subsystemName</span> for Coralogix.
                </td>
              </tr>
              <tr>
                <td>An incident opens, but with no service on it</td>
                <td>
                  For Datadog, the <span className="mono">"tags": "$TAGS"</span> mistake above. For
                  Coralogix, an empty <span className="mono">$APPLICATION_NAME</span> — check the
                  alert actually filters on an application.
                </td>
              </tr>
              <tr>
                <td>A malformed-JSON error from your platform</td>
                <td>
                  Usually a free-text placeholder (<span className="mono">$EVENT_MSG</span>,{' '}
                  <span className="mono">$ALERT_DESCRIPTION</span>) whose content contains a
                  newline or a quote. Drop that field from the template to confirm, then add it
                  back last.
                </td>
              </tr>
              <tr>
                <td>Two incidents for one problem</td>
                <td>
                  Every delivery opens its own incident: there is no dedup and no auto-close on
                  recovery. If your monitor notifies on both trigger and recovery, restrict the
                  webhook to the trigger transition in the platform.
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
                  identifies the organization directly; there is no org path parameter
                </td>
              </tr>
              <tr>
                <th>Mint a token</th>
                <td className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/ingest-token</td>
              </tr>
              <tr>
                <th>Accepted shapes</th>
                <td>Datadog webhook, Coralogix alert, CloudWatch alarm — one endpoint, one token</td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>Opens one new incident: no dedup, no auto-close on recovery</td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422, no incident created; a missing or invalid token is a uniform 401</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
