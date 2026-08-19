import React from 'react';

export function SlackDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Chat</div>
      <h1>Connecting Slack to Landfall</h1>
      <p className="lead">
        Slack is a notification channel, not a context source: connect it and Landfall posts
        incident updates into it — a dedicated channel per incident, and (when a responder's email
        matches a Slack account) a direct mention of the person actually on the hook. Landfall
        never reads your Slack workspace's message history.
      </p>

      <div className="flow">
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">incident update</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Slack</div>
          <div className="fn">dedicated channel</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>Permission to create a Slack app (or use an existing one) in your workspace.</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
      </ul>

      <h2>1. Create a Slack app and bot token</h2>
      <ol className="steps">
        <li>
          <h3>api.slack.com/apps → Create New App</h3>
          <p>
            Under <span className="mono">OAuth &amp; Permissions</span>, add the bot token scopes{' '}
            <span className="mono">chat:write</span>, <span className="mono">users:read.email</span>,
            and <span className="mono">channels:manage</span> — enough to post, match a responder by
            email, and create the per-incident channel.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">api.slack.com/apps · OAuth &amp; Permissions</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Slack app OAuth & Permissions page with bot token scopes.</span>
              </div>
            </div>
            <figcaption>Screenshot pending — see this guide's tracked follow-up.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Install the app to your workspace</h3>
          <p>Copy the resulting Bot User OAuth token (starts with <span className="mono">xoxb-</span>).</p>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Slack</span>, paste the
        bot token, optionally set a default channel, and run <span className="mono">Test connection</span>{' '}
        — it posts a real, visible test message.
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
              <td>Bot User OAuth token</td>
              <td className="mono">xoxb-… with chat:write, users:read.email, channels:manage</td>
            </tr>
            <tr>
              <td>Default channel</td>
              <td>Optional, e.g. <span className="mono">#incidents</span></td>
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
