import React from 'react';

export function GcpDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Cloud</div>
      <h1>Connecting Google Cloud to Landfall</h1>
      <p className="lead">
        Landfall reads your GCP resource state through a single service-account key you create and
        scope yourself. One JSON key is all it needs; nothing else is stored.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">GCP</div>
          <div className="fn">Service account key</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>A GCP project, and permission to create a service account and key in it.</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
      </ul>

      <h2>1. Create a service account and key</h2>
      <p className="lead">
        Give the service account a read-only role scoped to what an investigation needs (e.g.{' '}
        <span className="mono">roles/viewer</span> at the project level), not
        <span className="mono">Editor</span>/<span className="mono">Owner</span>.
      </p>
      <ol className="steps">
        <li>
          <h3>IAM &amp; Admin → Service Accounts → Create Service Account</h3>
          <p>Name it something recognizable (e.g. <span className="mono">landfall-integration</span>).</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">console.cloud.google.com/iam-admin/serviceaccounts</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">GCP's Service Accounts page.</span>
              </div>
            </div>
            <figcaption>The Service Accounts page in Google Cloud Console with a new landfall-integration service account being created.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Grant it a read-only role</h3>
          <p>
            <span className="mono">roles/viewer</span> at the project (or narrower resource) level
            is enough for the room's AI agent's read-only queries.
          </p>
        </li>
        <li>
          <h3>Keys → Add key → Create new key → JSON</h3>
          <p>GCP downloads the key file once: you'll paste its full contents into Landfall next.</p>
        </li>
        <li>
          <h3>Grant Cloud Monitoring/Logging telemetry access (epic #275)</h3>
          <p>
            Beacon, the room's AI agent reads live Cloud Monitoring metrics and Cloud Logging
            entries through this same service account, not just the connection health check
            above. Add these two IAM roles alongside (or instead of, if narrower is preferred)
            the general <span className="mono">roles/viewer</span> role:
          </p>
          <ul>
            <li><span className="mono">roles/monitoring.viewer</span> — read Cloud Monitoring time series and metric descriptors.</li>
            <li><span className="mono">roles/logging.viewer</span> — read Cloud Logging entries and log names.</li>
          </ul>
          <p>
            A service account that already passes <span className="mono">Test connection</span>{' '}
            above is not guaranteed to have these two roles — without them, the agent's reads
            will fail with a 403 the same way any other under-permissioned GCP call would.
          </p>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Google Cloud</span> and
        paste the full JSON key file's contents, then run <span className="mono">Test connection</span>.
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
              <td>Service account key (JSON)</td>
              <td>The full service-account JSON key (contains <span className="mono">client_email</span> + <span className="mono">private_key</span>)</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="lead">
        This connection is read-only: the agent queries resource state, it never writes. See{' '}
        <a href="/architecture/integrations">Integrations architecture</a> for how every Landfall
        integration shares this same connector shape, and today's actual agent-access and
        incident-triggering status per integration (GCP is a genuine telemetry source today — the
        room's AI agent reads Cloud Monitoring metrics and Cloud Logging entries during an
        investigation; incident-triggering from GCP's own alerts is tracked as a follow-up, not
        yet built).
      </p>
    </div>
  );
}
