import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function TeamsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Chat</div>
        <h1>Connecting Microsoft Teams to Landfall</h1>
        <p className="lead">
          Microsoft Teams is a channel Landfall posts incident updates to, through a webhook a
          Teams workflow gives you. Landfall never reads your Teams messages.
        </p>
        <ul>
          <li>
            <strong>As a channel:</strong> an update a person approves in Landfall posts into one
            Teams channel. Takes the workflow's webhook URL, which is itself the credential.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">approved update</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Teams workflow</div>
            <div className="fn">webhook URL</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Teams</div>
            <div className="fn">one channel</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Permission to add a workflow to the Teams channel that should receive updates.</li>
          <li>An admin on your Landfall organization, to save the connection under <span className="mono">Integrations</span>.</li>
          <li>A personal Landfall API key. Turning on real egress and sending an update to Teams have no screen yet, so both go through the API.</li>
        </ul>

        <h2 id="create-webhook">1. Create a webhook workflow in Teams</h2>
        <ol className="steps">
          <li>
            <h3>Channel → More options (...) → Workflows → Send webhook alerts to a channel</h3>
            <p>
              Microsoft is retiring the older Incoming Webhook connectors, so use the Workflows app.
              Pick the template, name the workflow <span className="mono">Landfall</span>, choose the
              team and channel, and save it.
            </p>
          </li>
          <li>
            <h3>Copy the webhook URL</h3>
            <p>
              After the workflow is created, Teams shows its webhook link. Copy it. Anyone holding
              the URL can post to the channel, so keep it like a password.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Chat → Microsoft Teams</h3>
            <p>
              Open <span className="mono">Integrations</span> in the left menu and select the
              Microsoft Teams tile under <span className="mono">Chat</span>. Paste the link into{' '}
              <span className="mono">Incoming webhook URL</span>. The field is a secret: Landfall
              never shows it back.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Microsoft Teams</div>
                </div>
                <img
                  src="/images/teams/connect-panel.jpg"
                  alt="The Microsoft Teams panel in Landfall, Not configured, with the Incoming webhook URL masked, the chat scope, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Microsoft Teams panel before saving. The webhook URL in this picture is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              A Teams webhook has no read or ping call, so the test posts a real message to the
              channel: <span className="mono">Landfall connected ✓ (health check)</span>. A working
              URL shows <span className="mono">✓ connected</span> and the line{' '}
              <span className="mono">posted a test message to the Teams webhook</span>.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              The URL goes to Landfall's secrets backend. The panel and the Microsoft Teams tile
              read <span className="mono">Configured</span>.
            </p>
          </li>
          <li>
            <h3>Turn on real egress (API only)</h3>
            <p>
              Real egress is off for every organization by default, and until it is on an approved
              update is recorded in the room and not delivered. The test message above is the one
              exception. An admin turns egress on with a personal API key from{' '}
              <span className="mono">Your settings → API keys</span>. The switch covers every chat
              connection in the organization, and the change is audited.
            </p>
            <CodeBlock title="Terminal">
              {`curl -X PUT ${API_URL}/o/<your-org>/oncall/egress \\
  -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": true}'`}
            </CodeBlock>
          </li>
          <li>
            <h3>Send an update to Teams (API only)</h3>
            <p>
              The incident's Comms tab drafts to <span className="mono">#incidents</span>, which is a
              Slack channel. An update for Teams is drafted to the channel{' '}
              <span className="mono">teams</span> through the comms API, then approved and sent by a
              person. The draft call returns the <span className="mono">messageId</span> and{' '}
              <span className="mono">version</span> the next two calls need.
            </p>
            <CodeBlock title="Terminal">
              {`BASE=${API_URL}/o/<your-org>/incidents/<incident-id>/comms/messages

curl -X POST $BASE -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" \\
  -d '{"channel": "teams", "body": "Checkout errors are back to normal."}'

curl -X POST $BASE/<messageId>/approve -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" -d '{"version": "<version>"}'

curl -X POST $BASE/<messageId>/send -H "Authorization: Bearer lf_key_…"`}
            </CodeBlock>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          Each update arrives in the channel as an Adaptive Card holding the update's text. A Teams
          webhook cannot edit a message it posted, so every update is a new card, and any action in
          an update is written out as text for the reader to act on in the war room.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Not applicable. The connection only sends, so Teams is not in the signal catalog and
          Beacon and joined agents cannot query it. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a> for the sources that
          are.
        </p>

        <h2 id="trigger">Opening incidents from Teams</h2>
        <p>
          Not applicable. A Teams webhook has no path back to Landfall, so a Teams message cannot
          open an incident. A chat message can open a room from{' '}
          <a href="/triggering/buzz">Buzz</a>, and alerts open rooms through the Triggering
          integrations pages, such as <a href="/triggering/alertmanager">Alertmanager</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li><span className="mono">Teams webhook HTTP &lt;status&gt;</span>: Teams refused the post. The URL is wrong, or the workflow is turned off or deleted. Turn it on in the Workflows app, or create a new workflow and paste its URL.</li>
            <li><span className="mono">webhookUrl required</span>: the field is empty.</li>
            <li>Landfall checks the address before calling it and refuses a private or plain http address. Paste the https link Teams gives you.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but no update reaches the channel?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Real egress is off, so the update was recorded as simulated. Turn it on (step 2).</li>
            <li>The update was drafted to <span className="mono">#incidents</span> from the Comms tab, which goes to Slack. Draft it to <span className="mono">teams</span> instead.</li>
            <li>The message was drafted but not yet approved and sent. Nothing leaves Landfall until a person approves it.</li>
          </ul>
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
                <td>Incoming webhook URL</td>
                <td>Required. The workflow's webhook link; the URL is the credential.</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>None.</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Posts an Adaptive Card to the one channel the workflow names, only after a person approves the update. Test connection posts one test message.</td>
              </tr>
              <tr>
                <td>Channel name in the comms API</td>
                <td><span className="mono">teams</span>, or <span className="mono">teams:&lt;label&gt;</span> (the label is for the timeline only; the webhook decides the channel)</td>
              </tr>
              <tr>
                <td>Real egress</td>
                <td>Off by default. <span className="mono">PUT /o/&lt;org&gt;/oncall/egress</span> with <span className="mono">{'{"enabled": true}'}</span>; admin only, audited.</td>
              </tr>
              <tr>
                <td>Where the secret is stored</td>
                <td>Landfall's secrets backend. Never shown again and never returned by an API.</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>Delete the workflow in the Teams Workflows app; its URL stops working. To remove the connection from Landfall, an admin calls <span className="mono">DELETE /o/&lt;org&gt;/integrations/teams/connections/default</span>.</td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>None. Teams cannot open an incident.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          Landfall integration shares this connector shape.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
