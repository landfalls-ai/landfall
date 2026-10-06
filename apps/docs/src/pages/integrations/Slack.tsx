import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

// Slack setup guide. The lead keeps the promise the page has always made, stated
// precisely: Landfall reads no message history. With the optional decision bridge
// on, the only things that come back from Slack are a vote click and one profile
// lookup for the person who clicked.
export function SlackDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Chat</div>
        <h1>Connecting Slack to Landfall</h1>
        <p className="lead">
          Slack is a channel Landfall posts incident updates to, and optionally a place to vote on
          an open decision. Landfall never reads your workspace's message history.
        </p>
        <ul>
          <li>
            <strong>As a channel:</strong> an update a person approves in Landfall posts into a
            Slack channel. Takes a Slack app's Bot User OAuth token.
          </li>
          <li>
            <strong>As a decision channel (optional):</strong> people in a bridged channel vote on
            an open decision from Slack. Takes the same app's Signing secret as well.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">approved update</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Slack</div>
            <div className="fn">#incidents</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">a vote click, if you enable it</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Permission to create a Slack app in your workspace, or an existing app you can change.</li>
          <li>An admin on your Landfall organization, to save the connection under <span className="mono">Integrations</span>.</li>
          <li>A personal Landfall API key for the admin, to turn on real egress (it has no screen yet).</li>
          <li>Only for the decision bridge: your Slack workspace ID, and the right to set an Interactivity Request URL on the app.</li>
        </ul>

        <h2 id="create-app">1. Create a Slack app in Slack</h2>
        <ol className="steps">
          <li>
            <h3>api.slack.com/apps → Create New App</h3>
            <p>Create the app in the workspace that should receive incident updates.</p>
          </li>
          <li>
            <h3>OAuth &amp; Permissions → Bot Token Scopes</h3>
            <p>
              Add <span className="mono">chat:write</span>, <span className="mono">users:read</span>,{' '}
              <span className="mono">users:read.email</span> and{' '}
              <span className="mono">channels:manage</span>. Landfall uses them to post and update
              messages, to create a channel for one incident, to match a responder by email, and,
              for the decision bridge, to resolve the person who clicked a vote button.
            </p>
          </li>
          <li>
            <h3>OAuth &amp; Permissions → install the app to your workspace</h3>
            <p>
              Approve the install, then copy the Bot User OAuth token. It starts with{' '}
              <span className="mono">xoxb-</span>. Invite the app to each channel it should post
              in, for example <span className="mono">#incidents</span>.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Chat → Slack</h3>
            <p>
              Open <span className="mono">Integrations</span> in the left menu and select the Slack
              tile under <span className="mono">Chat</span>. Paste the token into{' '}
              <span className="mono">Bot User OAuth token (xoxb-…)</span>.{' '}
              <span className="mono">Default channel</span> is optional and is saved with the
              connection; the incident's Comms tab posts to <span className="mono">#incidents</span>{' '}
              today, whatever this field says. Leave <span className="mono">Signing secret</span>{' '}
              empty unless you set up voting in step 3.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Slack</div>
                </div>
                <img
                  src="/images/slack/connect-panel.jpg"
                  alt="The Slack panel in Landfall, Not configured, with the Bot User OAuth token masked, Default channel set to #incidents, the Signing secret masked, the chat scope, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Slack panel before saving, with <span className="mono">#incidents</span> as the
                default channel. The Signing secret is filled in here too; you need it only for
                votes from Slack. The token and the secret in this picture are masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls Slack's <span className="mono">auth.test</span> with the token. Nothing
              is posted. A working token shows <span className="mono">✓ connected</span> and the
              line <span className="mono">connected to Slack team &lt;your team&gt;</span>.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              The token and the signing secret go to Landfall's secrets backend and are never shown
              again. The panel and the Slack tile read <span className="mono">Configured</span>.
            </p>
          </li>
          <li>
            <h3>Turn on real egress (API only)</h3>
            <p>
              Real egress is off for every organization by default. Until it is on, an approved
              update is recorded in the room and not delivered, and the Comms tab says so. The
              switch has no screen yet. An admin turns it on with a personal API key from{' '}
              <span className="mono">Your settings → API keys</span>:
            </p>
            <CodeBlock title="Terminal">
              {`curl -X PUT ${API_URL}/o/<your-org>/oncall/egress \\
  -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": true}'`}
            </CodeBlock>
            <p>
              The switch covers every chat connection in the organization: Slack, Microsoft Teams,
              Telegram and Buzz. The change is audited.
            </p>
          </li>
        </ol>

        <h2 id="votes">3. Optional: let people vote from Slack</h2>
        <div className="callout">
          <p>
            <strong>Existing connections keep working, unchanged.</strong> The decision bridge is off
            until you complete this section. Until then Landfall refuses every inbound delivery from
            Slack: no signing secret is stored, and a connection without one cannot accept a click.
          </p>
        </div>
        <ol className="steps">
          <li>
            <h3>Basic Information → App Credentials → Signing Secret</h3>
            <p>
              Copy the app's Signing Secret. It proves an inbound click came from your workspace.
              Landfall checks it on every delivery and refuses anything that does not match,
              including a replay of a real click more than five minutes old.
            </p>
          </li>
          <li>
            <h3>Interactivity &amp; Shortcuts → Interactivity → Request URL</h3>
            <p>
              Turn Interactivity on and set the Request URL to{' '}
              <span className="mono">{API_URL}/triggers/slack/&lt;your-org-slug&gt;</span>. The org
              slug is the <span className="mono">slug=</span> value in your Landfall address bar.
              Slack posts to this URL each time someone clicks a Landfall button.
            </p>
          </li>
          <li>
            <h3>Integrations → Chat → Slack → Signing secret</h3>
            <p>
              Paste the secret into <span className="mono">Signing secret</span> and click{' '}
              <span className="mono">Save integration</span>. Like the token, it is stored in the
              secrets backend and no API returns it.
            </p>
          </li>
          <li>
            <h3>Bridge one incident's channel, and approve it (API only)</h3>
            <p>
              The bridge is set per incident, by an admin, through the API. Bind it with your Slack
              workspace ID (a <span className="mono">T…</span> value) and choose whether votes may
              be cast from the channel. With the channel open in Slack in a browser, the address
              reads <span className="mono">app.slack.com/client/&lt;workspace ID&gt;/&lt;channel ID&gt;</span>.{' '}
              <span className="mono">channelRef</span> is optional when the incident already has a
              channel; it defaults to that one. Then grant the bridge's standing approval:
            </p>
            <CodeBlock title="Terminal">
              {`curl -X POST ${API_URL}/o/<your-org>/incidents/<incident-id>/oncall/chat-bridge \\
  -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" \\
  -d '{"workspaceRef": "T0123456789", "channelRef": "C0123456789", "inboundVotesEnabled": true}'

curl -X POST ${API_URL}/o/<your-org>/incidents/<incident-id>/oncall/chat-bridge/approval \\
  -H "Authorization: Bearer lf_key_…"`}
            </CodeBlock>
            <p>
              The approval lets an entry post without someone approving each message. It is bound to
              the exact configuration you approved: change the channel, or turn voting on or off, and
              it stops applying at once and entries go back to waiting for a person.{' '}
              <span className="mono">DELETE</span> on the same <span className="mono">/approval</span>{' '}
              path revokes it.
            </p>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          An update a person approves on an incident's Comms tab posts in{' '}
          <span className="mono">#incidents</span>, and the tab confirms it with{' '}
          <span className="mono">Approved and sent to #incidents for &lt;room&gt;.</span> Through the API, Landfall can
          also create a channel for one incident, named <span className="mono">inc-&lt;incident id&gt;</span>{' '}
          (<span className="mono">POST /o/&lt;org&gt;/incidents/&lt;incident-id&gt;/oncall/channel/ensure</span>),
          and draft a page to a PagerDuty responder whose email matches a Slack account
          (<span className="mono">POST /o/&lt;org&gt;/incidents/&lt;incident-id&gt;/oncall/page</span>). A
          page waits for a person's approval like any other update.
        </p>
        <p>
          A bridged channel gets one post per significant entry, each naming who or what produced
          it: a new finding, a new hypothesis, a decision opened or reached, a line of investigation
          ruled out, and the incident resolved or closed. The room's conversation and anyone's local
          investigation capture are never relayed. Each vote clicked in Slack, accepted or refused,
          is recorded on the incident's timeline.
        </p>
        <p>
          If Slack is unavailable, the incident is unaffected; nothing in Landfall waits on the
          bridge in either direction. A vote clicked in Slack during a Slack outage is never
          delivered, and Landfall cannot learn it happened. The war room stays the authoritative
          place to vote, and an open decision stays open until it is decided there.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Not applicable. Slack is not in the signal catalog, so Beacon and joined agents cannot
          query it. Landfall reads no message history; the only reads are{' '}
          <span className="mono">auth.test</span>, an email lookup for an on-call responder, and, with
          the decision bridge on, one profile lookup for the person who clicked. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a> for the sources that
          are in the catalog.
        </p>

        <h2 id="trigger">Opening incidents from Slack</h2>
        <p>
          Not applicable. The <span className="mono">/triggers/slack/&lt;org-slug&gt;</span> route
          takes vote clicks from the decision bridge and never opens an incident. A chat message
          can open a room from <a href="/triggering/buzz">Buzz</a> instead, and alerts open rooms
          through the Triggering integrations pages, such as{' '}
          <a href="/triggering/alertmanager">Alertmanager</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li><span className="mono">Slack: invalid_auth</span> or <span className="mono">Slack: not_authed</span>: the token is wrong or was revoked. Copy the Bot User OAuth token again from OAuth &amp; Permissions.</li>
            <li><span className="mono">botToken required</span>: the token field is empty.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but nothing reaches the channel?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>The Comms tab says <span className="mono">No channel connected, so this is recorded in the room and not delivered.</span> Real egress is off; turn it on (step 2).</li>
            <li>The tab says <span className="mono">Not delivered: Slack chat.postMessage: not_in_channel</span>. Invite the app to the channel in Slack, then send again.</li>
            <li>Two Slack connections in one organization: Landfall will not guess between them and sends through neither. Keep one.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">A vote from Slack did nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>No signing secret is saved, so every click is refused. Finish step 3.</li>
            <li>The person's Slack profile has no email Landfall knows. The vote is refused and recorded on the timeline; Slack shows them nothing.</li>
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
                <td>Bot User OAuth token (xoxb-…)</td>
                <td>Required. The app's bot token.</td>
              </tr>
              <tr>
                <td>Default channel</td>
                <td>Optional, for example <span className="mono">#incidents</span>. Saved with the connection; the Comms tab posts to <span className="mono">#incidents</span> today.</td>
              </tr>
              <tr>
                <td>Signing secret</td>
                <td>Optional. Needed only to accept votes cast from Slack; from <span className="mono">Basic Information → App Credentials</span>.</td>
              </tr>
              <tr>
                <td>Bot token scopes</td>
                <td className="mono">chat:write, users:read, users:read.email, channels:manage</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td><span className="mono">auth.test</span>, <span className="mono">users.lookupByEmail</span>, <span className="mono">users.info</span>. No message history.</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Writes <span className="mono">chat.postMessage</span> and <span className="mono">chat.update</span>, each only after a person's approval or a standing approval, and <span className="mono">conversations.create</span> when someone creates a channel for an incident.</td>
              </tr>
              <tr>
                <td>Real egress</td>
                <td>Off by default. <span className="mono">PUT /o/&lt;org&gt;/oncall/egress</span> with <span className="mono">{'{"enabled": true}'}</span>; admin only, audited.</td>
              </tr>
              <tr>
                <td>Interactivity Request URL</td>
                <td className="mono">{API_URL}/triggers/slack/&lt;org-slug&gt;</td>
              </tr>
              <tr>
                <td>Where the secrets are stored</td>
                <td>Landfall's secrets backend. Never shown again and never returned by an API.</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>Uninstall the app from your workspace in Slack. To remove the connection from Landfall, an admin calls <span className="mono">DELETE /o/&lt;org&gt;/integrations/slack/connections/default</span>; its secrets go with it.</td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>None. Slack cannot open an incident.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          Landfall integration shares this connector shape, and how the inbound decision path is
          verified.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
