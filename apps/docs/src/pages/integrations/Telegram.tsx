import React from 'react';

export function TelegramDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Chat</div>
      <h1>Connecting Telegram to Landfall</h1>
      <p className="lead">
        Telegram is a notification channel, not a context source: connect it and Landfall posts
        incident updates to a chat through a bot you create. Landfall never reads your Telegram
        message history.
      </p>

      <div className="flow">
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">incident update</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Telegram</div>
          <div className="fn">bot → chat</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>A Telegram account to talk to <span className="mono">@BotFather</span> and create a bot.</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
      </ul>

      <h2>1. Create a bot with @BotFather</h2>
      <ol className="steps">
        <li>
          <h3>Message @BotFather → /newbot</h3>
          <p>Follow the prompts to name your bot; BotFather replies with a bot token.</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">t.me/BotFather</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">a Telegram chat with @BotFather creating a new bot.</span>
              </div>
            </div>
            <figcaption>A Telegram chat with @BotFather creating a new bot and replying with its bot token.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Get a chat id (optional, for a default chat)</h3>
          <p>
            Add the bot to the group/channel you want updates in, send it a message, then read the
            chat id off <span className="mono">api.telegram.org/bot&lt;token&gt;/getUpdates</span>.
          </p>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Telegram</span>, paste
        the bot token, optionally set a default chat id, and run <span className="mono">Test connection</span>{' '}
        (a read-only <span className="mono">getMe</span> call; no message is sent). Incident
        updates need one more switch: real egress is off for every organization by default, so
        turn on <span className="mono">On-call → Real egress</span>, or every update will be
        simulated and the chat will stay silent.
      </p>

      <h2>Reference</h2>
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
              <td>Issued by @BotFather</td>
            </tr>
            <tr>
              <td>Default chat id</td>
              <td>Optional</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="lead">
        See <a href="/architecture/integrations">Integrations architecture</a> for how every
        Landfall integration shares this same connector shape.
      </p>
    </div>
  );
}
