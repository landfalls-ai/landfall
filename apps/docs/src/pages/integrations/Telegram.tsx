import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function TelegramDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Chat</div>
        <h1>Connecting Telegram to Landfall</h1>
        <p className="lead">
          Telegram is a chat Landfall posts incident updates to, through a bot you create. Landfall
          never reads your Telegram messages.
        </p>
        <ul>
          <li>
            <strong>As a channel:</strong> an update a person approves in Landfall is sent to a
            Telegram chat by your bot. Takes the bot token from @BotFather, and optionally a
            default chat id.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">approved update</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Your bot</div>
            <div className="fn">Bot API sendMessage</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Telegram</div>
            <div className="fn">a group or channel</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>A Telegram account, to talk to <span className="mono">@BotFather</span> and add the bot to a chat.</li>
          <li>An admin on your Landfall organization, to save the connection under <span className="mono">Integrations</span>.</li>
          <li>A personal Landfall API key. Turning on real egress and sending an update to Telegram have no screen yet, so both go through the API.</li>
        </ul>

        <h2 id="create-bot">1. Create a bot in Telegram</h2>
        <ol className="steps">
          <li>
            <h3>@BotFather → /newbot</h3>
            <p>
              Follow the prompts to name the bot. BotFather replies with its token. Keep it like a
              password: anyone holding it can act as the bot.
            </p>
          </li>
          <li>
            <h3>Add the bot to the chat, then read the chat id</h3>
            <p>
              Add the bot to the group or channel that should receive updates first; a bot can
              only post to a chat it belongs to, and in a channel it must be an administrator.
              Then send <span className="mono">/start@&lt;your bot's username&gt;</span> in the
              group, or post in the channel, so the bot receives an update from that chat. Open{' '}
              <span className="mono">https://api.telegram.org/bot&lt;token&gt;/getUpdates</span> and
              read <span className="mono">chat.id</span> from the reply. A group id is a negative
              number. The chat id is optional in Landfall, but without one each update must name
              its chat.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Chat → Telegram</h3>
            <p>
              Open <span className="mono">Integrations</span> in the left menu and select the
              Telegram tile under <span className="mono">Chat</span>. Paste the token into{' '}
              <span className="mono">Bot token</span> and the chat id into{' '}
              <span className="mono">Default chat id</span>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Telegram</div>
                </div>
                <img
                  src="/images/telegram/connect-panel.jpg"
                  alt="The Telegram panel in Landfall, Not configured, with the Bot token masked, Default chat id set to -1001234567890, the chat scope, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Telegram panel before saving. The chat id is a placeholder group id, and the
                token in this picture is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls the Bot API's <span className="mono">getMe</span> with the token. No
              message is sent. A working token shows <span className="mono">✓ connected</span> and
              the line <span className="mono">connected as @&lt;your bot&gt;</span>.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              The token goes to Landfall's secrets backend and is never shown again. The panel and
              the Telegram tile read <span className="mono">Configured</span>.
            </p>
          </li>
          <li>
            <h3>Turn on real egress (API only)</h3>
            <p>
              Real egress is off for every organization by default, and until it is on an approved
              update is recorded in the room and not delivered. An admin turns it on with a personal
              API key from <span className="mono">Your settings → API keys</span>. The switch covers
              every chat connection in the organization, and the change is audited.
            </p>
            <CodeBlock title="Terminal">
              {`curl -X PUT ${API_URL}/o/<your-org>/oncall/egress \\
  -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": true}'`}
            </CodeBlock>
          </li>
          <li>
            <h3>Send an update to Telegram (API only)</h3>
            <p>
              The incident's Comms tab drafts to <span className="mono">#incidents</span>, which is a
              Slack channel. An update for Telegram is drafted to the channel{' '}
              <span className="mono">telegram</span> (the default chat) or{' '}
              <span className="mono">telegram:&lt;chat id&gt;</span> through the comms API, then
              approved and sent by a person. The draft call returns the{' '}
              <span className="mono">messageId</span> and <span className="mono">version</span> the
              next two calls need.
            </p>
            <CodeBlock title="Terminal">
              {`BASE=${API_URL}/o/<your-org>/incidents/<incident-id>/comms/messages

curl -X POST $BASE -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" \\
  -d '{"channel": "telegram", "body": "Checkout errors are back to normal."}'

curl -X POST $BASE/<messageId>/approve -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" -d '{"version": "<version>"}'

curl -X POST $BASE/<messageId>/send -H "Authorization: Bearer lf_key_…"`}
            </CodeBlock>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          Each update arrives in the chat as a plain message from your bot. Any action in an update
          is written out as text for the reader to act on in the war room, because the bot does
          not receive button presses.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Not applicable. The connection only sends, so Telegram is not in the signal catalog and
          Beacon and joined agents cannot query it. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a> for the sources that
          are.
        </p>

        <h2 id="trigger">Opening incidents from Telegram</h2>
        <p>
          Not applicable. Landfall runs no bot webhook, so a Telegram message cannot open an
          incident. A chat message can open a room from <a href="/triggering/buzz">Buzz</a>, and
          alerts open rooms through the Triggering integrations pages, such as{' '}
          <a href="/triggering/alertmanager">Alertmanager</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li><span className="mono">Telegram HTTP 401</span> or <span className="mono">Telegram HTTP 404</span>: the token is wrong or was revoked. Copy it again from @BotFather.</li>
            <li><span className="mono">botToken required</span>: the token field is empty.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but no update reaches the chat?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Real egress is off, so the update was recorded as simulated. Turn it on (step 2).</li>
            <li><span className="mono">Telegram chat id required (no default chat configured)</span>: save a Default chat id, or draft to <span className="mono">telegram:&lt;chat id&gt;</span>.</li>
            <li><span className="mono">Telegram sendMessage: Bad Request: chat not found</span> or a similar Bot API error: the bot is not in that chat, or the id is wrong. Add the bot, then read the id again.</li>
            <li>The update was drafted to <span className="mono">#incidents</span> from the Comms tab, which goes to Slack. Draft it to <span className="mono">telegram</span> instead.</li>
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
                <td>Bot token</td>
                <td>Required. Issued by @BotFather.</td>
              </tr>
              <tr>
                <td>Default chat id</td>
                <td>Optional. The chat an update goes to when it names no other; the bot must be a member.</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td><span className="mono">getMe</span>, for Test connection only. No message history.</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Bot API <span className="mono">sendMessage</span>, only after a person approves the update. A draft to <span className="mono">telegram:&lt;chat id&gt;!msg=&lt;message id&gt;</span> edits that message with <span className="mono">editMessageText</span> instead.</td>
              </tr>
              <tr>
                <td>Channel name in the comms API</td>
                <td><span className="mono">telegram</span> or <span className="mono">telegram:&lt;chat id&gt;</span></td>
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
                <td>Send <span className="mono">/revoke</span> to @BotFather and pick the bot; the old token stops working. To remove the connection from Landfall, an admin calls <span className="mono">DELETE /o/&lt;org&gt;/integrations/telegram/connections/default</span>.</td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>None. Telegram cannot open an incident.</td>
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
