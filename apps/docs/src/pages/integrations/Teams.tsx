import React from 'react';

export function TeamsDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Chat</div>
      <h1>Connecting Microsoft Teams to Landfall</h1>
      <p className="lead">
        Teams is a notification channel, not a context source: connect it and Landfall posts
        incident updates into the channel behind an Incoming Webhook. Landfall never reads your
        Teams workspace's message history.
      </p>

      <div className="flow">
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">incident update</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Teams</div>
          <div className="fn">incoming webhook</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>Permission to add an Incoming Webhook connector to a Teams channel.</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
      </ul>

      <h2>1. Add an Incoming Webhook to a channel</h2>
      <ol className="steps">
        <li>
          <h3>Teams channel → Connectors (or Workflows) → Incoming Webhook</h3>
          <p>Name it (e.g. <span className="mono">Landfall</span>) and create it.</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">teams.microsoft.com · Channel connectors</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Teams channel's Incoming Webhook connector setup.</span>
              </div>
            </div>
            <figcaption>A Teams channel's Incoming Webhook connector setup, named Landfall, with the webhook URL shown after creation.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Copy the webhook URL</h3>
          <p>Teams shows it once, on creation: the URL itself is the credential.</p>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Microsoft Teams</span>,
        paste the webhook URL, and run <span className="mono">Test connection</span>. Teams has no
        read/ping API for a webhook, so the test posts a real, visible message to the channel. The
        test posts regardless, but incident updates do not: real egress is off for every
        organization by default, so also switch on{' '}
        <span className="mono">On-call → Real egress</span>, or every update will be simulated and
        the channel will stay silent.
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
              <td>Incoming webhook URL</td>
              <td>The Teams channel's incoming-webhook URL, the credential itself</td>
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
