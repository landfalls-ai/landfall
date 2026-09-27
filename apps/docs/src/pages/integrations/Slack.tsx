import React from 'react';

export function SlackDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Chat</div>
      <h1>Connecting Slack to Landfall</h1>
      {/*
        Landfall Edge US8 (T205): this page's original lead made an
        outbound-only promise — "Slack is a notification channel, not a context
        source… Landfall never reads your Slack workspace's message history."
        Vote-from-chat adds an inbound path, so the promise is RESTATED PRECISELY
        rather than deleted: Landfall still reads no message history, and the two
        things it now does read are named. A promise quietly dropped is worse
        than one that was never made.
      */}
      <p className="lead">
        Slack is a notification channel, and now optionally a decision channel. Connect it and
        Landfall posts incident updates into it: a dedicated channel per incident, and (when a
        responder's email matches a Slack account) a direct mention of the person actually on the
        hook. If you turn on the optional decision bridge, people in the channel can also vote on an
        open decision without leaving Slack.
      </p>
      <p>
        <strong>Landfall still never reads your Slack workspace's message history.</strong> With the
        decision bridge on, exactly two things travel back from Slack, both of them only when
        someone clicks a Landfall button: the click itself, and a single{' '}
        <span className="mono">users.info</span> profile lookup for the person who clicked, so their
        vote can be attributed to the right Landfall account. Nothing else is read, and nothing is
        read at all unless you turn the bridge on.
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
        <div className="flow-arrow">←</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">a vote, if you enable it</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>Permission to create a Slack app (or use an existing one) in your workspace.</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
        <li>Only for the decision bridge: your Slack workspace ID, and the ability to set an Interactivity Request URL on the app.</li>
      </ul>

      <h2>1. Create a Slack app and bot token</h2>
      <ol className="steps">
        <li>
          <h3>api.slack.com/apps → Create New App</h3>
          <p>
            Under <span className="mono">OAuth &amp; Permissions</span>, add the bot token scopes{' '}
            <span className="mono">chat:write</span>, <span className="mono">users:read</span>,{' '}
            <span className="mono">users:read.email</span>, and{' '}
            <span className="mono">channels:manage</span>, enough to post, match a responder by
            email, create the per-incident channel, and (for the decision bridge) resolve the person
            who clicked a vote button back to their Landfall account.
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
                <span className="label">Slack app OAuth &amp; Permissions page, with the four bot token scopes added and the Bot User OAuth token at the top of the page.</span>
              </div>
            </div>
            <figcaption>The Slack app's OAuth &amp; Permissions page with chat:write, users:read, users:read.email and channels:manage added, and the Bot User OAuth token at the top.</figcaption>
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
        bot token, optionally set a default channel, and run{' '}
        <span className="mono">Test connection</span> (a read-only{' '}
        <span className="mono">auth.test</span> call; nothing is posted). Then switch on Real
        egress under <span className="mono">On-call → Real egress</span>. It is off for every
        organization by default, and until it is on every incident update, per-incident channel
        and mention is simulated and nothing reaches your workspace.
      </p>
      <p>
        That is the whole setup for the notification channel. Everything below is optional, and
        nothing changes for an existing connection until you do it.
      </p>

      <h2>3. Optional: let people vote from Slack</h2>
      {/*
        The migration note (T204). This is a CUSTOMER-SIDE dependency, not a
        deploy: an existing Slack app has no Interactivity Request URL and no
        signing secret in Landfall, so the inbound route refuses every delivery
        until both are set. Said plainly here, because the failure mode of not
        saying it is a button that silently does nothing.
      */}
      <div className="callout">
        <p>
          <strong>Existing connections keep working, unchanged.</strong> The decision bridge is off
          until you complete this section. Until then Landfall refuses every inbound delivery from
          Slack — there is no signing secret stored, and a connection without one cannot accept a
          click.
        </p>
      </div>
      <ol className="steps">
        <li>
          <h3>Copy the app's Signing Secret</h3>
          <p>
            In your Slack app, open <span className="mono">Basic Information → App Credentials</span>{' '}
            and copy the <span className="mono">Signing Secret</span>. This is what proves an inbound
            click really came from your workspace; Landfall verifies it on every delivery and refuses
            anything that does not match, including a replay of a genuine click more than five
            minutes old.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">api.slack.com/apps · Basic Information</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Basic Information → App Credentials, with the Signing Secret field revealed and its Copy button highlighted.</span>
              </div>
            </div>
            <figcaption>The App Credentials section under Basic Information with the Signing Secret revealed and its Copy button highlighted.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Set the Interactivity Request URL</h3>
          <p>
            Open <span className="mono">Interactivity &amp; Shortcuts</span>, turn Interactivity on,
            and set the Request URL to{' '}
            <span className="mono">https://&lt;your-landfall-host&gt;/triggers/slack/&lt;your-org-slug&gt;</span>.
            The org slug is the one in your Landfall URLs (<span className="mono">/o/&lt;slug&gt;/…</span>).
            Slack will POST to this URL every time someone clicks a Landfall button.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">api.slack.com/apps · Interactivity &amp; Shortcuts</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Interactivity toggle switched on, with the Request URL field filled in and the org slug segment called out.</span>
              </div>
            </div>
            <figcaption>The Interactivity &amp; Shortcuts page with Interactivity switched on and the Request URL filled in, the org slug segment called out.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Paste the signing secret into Landfall</h3>
          <p>
            Back in <span className="mono">Settings → Integrations → Slack</span>, paste it into{' '}
            <span className="mono">Signing secret</span> and save. Like every other credential, it is
            stored in the secrets backend and is never shown again or returned by any API.
          </p>
        </li>
        <li>
          <h3>Bridge one incident's channel, and approve it</h3>
          <p>
            On an incident with a dedicated channel, bind the bridge with your Slack workspace ID
            (<span className="mono">Settings → About this workspace</span> in Slack, a{' '}
            <span className="mono">T…</span> value) and choose whether votes may be cast from it.
            Then grant the bridge's <strong>standing approval</strong>.
          </p>
          <p>
            The approval is what lets an entry post without someone clicking approve on each
            message. It is bound to the exact configuration you approved: change the channel, or turn
            voting on or off, and the approval stops applying immediately and entries go back to
            waiting for a human. There is nothing to remember to revoke.
          </p>
        </li>
      </ol>

      <h2>What appears in the channel, and what does not</h2>
      <p>
        The bridge posts a bounded list of significant entries, each carrying who or what produced
        it: new findings, new hypotheses, a decision opened, a decision reached, a line of
        investigation ruled out, and the incident being resolved or closed. It does{' '}
        <strong>not</strong> relay the war room's conversation, and it does not relay captured
        investigation activity from anyone's local tooling.
      </p>
      <p>
        If Slack is unavailable, the incident is unaffected — nothing in Landfall waits on the
        bridge in either direction. One consequence is worth stating plainly: a vote clicked in
        Slack during a Slack outage is simply never delivered, and Landfall has no way to learn it
        happened. The war room remains the authoritative place to vote, and an open decision stays
        visibly open until someone reaches a majority there.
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
              <td className="mono">xoxb-… with chat:write, users:read, users:read.email, channels:manage</td>
            </tr>
            <tr>
              <td>Default channel</td>
              <td>Optional, e.g. <span className="mono">#incidents</span></td>
            </tr>
            <tr>
              <td>Signing secret</td>
              <td>Optional. Required only to accept votes cast from Slack; from <span className="mono">Basic Information → App Credentials</span></td>
            </tr>
            <tr>
              <td>Interactivity Request URL</td>
              <td className="mono">https://&lt;host&gt;/triggers/slack/&lt;org-slug&gt;</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="lead">
        See <a href="/architecture/integrations">Integrations architecture</a> for how every
        Landfall integration shares this same connector shape, and for how the inbound decision
        path is verified.
      </p>
    </div>
  );
}
