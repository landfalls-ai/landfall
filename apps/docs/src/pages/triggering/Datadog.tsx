import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function DatadogTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Datadog</div>
        <h1>Opening a war room from a Datadog monitor</h1>
        <p className="lead">
          A Datadog webhook can open a Landfall incident the moment a monitor alerts, and later
          notifications for the same alert land in that room. This page is not about reading
          telemetry; for that, see <a href="/integrations/datadog">Connecting Datadog to Landfall</a>.
          The two are independent.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Datadog</div>
            <div className="fn">monitor alerts</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Webhook</div>
            <div className="fn">POST /triggers</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Datadog posts each notification to <span className="mono">POST {API_URL}/triggers</span>{' '}
          with the header <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span>.
          The token belongs to one organization and decides where the incident opens, so the URL
          carries no organization name. A missing or unknown token gets a 401 and opens nothing.
        </p>
        <p>
          CloudWatch, Coralogix and Sentry alerts use the same endpoint and the same token.
          Landfall tells them apart by the body. A body with an{' '}
          <span className="mono">alert_type</span> string or a <span className="mono">tags</span>{' '}
          array is read as Datadog's. CloudWatch is checked first, then Datadog, then Coralogix and
          Sentry.
        </p>
        <p>
          Each alert is identified by its <span className="mono">alert_id</span>, so repeats and
          the recovery land on the room the first notification opened.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An owner or admin of your Landfall organization, to mint the ingest token.</li>
          <li>
            <span className="mono">curl</span> and <span className="mono">jq</span>, for the two
            calls in step 1.
          </li>
          <li>
            In Datadog, access to Integrations → Webhooks and to the monitors that should open
            incidents.
          </li>
          <li>
            Optional: the <a href="/integrations/datadog">Datadog source connection</a>, so Beacon
            can query the telemetry the alert came from.
          </li>
        </ul>

        <h2 id="ingest-token">1. Mint the ingest token</h2>
        <p>
          No screen issues this token yet, so it is two calls made with your own Landfall account.
          The first signs in, the second issues the token. If you already minted one for
          CloudWatch, Coralogix or Sentry, reuse it. One token serves every source on this
          endpoint.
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

        <h2 id="point-datadog">2. Point Datadog at Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Webhooks → New</h3>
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
                    <td>Leave unchecked. Landfall reads a JSON body.</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>Paste this into the Payload field:</p>
            <CodeBlock title="Payload">
              {`{
  "title": "$ALERT_TITLE",
  "alert_type": "$ALERT_TYPE",
  "alert_transition": "$ALERT_TRANSITION",
  "alert_id": "$ALERT_ID",
  "event_id": "$ID",
  "priority": "$ALERT_PRIORITY",
  "body": "$EVENT_MSG",
  "tags": ["service:$TAGS[service]", "env:$TAGS[env]"],
  "link": "$LINK"
}`}
            </CodeBlock>
          </li>
          <li>
            <h3>Point a monitor at it</h3>
            <p>
              Add <span className="mono">@webhook-landfall</span> to the notification message of
              each monitor that should open an incident. Everything else is an ordinary monitor.
              Datadog counts each delivery under Notifications on the monitor's status page, which
              is the first place to look if no incident appears.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.datadoghq.com · Monitors · Status</div>
                </div>
                <img
                  src="/images/datadog/monitor-alerting.jpg"
                  alt="A Datadog log monitor's status page in the ALERT state. The right-hand panel reads Status: Alert and Notifications: 1 sent to 1 recipient(s), and the message template ends with @webhook-landfall."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Notifications reads 1 sent to 1 recipient(s), which means the webhook fired. If it
                reads 0, the notification never left Datadog. The creator, the query, the greeting,
                the trial notice and the account menu are blurred in this picture.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h3 id="mapping">What Datadog's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Payload field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">title</td>
                <td>The incident title. "Datadog alert" when the field is missing.</td>
              </tr>
              <tr>
                <td className="mono">priority</td>
                <td>
                  Severity, and it wins over <span className="mono">alert_type</span>:{' '}
                  <span className="mono">P1</span> is sev1, <span className="mono">P2</span> sev2,{' '}
                  <span className="mono">P3</span> sev3, <span className="mono">P4</span> and{' '}
                  <span className="mono">P5</span> sev4.
                </td>
              </tr>
              <tr>
                <td className="mono">alert_type</td>
                <td>
                  Severity when no priority is set: <span className="mono">error</span> is sev2,
                  anything else sev3.
                </td>
              </tr>
              <tr>
                <td className="mono">alert_transition</td>
                <td>
                  What happened. <span className="mono">Recovered</span> is a recovery,{' '}
                  <span className="mono">No Data</span> is a no-data notice, and every other value
                  (Triggered, Re-Triggered, Warn) is an alert.
                </td>
              </tr>
              <tr>
                <td className="mono">alert_id</td>
                <td>Which alert this is, so later notifications find its room.</td>
              </tr>
              <tr>
                <td className="mono">event_id</td>
                <td>Which notification this is, so a redelivery is not recorded twice.</td>
              </tr>
              <tr>
                <td className="mono">body</td>
                <td>The summary on the incident's first timeline event.</td>
              </tr>
              <tr>
                <td className="mono">tags</td>
                <td>
                  Entity context. A <span className="mono">service:&lt;name&gt;</span> entry
                  resolves the incident to that service.
                </td>
              </tr>
              <tr>
                <td className="mono">link</td>
                <td>Kept with the alert's reference on the incident's first timeline event.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Landfall reads a body as Datadog's when it carries an{' '}
          <span className="mono">alert_type</span> string or a <span className="mono">tags</span>{' '}
          array, so keep at least <span className="mono">alert_type</span> if you trim the payload.
        </p>

        <h2 id="test-it">3. Test it</h2>
        <p>
          Send one notification by hand. This body is what the payload above looks like once
          Datadog fills it in:
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers \\
  -H "Authorization: Bearer <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "[checkout] p99 latency above 2s",
    "alert_type": "error",
    "alert_transition": "Triggered",
    "alert_id": "1234567",
    "event_id": "8000000000000000001",
    "priority": "P2",
    "body": "p99 latency above 2s for 5 minutes",
    "tags": ["service:checkout", "env:prod"],
    "link": "https://app.datadoghq.com/monitors/1234567"
  }'`}
        </CodeBlock>
        <p>
          A new room answers <span className="mono">201</span> with{' '}
          <span className="mono">"outcome": "opened"</span>,{' '}
          <span className="mono">{'"entity": {"kind": "service", "id": "checkout"}'}</span>,{' '}
          <span className="mono">"proposedSeverity": "sev2"</span> from{' '}
          <span className="mono">P2</span>, and a <span className="mono">workspaceUrl</span> that
          opens the room. The new row in Incidents carries the Datadog badge.
        </p>
        <p>
          Send it again with a different <span className="mono">event_id</span> and the answer is{' '}
          <span className="mono">200</span> with <span className="mono">"outcome": "attached"</span>{' '}
          and the same <span className="mono">incidentId</span>. Change{' '}
          <span className="mono">alert_transition</span> to <span className="mono">Recovered</span>,
          with another <span className="mono">event_id</span>, and the outcome is{' '}
          <span className="mono">recorded</span>. The incident is real, so resolve it when you are
          done.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <ul>
          <li>
            <strong>Attach identity</strong>: <span className="mono">alert_id</span>. A webhook set
            up without it still works, and Landfall then uses the title plus the sorted tags.
          </li>
          <li>
            <strong>Repeat</strong>: a notification for the same alert while its room is open
            (Re-Triggered, Warn, a renotify) is recorded on that room as a repeat. The outcome is{' '}
            <span className="mono">attached</span>.
          </li>
          <li>
            <strong>No Data</strong>: recorded on the open room as a no-data repeat. The outcome is{' '}
            <span className="mono">recorded</span>.
          </li>
          <li>
            <strong>Recovery</strong>: recorded on the open room, which stays open until a person
            resolves it. Landfall never resolves a room on its own.
          </li>
          <li>
            <strong>Nothing open</strong>: a recovery or No Data with no open room for that alert
            is ignored and opens nothing.
          </li>
          <li>
            <strong>Redelivery</strong>: a notification whose <span className="mono">event_id</span>{' '}
            the room already holds is not recorded again.
          </li>
          <li>
            <strong>After a resolve</strong>: once a person resolves or archives the room, the next
            alert opens a new one.
          </li>
          <li>
            <strong>Older payloads</strong>: without <span className="mono">alert_transition</span>,{' '}
            <span className="mono">alert_type: success</span> is read as the recovery and{' '}
            <span className="mono">info</span> as No Data.
          </li>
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
                  Datadog sent no <span className="mono">Authorization: Bearer</span> header. Check
                  the webhook's custom headers.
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
                  The body has neither an <span className="mono">alert_type</span> string nor a{' '}
                  <span className="mono">tags</span> array. No incident was created. Compare the
                  Payload field with step 2.
                </td>
              </tr>
              <tr>
                <td>The incident opens with no service attached</td>
                <td>
                  The tags line. The obvious version, <span className="mono">"tags": "$TAGS"</span>,
                  fails quietly. Datadog renders <span className="mono">$TAGS</span> as a
                  comma-separated string, and Landfall reads <span className="mono">tags</span>{' '}
                  only when it is an array. The per-key form{' '}
                  <span className="mono">$TAGS[service]</span> pulls one tag's value, and the
                  literal array around it gives Landfall the shape it reads. A monitor with no{' '}
                  <span className="mono">service</span> tag renders an empty entry, which is
                  skipped.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">200</span> with <span className="mono">"outcome": "ignored"</span>
                </td>
                <td>
                  A recovery or No Data arrived with no open room for that alert, or the room
                  already holds that recovery or No Data (the same{' '}
                  <span className="mono">event_id</span>). A redelivered alert answers{' '}
                  <span className="mono">attached</span> instead and is not recorded again.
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
              <tr>
                <td>The monitor's Notifications count stays at 0</td>
                <td>
                  Datadog never sent the notification. Check that the monitor's message names{' '}
                  <span className="mono">@webhook-landfall</span>.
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
                  organization, shared with CloudWatch, Coralogix and Sentry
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
                  An <span className="mono">alert_type</span> string or a{' '}
                  <span className="mono">tags</span> array, checked after CloudWatch
                </td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>
                  <span className="mono">alert_id</span>, else the title plus the sorted tags
                </td>
              </tr>
              <tr>
                <td>Each delivery</td>
                <td>
                  Opens a room (<span className="mono">201</span>), attaches to or records on the
                  open room (<span className="mono">200</span>), or is ignored or suppressed by a
                  maintenance window (<span className="mono">200</span>). Never resolves a room.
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
                <td>Datadog</td>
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
