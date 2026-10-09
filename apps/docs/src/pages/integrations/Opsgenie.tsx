import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function OpsgenieDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Paging &amp; on-call</div>
        <h1>Connecting Opsgenie to Landfall</h1>
        <p className="lead">
          Connect Opsgenie so its alerts open Landfall war rooms and, if you choose, so responders
          can acknowledge or close those alerts from the room. Each direction is set up on its own:
        </p>
        <ul>
          <li>
            <strong>As a source</strong>: not yet. Landfall reads no alerts or schedules from
            Opsgenie. The API key (GenieKey) is checked by Test connection and used for writes.
          </li>
          <li>
            <strong>As a trigger</strong>: an Opsgenie alert opens a Landfall war room. Takes a
            webhook secret Landfall issues; see{' '}
            <a href="/triggering/opsgenie">Opening a war room from an Opsgenie alert</a>.
          </li>
          <li>
            <strong>Writes (optional)</strong>: acknowledge or close the linked alert from the
            room, each approved by a person. Takes the same GenieKey with Update Access.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Opsgenie</div>
            <div className="fn">API key (GenieKey)</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Paging &amp; on-call</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">War room</div>
            <div className="fn">Acknowledge · Close</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An Opsgenie account that can add an API integration.</li>
          <li>An admin on your Landfall organization.</li>
          <li>
            Your Opsgenie account's region. EU accounts use{' '}
            <span className="mono">api.eu.opsgenie.com</span>.
          </li>
        </ul>

        <h2 id="read">1. Create an API key in Opsgenie</h2>
        <ol className="steps">
          <li>
            <h3>Opsgenie → Settings → Integrations → Add integration → API</h3>
            <p>
              Add an API integration and copy its key, the <span className="mono">GenieKey</span>.
              Give it Update Access only if you will turn on writes in section 3.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Paging &amp; on-call → Opsgenie</h3>
            <p>
              Open <strong>Integrations</strong> in the left menu and pick the Opsgenie tile under
              Paging &amp; on-call. Paste the key into <strong>API key (GenieKey)</strong> and pick
              the <strong>Region</strong>: <span className="mono">us</span> (also used when you
              leave it empty) or <span className="mono">eu</span>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Opsgenie</div>
                </div>
                <img
                  src="/images/opsgenie/connect-panel.jpg"
                  alt="Landfall's Opsgenie panel, Not configured, with the API key (GenieKey) masked, Region set to us, the scope chip paging, and Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Opsgenie panel with a key and Region <span className="mono">us</span>, before
                it is tested or saved. The key in this picture is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls <span className="mono">GET /v2/account</span> on your region's API
              host with the key. A working key shows <strong>✓ connected</strong> and the line{' '}
              <span className="mono">connected to Opsgenie</span>.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Save stores the key in Landfall's secret store and the tile reads{' '}
              <strong>Configured</strong>. Save does not check the key itself, so test first.
            </p>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0 }}>
            <li>
              <span className="mono">Opsgenie HTTP &lt;status&gt;</span>: Opsgenie refused the
              key. Check you copied all of it, and that Region matches your account: Landfall sends
              the key to <span className="mono">api.eu.opsgenie.com</span> only when Region is{' '}
              <span className="mono">eu</span>.
            </li>
            <li>
              <span className="mono">apiKey required</span>: the API key field was empty.
            </li>
            <li>Any other line is the network error Landfall saw reaching Opsgenie.</li>
          </ul>
        </div>

        <h2 id="enabling-writes">3. Optional: acknowledge or close from the room</h2>
        <p>
          By default Landfall never writes to Opsgenie. An admin can let a room member acknowledge
          or close the linked alert without leaving Landfall. No new credential is needed. The same
          GenieKey is reused, and it must have <strong>Update Access</strong> for a write to
          succeed. The Integrations page has no switch for this yet, so an admin turns it on with
          one API call:
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org-slug>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org-slug>/integrations/opsgenie/write-enable \\
  -H "Authorization: Bearer $SESSION" \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": true}'`}
        </CodeBlock>
        <p>
          In a room an Opsgenie alert opened, responders then see{' '}
          <strong>Acknowledge in Opsgenie</strong> and <strong>Close in Opsgenie</strong>. Each
          button drafts the write, and a person approves and sends it from the incident's Comms
          tab. Landfall also drafts a note for the alert linking back to the room, and drafts no
          more once one has been sent. It recognizes its own writes when Opsgenie echoes them
          back, so nothing is recorded twice. Writes need exactly
          one Opsgenie connection on the organization; send{' '}
          <span className="mono">{'{"enabled": false}'}</span> to turn them off.
        </p>
        <div className="callout warn">
          <span className="callout-label">Opsgenie support ends on 5 April 2027</span>
          <p style={{ margin: 0 }}>
            This write path is kept small, for teams still moving off Opsgenie before that date. As
            with PagerDuty, every write is a room action a person approves, never automatic.
            Opsgenie accepts each acknowledge or close call asynchronously (
            <span className="mono">202</span> with a request id).
          </p>
        </div>

        <h2 id="result">What it looks like</h2>
        <p>
          A room an Opsgenie alert opened takes the alert's message as its title and shows an
          Opsgenie badge in the Incidents list. When someone acknowledges or closes the alert in
          Opsgenie, the room's timeline records it. With writes on, the room also shows the
          Acknowledge and Close buttons.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Not applicable. Opsgenie has no operations in{' '}
          <span className="mono">get_signal_catalog</span> or{' '}
          <span className="mono">query_signals</span>, so Beacon and every joined agent cannot query
          it. The Agent-readable column in{' '}
          <a href="/architecture/integrations">Integrations architecture</a> lists the sources
          agents can query.
        </p>

        <h2 id="trigger">Opening incidents from Opsgenie</h2>
        <p>
          An Opsgenie Webhook integration opens a Landfall war room when an alert is created, and
          records Acknowledge and Close on that room. It needs no API key; it uses its own secret,
          sent in a header. Setup:{' '}
          <a href="/triggering/opsgenie">Opening a war room from an Opsgenie alert</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <p style={{ margin: 0 }}>
            Expected. Opsgenie is not in the signal catalog, so Beacon has nothing to query there.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">Writes on, but no buttons in the room?</span>
          <p style={{ margin: 0 }}>
            The buttons appear only in a room an Opsgenie alert opened through the trigger, and only
            while writes are on.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">A write was recorded as failed?</span>
          <p style={{ margin: 0 }}>
            Opsgenie refused it, most often because the API integration lacks Update Access. Turn
            Update Access on for that integration in Opsgenie and draft the action again.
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
                <td>API key (GenieKey)</td>
                <td>Required. An Opsgenie API integration key.</td>
              </tr>
              <tr>
                <td>Region</td>
                <td>
                  <span className="mono">us</span> (default) or <span className="mono">eu</span>;{' '}
                  <span className="mono">eu</span> sends every call to{' '}
                  <span className="mono">api.eu.opsgenie.com</span>.
                </td>
              </tr>
              <tr>
                <td>Scopes</td>
                <td className="mono">paging</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">GET /v2/account</span>, for Test connection only.
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  No writes by default. With writes on:{' '}
                  <span className="mono">POST /v2/alerts/&#123;id&#125;/acknowledge</span>,{' '}
                  <span className="mono">/close</span> and <span className="mono">/notes</span>,
                  each after a person approves it.
                </td>
              </tr>
              <tr>
                <td>Where the key is stored</td>
                <td>
                  Landfall's secret store (AWS Secrets Manager on the hosted service), per
                  organization. Secret values are never displayed back.
                </td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Delete or disable the API integration in Opsgenie. To remove the connection from
                  Landfall, an admin calls{' '}
                  <span className="mono">
                    DELETE /o/&lt;your-org-slug&gt;/integrations/opsgenie/connections/default
                  </span>
                  ; there is no button for it yet.
                </td>
              </tr>
              <tr>
                <td>Trigger URL</td>
                <td className="mono">{API_URL}/triggers/opsgenie</td>
              </tr>
              <tr>
                <td>Secret header</td>
                <td>
                  <span className="mono">x-landfall-opsgenie-secret</span>, issued by{' '}
                  <span className="mono">POST /o/&lt;your-org-slug&gt;/triggers/opsgenie-secret</span>
                </td>
              </tr>
              <tr>
                <td>Trigger actions handled</td>
                <td className="mono">Create · Acknowledge · Close</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          integration shares this connector shape.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
