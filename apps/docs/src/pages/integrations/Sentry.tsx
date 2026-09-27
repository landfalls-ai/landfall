import React from 'react';

export function SentryDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting Sentry to Landfall</h1>
      <p className="lead">
        Sentry is usually the first system to know an incident exists: most real incidents start
        life as an application exception, not an infrastructure alarm. This guide covers three
        things: creating a scoped auth token and pasting it in, what the room's AI agent can
        read once connected, and, under its own section below, wiring Sentry's issue-alert
        webhook so it opens a Landfall war room automatically.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Sentry</div>
          <div className="fn">Auth token</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>A Sentry account, and to know your organization's slug (shown in the URL after sign-in, e.g. <span className="mono">sentry.io/organizations/&lt;org-slug&gt;/</span>).</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
        <li>If you self-host Sentry: your instance's base URL. Landfall calls the same <span className="mono">/api/0/…</span> surface on any origin.</li>
      </ul>

      <h2>1. Create a Sentry auth token</h2>
      <p className="lead">
        Landfall only ever <em>reads</em> from Sentry: it verifies the token is alive and then
        reads issues/events when an incident is being investigated. An{' '}
        <strong>Internal Integration</strong>'s own token is the narrowest option: scoped to one
        internal integration you create and name, rather than a broad personal auth token. Give it{' '}
        <span className="mono">Read</span> access to <strong>Issue &amp; Event</strong> and{' '}
        <span className="mono">Read</span> access to <strong>Organization</strong>; nothing else is
        needed.
      </p>
      <ol className="steps">
        <li>
          <h3>Sentry → Settings → Developer Settings → New Internal Integration</h3>
          <p>Name it something you'll recognize later (e.g. <span className="mono">landfall-integration</span>).</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">sentry.io/settings/&lt;org-slug&gt;/developer-settings/new-internal/</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Sentry's New Internal Integration form, named and with Issue &amp; Event / Organization permissions set to Read.</span>
              </div>
            </div>
            <figcaption>Sentry's New Internal Integration form, named landfall-integration, with Issue &amp; Event and Organization permissions set to Read.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Permissions: Issue &amp; Event → Read, Organization → Read</h3>
          <p>
            Both are read-level, nothing more. Landfall never resolves, assigns, or otherwise
            mutates a Sentry issue through this token; the read plugin's operations are
            structurally read-only regardless of what a broader token could do.
          </p>
        </li>
        <li>
          <h3>Save, then copy the token</h3>
          <p>
            Sentry shows the token once, on the integration's detail page after saving. Copy it
            now: you'll paste it straight into Landfall in the next step.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">sentry.io/settings/&lt;org-slug&gt;/developer-settings/landfall-integration/</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Sentry showing a newly created Internal Integration's token value, with a copy-to-clipboard control.</span>
              </div>
            </div>
            <figcaption>The new Internal Integration's token value in Sentry, with its copy-to-clipboard control.</figcaption>
          </figure>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Sentry</span> for your
        organization. It asks for the token, your organization slug, and two optional fields: a
        default project slug (used when a read doesn't name one explicitly) and a self-hosted API
        base URL override.
      </p>
      <ol className="steps">
        <li>
          <h3>Paste the token and organization slug, then Test connection</h3>
          <p>
            Landfall calls Sentry's own organization-details API with the token before saving
            anything: a token that can't authenticate, or an organization slug Sentry doesn't
            recognize, is refused outright rather than stored as "configured but unverified."
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → Sentry</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Landfall's Sentry integration panel showing a green connected status and the message Sentry organization verified.</span>
              </div>
            </div>
            <figcaption>Landfall's Sentry integration panel with a green connected status and the message Sentry organization verified.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Save integration</h3>
          <p>Sentry now shows Configured alongside your organization's other connectors.</p>
        </li>
      </ol>

      <h2 id="triggering-heading">3. Triggering Landfall from Sentry</h2>
      <p>
        Connecting Sentry (above) lets the room's AI agent read your issues and events during
        an investigation. It's a separate step to have a Sentry issue-alert{' '}
        <em>open</em> that investigation in the first place; see{' '}
        <a href="/triggering/sentry">Triggering Integrations → Sentry</a> for the webhook setup,
        the exact body Sentry sends, and worked examples. The two are independent; most teams
        eventually set up both.
      </p>

      <div className="callout warn">
        <span className="callout-label">Test connection failed?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Double check the organization slug matches exactly what's in your Sentry URL; a typo is the most common cause.</li>
          <li>Confirm the Internal Integration hasn't been disabled or the token regenerated since you copied it.</li>
          <li>The token needs <span className="mono">Read</span> access to <strong>Organization</strong> at minimum; a token scoped to only Issue &amp; Event will be rejected by the verify call.</li>
          <li>Self-hosted Sentry: confirm the API base URL override has no trailing path beyond the origin (Landfall appends <span className="mono">/api/0/…</span> itself).</li>
        </ul>
      </div>

      <div className="callout warn">
        <span className="callout-label">Integration connects, but the agent can't find any issues?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            The connection test only checks organization-level read access. If the token is
            missing <span className="mono">Issue &amp; Event: Read</span>, issue/event queries fail
            with a permissions error even though the integration shows{' '}
            <strong>Configured</strong>.
          </li>
          <li>
            Edit the Internal Integration in Sentry and add the missing permission; no need to
            create a new token or reconnect in Landfall, the existing token keeps working.
          </li>
          <li>
            Confirm a default project slug is set (or that the agent is being asked about a
            specific one): <span className="mono">listIssues</span> needs a project.
          </li>
        </ul>
      </div>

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
              <td>Auth token</td>
              <td>A Sentry Internal Integration or Organization Auth Token, sent as <span className="mono">Authorization: Bearer</span></td>
            </tr>
            <tr>
              <td>Required scopes</td>
              <td><span className="mono">org:read</span> (connection check) + <span className="mono">event:read</span> (issue/event reads)</td>
            </tr>
            <tr>
              <td>Organization slug</td>
              <td>Your Sentry org's slug, shown in the URL after sign-in</td>
            </tr>
            <tr>
              <td>Default project slug</td>
              <td>Optional; used when a read doesn't name a project explicitly</td>
            </tr>
            <tr>
              <td>API base override</td>
              <td>Optional; leave blank for Sentry Cloud (<span className="mono">sentry.io</span>), set only for self-hosted Sentry</td>
            </tr>
            <tr>
              <td>Read operations</td>
              <td>
                Project issues (<span className="mono">listIssues</span>) and an issue's error
                events (<span className="mono">listIssueEvents</span>): stack traces, tags,
                breadcrumbs, not performance/tracing data. <span className="mono">full=true</span>{' '}
                on <span className="mono">listIssueEvents</span> returns the complete event
                payload, which can include request/user context; it is returned exactly as Sentry
                sends it, never filtered.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
