import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function SentryTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Sentry</div>
        <h1>Opening a war room from a Sentry alert</h1>
        <p className="lead">
          A Sentry issue alert can open a Landfall incident when its delivery reaches Landfall&apos;s
          shared trigger endpoint. It is not about reading telemetry; see{' '}
          <a href="/integrations/sentry">Connecting Sentry</a>. The two are independent.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Sentry</div>
            <div className="fn">issue alert rule fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Webhook</div>
            <div className="fn">Sentry&apos;s own JSON body</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Sentry deliveries go to the same endpoint as Datadog, Coralogix and CloudWatch,{' '}
          <span className="mono">POST {API_URL}/triggers</span>, authenticated by your
          organization&apos;s ingest token in an <span className="mono">Authorization: Bearer</span>{' '}
          header. The token decides the organization, so there is one URL and one token for every
          source on this endpoint.
        </p>
        <p>
          There is no template to write. Landfall recognizes Sentry by the shape of the body: an{' '}
          <span className="mono">event_id</span> together with an <span className="mono">issue_id</span>{' '}
          or <span className="mono">issue_url</span>, or, from Sentry&apos;s older per-project
          WebHooks plugin, a <span className="mono">project_slug</span> next to a nested event ID.
          Sentry&apos;s own <span className="mono">Sentry-Hook-Signature</span> header is not
          checked. A Sentry delivery carries nothing Landfall attaches on, so every delivery opens its
          own incident.
        </p>
        <div className="callout warn">
          <span className="callout-label">Sentry cannot send the token itself</span>
          <p style={{ margin: 0 }}>
            Sentry&apos;s documentation lists the headers it sends with each webhook:{' '}
            <span className="mono">Content-Type</span>, <span className="mono">Request-ID</span>,{' '}
            <span className="mono">Sentry-Hook-Resource</span>,{' '}
            <span className="mono">Sentry-Hook-Timestamp</span> and{' '}
            <span className="mono">Sentry-Hook-Signature</span>. An Authorization header is not among
            them, and Landfall reads the ingest token only from that header. A delivery sent straight
            from Sentry to Landfall is refused with 401. To use this path today, point Sentry at a
            relay you run that adds the header and forwards the body unchanged.
          </p>
        </div>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>An admin on your Landfall organization, to mint the ingest token.</li>
          <li>
            An Internal Integration in Sentry (Settings → Developer Settings) and at least one issue
            alert rule. This guide does not create the rule.
          </li>
          <li>
            A relay that can receive Sentry&apos;s webhook, add the{' '}
            <span className="mono">Authorization: Bearer</span> header and forward the body to
            Landfall.
          </li>
        </ul>

        <h2 id="ingest-token">1. Mint the ingest token</h2>
        <p>
          If you already minted one for Datadog, Coralogix or CloudWatch, reuse it: the same token
          works for every source on this endpoint. Otherwise, mint it with two API calls as a Landfall
          admin. There is no settings page for it yet.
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
          The response is <span className="mono">{'{"token":"<redacted>"}'}</span>. The token is shown
          once; Landfall keeps only a hash of it. Minting again replaces it, so every source that uses
          the old token stops working until you update it.
        </p>

        <h2 id="sentry-webhook">2. Point Sentry at Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Settings → Developer Settings → your Internal Integration</h3>
            <p>
              Set the integration&apos;s webhook URL to your relay, and have the relay forward each
              delivery to <span className="mono">{API_URL}/triggers</span> with the ingest token.
              Toggle on <strong>Alert Action</strong>, so alert rules can send to this integration.
            </p>
          </li>
          <li>
            <h3>Alerts → your issue alert rule → Send a notification via &lt;your integration&gt;</h3>
            <p>
              Add this action to every issue alert rule that should open a war room, and save the
              rule.
            </p>
          </li>
        </ol>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Webhook URL in Sentry</th>
                <td>Your relay&apos;s address</td>
              </tr>
              <tr>
                <th>Relay forwards to</th>
                <td className="mono">POST {API_URL}/triggers</td>
              </tr>
              <tr>
                <th>Header the relay adds</th>
                <td className="mono">Authorization: Bearer &lt;your ingest token&gt;</td>
              </tr>
              <tr>
                <th>Alert rule action</th>
                <td>Send a notification via &lt;your internal integration&gt;</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="mapping">What Sentry&apos;s fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Sentry field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">data.event.title / .message / .culprit</td>
                <td>The incident title, in that order of preference, or &quot;Sentry issue&quot; when none is present.</td>
              </tr>
              <tr>
                <td className="mono">data.event.level</td>
                <td>
                  Severity: <span className="mono">fatal</span> is sev1,{' '}
                  <span className="mono">error</span> is sev2, and everything else (
                  <span className="mono">warning</span>, <span className="mono">info</span>,{' '}
                  <span className="mono">debug</span>) is sev3.
                </td>
              </tr>
              <tr>
                <td className="mono">data.event.timestamp</td>
                <td>When the incident says the problem started, read from Sentry&apos;s epoch-seconds value.</td>
              </tr>
              <tr>
                <td className="mono">project_slug</td>
                <td>
                  The affected service, <strong>when the payload carries one</strong>. Sentry&apos;s
                  current webhook sends only a numeric <span className="mono">data.event.project</span>;
                  the incident still opens, with no service attached and no name guessed. The older
                  per-project WebHooks plugin always sends a <span className="mono">project_slug</span>.
                </td>
              </tr>
              <tr>
                <td className="mono">data.event.culprit</td>
                <td>Added to the incident&apos;s summary line.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="test-it">3. Test it</h2>
        <p>
          The quickest check is to post a realistic body yourself, with the header your relay adds.
          This is close to a real issue alert delivery:
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers \\
  -H "Authorization: Bearer <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "action": "triggered",
    "actor": { "id": "sentry", "name": "Sentry", "type": "application" },
    "data": {
      "event": {
        "event_id": "e4874d664c3540c1a32eab185f12c5ab",
        "project": 1,
        "issue_id": "1117540176",
        "issue_url": "https://sentry.io/api/0/issues/1117540176/",
        "level": "error",
        "title": "ReferenceError: heck is not defined",
        "culprit": "?(<anonymous>)",
        "timestamp": 1566248777.677
      },
      "triggered_rule": "Very Important Alert!"
    },
    "installation": { "uuid": "a8e5d37a-696c-4c54-adb5-b3f28d64c7de" }
  }'`}
        </CodeBlock>
        <p>
          Landfall answers <span className="mono">201</span> with{' '}
          <span className="mono">&quot;outcome&quot;: &quot;opened&quot;</span>, and the Incidents
          list shows <span className="mono">ReferenceError: heck is not defined</span> at sev2 with a{' '}
          <strong>Sentry</strong> badge. No service is attached, because this body carries only a
          numeric project ID.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <p>
          Sentry deliveries carry no identity Landfall attaches on, so every delivery opens its own
          incident. Coralogix works the same way; Datadog and CloudWatch attach a repeat to the open
          incident instead. If a rule fires again and again for one issue, narrow the rule&apos;s
          conditions in Sentry.
        </p>
        <p>
          Resolving the issue in Sentry records nothing in Landfall, and Landfall never closes an
          incident because of a Sentry delivery.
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
                  The <span className="mono">Authorization: Bearer</span> header is missing or the token
                  is not current. A delivery straight from Sentry always gets this, because Sentry
                  does not send the header. Minting a new token also invalidates the old one.
                </td>
              </tr>
              <tr>
                <td className="mono">422</td>
                <td>
                  The body matched none of the shapes this endpoint accepts, and no incident was
                  created. Check that the alert rule&apos;s action is &quot;Send a notification
                  via&quot; your Internal Integration, and that the relay forwards the body
                  unchanged.
                </td>
              </tr>
              <tr>
                <td>An incident opens with no service attached</td>
                <td>
                  Expected when the payload carries only a numeric project ID, Sentry&apos;s current
                  default. See the field table above.
                </td>
              </tr>
              <tr>
                <td>No <span className="mono">Sentry-Hook-Signature</span> header on the delivery</td>
                <td>
                  The delivery comes from the older per-project WebHooks plugin. That is fine:
                  Landfall does not check this header either way, and it recognizes that body too.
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
                  <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span>. The token
                  identifies the organization; there is no organization in the path.
                </td>
              </tr>
              <tr>
                <th>Issue or rotate</th>
                <td>
                  <span className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/ingest-token</span>{' '}
                  as an admin. Shown once; minting again replaces the old token.
                </td>
              </tr>
              <tr>
                <th>Recognized by</th>
                <td>
                  <span className="mono">data.event.event_id</span> with{' '}
                  <span className="mono">issue_id</span> or <span className="mono">issue_url</span>; or{' '}
                  <span className="mono">project_slug</span> with <span className="mono">event.event_id</span>.
                  Checked after CloudWatch, Datadog and Coralogix.
                </td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td>None</td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>
                  Opens one new incident, unless an active{' '}
                  <a href="/administration#maintenance-windows">maintenance window</a> covers it. A
                  resolved issue records nothing.
                </td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422, no incident created; a missing or invalid token is a 401</td>
              </tr>
              <tr>
                <th>Incident badge</th>
                <td>Sentry</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Sentry uses the same trigger pipeline as every other source; see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
