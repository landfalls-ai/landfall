import React from 'react';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function OpsgenieDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Paging</div>
      <h1>Connecting Opsgenie to Landfall</h1>
      <p className="lead">
        Opsgenie connects to Landfall in two independent directions, like Datadog and PagerDuty:{' '}
        <strong>Read</strong>: an API key so Landfall knows what's paging, and{' '}
        <strong>Trigger</strong>: an action webhook that opens a Landfall war room the moment an
        alert fires. You can set up either one alone, or both.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Opsgenie</div>
          <div className="fn">API key + webhook</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>An Opsgenie account with permission to create an API integration and configure action webhooks.</li>
        <li>An admin (owner/admin role) on your Landfall organization for both halves below.</li>
      </ul>

      <h2 id="read">1. Read: an API key</h2>
      <ol className="steps">
        <li>
          <h3>Opsgenie → Settings → Integrations → Add integration → API</h3>
          <p>
            Generate a <span className="mono">GenieKey</span> (API integration key). Note your
            account's region too: EU accounts use <span className="mono">api.eu.opsgenie.com</span>.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">app.opsgenie.com/settings/integration/add/API</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Opsgenie's Add API Integration page.</span>
              </div>
            </div>
            <figcaption>Opsgenie's Add API Integration page with the generated GenieKey shown.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Add it to Landfall</h3>
          <p>
            In Landfall, open <span className="mono">Settings → Integrations → Opsgenie</span>,
            paste the key, select your region, and run <span className="mono">Test connection</span>.
          </p>
        </li>
      </ol>

      <h2 id="trigger">2. Trigger: Opsgenie opens a war room</h2>
      <p className="lead">
        Opsgenie's action webhook posts to Landfall's <span className="mono">POST /triggers/opsgenie</span>{' '}
        endpoint on <strong>Create</strong>, and can also <strong>Acknowledge</strong>/
        <strong>Close</strong> an already-open war room raised from the same alert. Every delivery
        is authenticated by a per-organization shared secret, checked against a header Opsgenie
        sends on every request; never trusted from the request body.
      </p>
      <ol className="steps">
        <li>
          <h3>Issue a webhook secret</h3>
          <p>
            This step doesn't have a button in the app yet: an owner/admin issues it via the API:
          </p>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <td>Request</td>
                  <td className="mono">POST /o/&lt;your-org-slug&gt;/triggers/opsgenie-secret</td>
                </tr>
                <tr>
                  <td>Auth</td>
                  <td>Your normal Landfall session/API token, owner or admin role</td>
                </tr>
                <tr>
                  <td>Response</td>
                  <td className="mono">200 {'{ "secret": "<64 hex characters>" }'}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p>The secret is shown once: store it, you'll paste it into Opsgenie next.</p>
        </li>
        <li>
          <h3>Opsgenie → Settings → Integrations → Add integration → Webhook</h3>
          <p>Point the webhook at Landfall's trigger URL and add the secret as a custom header:</p>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <td>Webhook URL</td>
                  <td className="mono">{API_URL}/triggers/opsgenie</td>
                </tr>
                <tr>
                  <td>Header name</td>
                  <td className="mono">x-landfall-opsgenie-secret</td>
                </tr>
                <tr>
                  <td>Header value</td>
                  <td>The secret from the previous step</td>
                </tr>
              </tbody>
            </table>
          </div>
        </li>
      </ol>

      <div className="callout warn">
        <span className="callout-label">Why every delivery gets a 202, even ones Landfall ignores</span>
        <p style={{ margin: 0 }}>
          Opsgenie retries a non-2xx delivery with backoff and eventually disables the webhook
          outright. Landfall answers <span className="mono">202</span> to every authenticated
          delivery, including an action it doesn't act on, so an odd-but-authenticated payload
          doesn't turn into an infinite retry loop.
        </p>
      </div>

      <h2 id="enabling-writes">3. Enabling writes: acknowledge/close from the room</h2>
      <p>
        By default this connection is read-only. An org admin can opt in, under Integrations →
        Opsgenie → <strong>Enable Opsgenie writes</strong>, to letting a room member acknowledge or
        close the linked alert without leaving Landfall. No new credential is needed — the same
        GenieKey above is reused, and it must have <strong>Update Access</strong> enabled for a
        write to succeed.
      </p>
      <div className="callout warn">
        <span className="callout-label">Minimal by design — this is transitional, sunset-aware code</span>
        <p style={{ margin: 0 }}>
          Opsgenie support has a hard expiry (2027-04-05) alongside the platform's own migration
          window; this write path exists to serve teams still migrating off Opsgenie during that
          window and is deliberately the smallest of the paging-write capabilities. As with
          PagerDuty, every write is a human-approved room action — never automatic — and each
          acknowledge/close call is <strong>accepted asynchronously</strong> by Opsgenie
          (<span className="mono">202</span>, a request id) rather than confirmed complete inline.
        </p>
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
              <td>API key (GenieKey)</td>
              <td>Opsgenie API integration key, used for reads</td>
            </tr>
            <tr>
              <td>Region</td>
              <td className="mono">us (default) · eu</td>
            </tr>
            <tr>
              <td>Trigger actions handled</td>
              <td className="mono">Create → opens/attaches · Acknowledge/Close → recorded on the linked incident</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="lead">
        See <a href="/architecture/integrations">Integrations architecture</a> for how every
        Landfall integration shares this same connector shape, and today's actual agent-access
        status (Opsgenie's read connection isn't yet wired into the room's AI agent's dynamic
        query surface, unlike AWS/Datadog/Coralogix/GitHub).
      </p>
    </div>
  );
}
