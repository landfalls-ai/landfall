import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function CoralogixTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Coralogix</div>
        <h1>Opening a war room from a Coralogix alert</h1>
        <p className="lead">
          A Coralogix outbound webhook can open a Landfall incident the moment an alert fires. This
          page is not about reading telemetry; for that, see{' '}
          <a href="/integrations/coralogix">Connecting Coralogix to Landfall</a>. The two are
          independent.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Coralogix</div>
            <div className="fn">alert fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Outbound webhook</div>
            <div className="fn">POST /triggers</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Coralogix posts each alert to <span className="mono">POST {API_URL}/triggers</span> with
          the header <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span>. The
          token belongs to one organization and decides where the incident opens, so the URL
          carries no organization name. A missing or unknown token gets a 401 and opens nothing.
        </p>
        <p>
          CloudWatch, Datadog and Sentry alerts use the same endpoint and the same token. Landfall
          tells them apart by the body. A body with a non-empty{' '}
          <span className="mono">alertName</span>, <span className="mono">alert_severity</span>,{' '}
          <span className="mono">applicationName</span>, <span className="mono">subsystemName</span>{' '}
          or <span className="mono">logQuery</span> is read as Coralogix's. CloudWatch and Datadog
          are checked first, so a body that also carries an <span className="mono">alert_type</span>{' '}
          string or a <span className="mono">tags</span> array is read as Datadog's.
        </p>
        <p>
          A Coralogix delivery carries no alert identity, so nothing attaches. Every delivery opens
          its own incident.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An owner or admin of your Landfall organization, to mint the ingest token.</li>
          <li>
            <span className="mono">curl</span> and <span className="mono">jq</span>, for the two
            calls in step 1.
          </li>
          <li>
            In Coralogix, access to Integrations → Outbound Webhooks and to the alerts that should
            open incidents.
          </li>
          <li>
            Optional: the <a href="/integrations/coralogix">Coralogix source connection</a>, so
            Beacon can query the logs the alert came from.
          </li>
        </ul>

        <h2 id="ingest-token">1. Mint the ingest token</h2>
        <p>
          No screen issues this token yet, so it is two calls made with your own Landfall account.
          The first signs in, the second issues the token. If you already minted one for
          CloudWatch, Datadog or Sentry, reuse it. One token serves every source on this endpoint.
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
          The answer is <span className="mono">{'{"token": "<64 hex characters>"}'}</span>. It is
          shown once, and Landfall keeps only a hash of it. A personal API key for this
          organization (Your settings → API keys) can stand in for{' '}
          <span className="mono">$SESSION</span>.
        </p>
        <p>
          Minting again replaces the token at once, and the old one stops working everywhere it
          was set, so update every webhook that uses it. Each issue is recorded in the audit log as{' '}
          <span className="mono">trigger.ingest_token.issued</span>.
        </p>

        <h2 id="point-coralogix">2. Point Coralogix at Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Outbound Webhooks → Generic Webhook</h3>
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
            <CodeBlock title="Webhook body">
              {`{
  "alertName": "$ALERT_NAME",
  "severity": "$EVENT_SEVERITY",
  "applicationName": "$APPLICATION_NAME",
  "subsystemName": "$SUBSYSTEM_NAME",
  "query": "$QUERY_TEXT"
}`}
            </CodeBlock>
            <div className="callout tip">
              <span className="callout-label">Metric alerts</span>
              <p style={{ margin: 0 }}>
                <span className="mono">$QUERY_TEXT</span> is empty for some metric alerts.
                Landfall reads <span className="mono">query</span> first and does not skip an empty
                one, so give metric alerts a second webhook whose body has{' '}
                <span className="mono">"metricName": "$METRIC_KEY"</span> in place of{' '}
                <span className="mono">"query"</span>. Landfall falls back to{' '}
                <span className="mono">metricName</span> when the body has no query.
              </p>
            </div>
          </li>
          <li>
            <h3>Attach it to your alerts</h3>
            <p>
              In each alert that should open an incident, add the <span className="mono">landfall</span>{' '}
              webhook to its notifications.
            </p>
          </li>
        </ol>

        <h3 id="mapping">What Coralogix's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Body field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">alertName</td>
                <td>The incident title. "Coralogix alert" when the field is missing.</td>
              </tr>
              <tr>
                <td className="mono">severity</td>
                <td>
                  A value starting with <span className="mono">crit</span> is sev1, one starting
                  with <span className="mono">err</span> or <span className="mono">high</span> is
                  sev2, anything else (<span className="mono">Warning</span>,{' '}
                  <span className="mono">Info</span>) sev3. Case does not matter.
                </td>
              </tr>
              <tr>
                <td className="mono">applicationName</td>
                <td>The service the incident is about.</td>
              </tr>
              <tr>
                <td className="mono">subsystemName</td>
                <td>
                  The service only when the body has no <span className="mono">applicationName</span>{' '}
                  field at all; otherwise kept as context. An{' '}
                  <span className="mono">applicationName</span> that renders empty leaves the
                  incident with no service.
                </td>
              </tr>
              <tr>
                <td className="mono">query</td>
                <td>
                  The signal, shown in the incident's summary line as{' '}
                  <span className="mono">&lt;title&gt; (signal: &lt;query&gt;)</span>.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          A body counts as Coralogix's only when one of <span className="mono">alertName</span>,{' '}
          <span className="mono">alert_severity</span>, <span className="mono">applicationName</span>,{' '}
          <span className="mono">subsystemName</span> or <span className="mono">logQuery</span> is
          present and non-empty. A body with only generic fields such as{' '}
          <span className="mono">severity</span> or <span className="mono">query</span> is
          rejected on purpose. Those names are too common to prove where the alert came from, and
          a guess would file someone else's payload as a Coralogix incident.
        </p>

        <h2 id="test-it">3. Test it</h2>
        <p>
          Send one alert by hand. This body is what the template above looks like once Coralogix
          fills it in:
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers \\
  -H "Authorization: Bearer <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "alertName": "Checkout error rate above 5%",
    "severity": "Error",
    "applicationName": "checkout",
    "subsystemName": "api",
    "query": "level:error"
  }'`}
        </CodeBlock>
        <p>
          The answer is <span className="mono">201</span> with{' '}
          <span className="mono">"outcome": "opened"</span>,{' '}
          <span className="mono">{'"entity": {"kind": "service", "id": "checkout"}'}</span>,{' '}
          <span className="mono">"proposedSeverity": "sev2"</span> from{' '}
          <span className="mono">Error</span>, and a <span className="mono">workspaceUrl</span>{' '}
          that opens the room. The new row in Incidents carries the Coralogix badge. Send the same
          body again and a second incident opens. The incidents are real, so resolve them when you
          are done.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <ul>
          <li>
            <strong>Attach identity</strong>: none. Coralogix deliveries carry no alert id
            Landfall reads, so it cannot tell a repeat from a new alert.
          </li>
          <li>
            <strong>Repeat</strong>: every delivery opens a new incident, including a second
            notification for an alert that is still firing.
          </li>
          <li>
            <strong>Recovery</strong>: Landfall records no recovery for Coralogix. If an alert
            notifies this webhook when it resolves, that delivery opens another incident too.
          </li>
          <li>Landfall never resolves a room on its own. A person resolves it.</li>
        </ul>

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
                <td>
                  <span className="mono">401</span> Missing trigger ingest token
                </td>
                <td>
                  Coralogix sent no <span className="mono">Authorization: Bearer</span> header.
                  Check the webhook's headers.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">401</span> Invalid trigger ingest token
                </td>
                <td>The token is mistyped, or a newer one replaced it. Paste the current token.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">422</span> Unrecognized trigger payload
                </td>
                <td>
                  None of the five Coralogix fields above is present and non-empty. No incident was
                  created. Compare the body with step 2.
                </td>
              </tr>
              <tr>
                <td>The incident carries the Datadog badge</td>
                <td>
                  The body also has an <span className="mono">alert_type</span> string or a{' '}
                  <span className="mono">tags</span> array, and Datadog is checked first. Remove
                  those fields from the body.
                </td>
              </tr>
              <tr>
                <td>Two incidents for one alert</td>
                <td>Expected. Each delivery opens its own incident; see Repeats and recovery.</td>
              </tr>
              <tr>
                <td>A metric alert's incident has no signal in its summary</td>
                <td>
                  <span className="mono">$QUERY_TEXT</span> rendered empty. Use a body with{' '}
                  <span className="mono">metricName</span> and no <span className="mono">query</span>,
                  as the Metric alerts tip says.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">200</span> with <span className="mono">"outcome": "suppressed"</span>
                </td>
                <td>
                  An active maintenance window matched the alert. See Settings → Maintenance
                  windows.
                </td>
              </tr>
            </tbody>
          </table>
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
                <td>Endpoint</td>
                <td className="mono">POST {API_URL}/triggers</td>
              </tr>
              <tr>
                <td>Auth</td>
                <td>
                  <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span>, one per
                  organization, shared with CloudWatch, Datadog and Sentry
                </td>
              </tr>
              <tr>
                <td>Issue or rotate</td>
                <td>
                  <span className="mono">POST /o/&lt;your-org&gt;/triggers/ingest-token</span> as
                  an owner or admin. Shown once; issuing again replaces it at once.
                </td>
              </tr>
              <tr>
                <td>Recognized by</td>
                <td>
                  A non-empty <span className="mono">alertName</span>,{' '}
                  <span className="mono">alert_severity</span>,{' '}
                  <span className="mono">applicationName</span>,{' '}
                  <span className="mono">subsystemName</span> or{' '}
                  <span className="mono">logQuery</span>, checked after CloudWatch and Datadog
                </td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>None</td>
              </tr>
              <tr>
                <td>Each delivery</td>
                <td>
                  Opens a new incident (<span className="mono">201</span>), unless a maintenance
                  window suppresses it (<span className="mono">200</span>). No dedup, no recovery,
                  never resolves a room.
                </td>
              </tr>
              <tr>
                <td>Rejected payloads</td>
                <td>
                  <span className="mono">422</span> with no incident. A missing or unknown token is
                  a <span className="mono">401</span>.
                </td>
              </tr>
              <tr>
                <td>Incident badge</td>
                <td>Coralogix</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          How this endpoint sits beside the other trigger paths:{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
