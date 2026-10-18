import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function GcpDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Google Cloud to Landfall</h1>
        <p className="lead">
          Beacon, the room's AI agent, reads Cloud Monitoring metrics and Cloud Logging entries
          for one Google Cloud project, through a service account key you create and scope
          yourself.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> one service account JSON key. Beacon reads the project
            the key belongs to.
          </li>
          <li>
            <strong>As a trigger:</strong> not yet. See{' '}
            <a href="#trigger">Opening incidents from Google Cloud</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Google Cloud</div>
            <div className="fn">service account key</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Context sources</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Beacon</div>
            <div className="fn">Monitoring and Logging reads</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A Google Cloud project, and permission to create a service account, grant it roles and
            create a key for it.
          </li>
          <li>An admin seat on your Landfall organization. The Integrations page is admin-only.</li>
        </ul>

        <h2 id="create-key">1. Create a service account and key</h2>
        <p>
          Give the service account read-only roles scoped to what an investigation needs, not{' '}
          <span className="mono">Editor</span> or <span className="mono">Owner</span>. Create it
          in the project whose telemetry Beacon should read.
        </p>
        <ol className="steps">
          <li>
            <h3>IAM &amp; Admin → Service Accounts → Create service account</h3>
            <p>
              Name it something recognizable, such as{' '}
              <span className="mono">landfall-integration</span>, and continue.
            </p>
          </li>
          <li>
            <h3>Grant this service account access to project: Viewer, Monitoring Viewer, Logs Viewer</h3>
            <ul>
              <li>
                <span className="mono">roles/viewer</span> (Viewer): sees the project and its
                resources.
              </li>
              <li>
                <span className="mono">roles/monitoring.viewer</span> (Monitoring Viewer): reads
                Cloud Monitoring time series and metric descriptors.
              </li>
              <li>
                <span className="mono">roles/logging.viewer</span> (Logs Viewer): reads Cloud
                Logging entries and log names.
              </li>
            </ul>
            <p>Then finish creating the service account.</p>
          </li>
          <li>
            <h3>Keys → Add key → Create new key → JSON</h3>
            <p>
              Google Cloud downloads the key file once. You paste its full contents into Landfall
              next. The key's <span className="mono">project_id</span> is the project Beacon
              reads.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Google Cloud</h3>
            <p>
              Open <strong>Integrations</strong> in the left menu, pick{' '}
              <strong>Google Cloud</strong> under Context sources, and paste the whole JSON key
              into <strong>Service account key (JSON)</strong>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Google Cloud</div>
                </div>
                <img
                  src="/images/gcp/connect-panel.jpg"
                  alt="The Google Cloud panel, Not connected, with the Service account key (JSON) field shown as dots, a note that it is stored in the vault and never shown again, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The panel before saving, with a pasted key. The key is masked, and Landfall never
                displays it back.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall signs a token request with the key and lists one project through Resource
              Manager. On success the panel shows <strong>✓ connected</strong> and the line{' '}
              <span className="mono">
                Google Cloud service account authenticated (&lt;client_email&gt;)
              </span>
              , naming the service account.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Saving runs the same check again and refuses a key that fails it. The key goes to
              Landfall's secret manager. Google Cloud then reads <strong>Configured</strong> under
              Context sources.
            </p>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          In a war room, a chart Beacon builds from Google Cloud names its source in the widget's
          Info panel. Source reads <strong>Google Cloud Monitoring</strong>, and the query names{' '}
          <span className="mono">gcp-monitoring</span> and the operation, such as{' '}
          <span className="mono">queryMetrics</span>.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operation</th>
                <th>What comes back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">gcp-monitoring/discover</td>
                <td>The metric types available in the project, optionally filtered</td>
              </tr>
              <tr>
                <td className="mono">gcp-monitoring/queryMetrics</td>
                <td>Time series matching a Monitoring filter over a window</td>
              </tr>
              <tr>
                <td className="mono">gcp-monitoring/discoverLogs</td>
                <td>The log names with entries in the project</td>
              </tr>
              <tr>
                <td className="mono">gcp-monitoring/queryLogs</td>
                <td>Log entries matching an optional Logging filter over a window</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          These operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span>. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Google Cloud</h2>
        <p>
          Not yet. Google Cloud is a telemetry source today: Beacon reads Cloud Monitoring metrics
          and Cloud Logging entries. Opening incidents from Google Cloud alerts is not built yet.
          If those alerts already page you through{' '}
          <a href="/integrations/pagerduty#trigger">PagerDuty</a> or{' '}
          <a href="/integrations/opsgenie#trigger">Opsgenie</a>, connect that tool's trigger and the page
          opens the room.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              <span className="mono">serviceAccountJson is not valid JSON</span> or{' '}
              <span className="mono">service account key missing client_email or private_key</span>{' '}
              means part of the file was pasted. Paste the whole file again.
            </li>
            <li>
              A line starting <span className="mono">GCP token exchange HTTP</span> carries
              Google's own reason, for example a key that was deleted or disabled.
            </li>
            <li>
              A 401 or 403 from the Resource Manager check means the key works but has no
              Resource Manager access. Grant the service account the Viewer role.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              A service account that passes Test connection does not necessarily have Monitoring
              Viewer and Logs Viewer. Without them, Beacon's reads fail with a 403.
            </li>
            <li>
              Beacon reads only the project named in the key's{' '}
              <span className="mono">project_id</span>. Telemetry in another project needs a
              service account and key created in that project.
            </li>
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
                <td>Service account key (JSON)</td>
                <td>
                  The full service account JSON key, with{' '}
                  <span className="mono">client_email</span>,{' '}
                  <span className="mono">private_key</span> and{' '}
                  <span className="mono">project_id</span>; required
                </td>
              </tr>
              <tr>
                <td>Project</td>
                <td>The key's <span className="mono">project_id</span></td>
              </tr>
              <tr>
                <td>Roles</td>
                <td>
                  <span className="mono">roles/viewer</span>,{' '}
                  <span className="mono">roles/monitoring.viewer</span>,{' '}
                  <span className="mono">roles/logging.viewer</span>
                </td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">gcp-monitoring</span>: discover, queryMetrics,
                  discoverLogs, queryLogs
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Read-only. Reads request only the{' '}
                  <span className="mono">monitoring.read</span> and{' '}
                  <span className="mono">logging.read</span> scopes, and there is no write
                  operation
                </td>
              </tr>
              <tr>
                <td>Secret storage</td>
                <td>Landfall's secret manager, never its database</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>Delete the key on the service account's Keys tab, or delete the service account</td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>None yet</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
