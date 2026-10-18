import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function AzureDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Azure to Landfall</h1>
        <p className="lead">
          Beacon, the room's AI agent, reads Azure Monitor metrics and Log Analytics logs during an
          investigation, through one app registration (service principal) you create and scope
          yourself.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> the app registration's Directory (tenant) ID,
            Application (client) ID and a client secret.
          </li>
          <li>
            <strong>As a trigger:</strong> not yet. See{' '}
            <a href="#trigger">Opening incidents from Azure</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Azure</div>
            <div className="fn">app registration</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Context sources</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Beacon</div>
            <div className="fn">Azure Monitor reads</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>A Microsoft Entra ID tenant, and permission to register an application in it.</li>
          <li>
            Permission to add role assignments on the subscription or resource group Landfall
            should see.
          </li>
          <li>An admin seat on your Landfall organization. The Integrations page is admin-only.</li>
        </ul>

        <h2 id="register-app">1. Register an app in Entra ID</h2>
        <p>
          Give the app registration read-only roles scoped to what an investigation needs, not a
          broad Owner or Contributor role.
        </p>
        <ol className="steps">
          <li>
            <h3>Entra ID → App registrations → New registration</h3>
            <p>
              Name it something recognizable, such as{' '}
              <span className="mono">landfall-integration</span>, keep{' '}
              <strong>Accounts in this organizational directory only</strong>, and register it.
              No redirect URI is needed.
            </p>
          </li>
          <li>
            <h3>Overview → copy the Directory (tenant) ID and Application (client) ID</h3>
            <p>Both are on the app registration's Overview page right after you create it.</p>
          </li>
          <li>
            <h3>Certificates &amp; secrets → New client secret</h3>
            <p>
              Copy the secret's <strong>Value</strong>, not its Secret ID, straight away. Azure
              shows it once. Note its expiry date: when the secret expires, create a new one and
              save it in Landfall again.
            </p>
          </li>
          <li>
            <h3>Subscription → Access control (IAM) → Add role assignment</h3>
            <p>
              Assign these three roles to the app registration, at the subscription or the
              resource group Landfall should see:
            </p>
            <ul>
              <li>
                <span className="mono">Reader</span>: sees the subscription and its resources.
              </li>
              <li>
                <span className="mono">Monitoring Reader</span>: reads Azure Monitor metrics and
                metric definitions.
              </li>
              <li>
                <span className="mono">Log Analytics Reader</span>: queries Log Analytics
                workspaces (through Azure Resource Manager; no separate workspace credential is
                needed).
              </li>
            </ul>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Microsoft Azure</h3>
            <p>
              Open <strong>Integrations</strong> in the left menu, pick{' '}
              <strong>Microsoft Azure</strong> under Context sources, and paste the three values.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Microsoft Azure</div>
                </div>
                <img
                  src="/images/azure/connect-panel.jpg"
                  alt="The Microsoft Azure panel, Not connected, with Directory (tenant) ID and Application (client) ID filled with all-zero example GUIDs, the Client secret shown as dots with a note that it is stored in the vault and never shown again, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The panel before saving. The two IDs are all-zero examples and the client secret
                is masked. Landfall never displays a secret value back.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall exchanges the client secret for an Azure Resource Manager token and lists
              the subscriptions it can see. On success the panel shows{' '}
              <strong>✓ connected</strong> and the line{' '}
              <span className="mono">
                Azure service principal authenticated (ARM access confirmed)
              </span>
              .
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Saving runs the same check again and refuses credentials that fail it. The client
              secret goes to Landfall's secret manager. Microsoft Azure then reads{' '}
              <strong>Configured</strong> under Context sources.
            </p>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          In a war room, a chart Beacon builds from Azure names its source in the widget's Info
          panel. Source reads <strong>Azure Monitor</strong>, and the query names{' '}
          <span className="mono">azure-monitor</span> and the operation, such as{' '}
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
                <td className="mono">azure-monitor/discover</td>
                <td>The metric definitions available for one resource (by its ARM resource URI)</td>
              </tr>
              <tr>
                <td className="mono">azure-monitor/queryMetrics</td>
                <td>A metric time series for one resource over a window</td>
              </tr>
              <tr>
                <td className="mono">azure-monitor/discoverLogs</td>
                <td>The tables with recent data in one Log Analytics workspace</td>
              </tr>
              <tr>
                <td className="mono">azure-monitor/queryLogs</td>
                <td>The result of a KQL query against that workspace over a window</td>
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

        <h2 id="trigger">Opening incidents from Azure</h2>
        <p>
          Not yet. Azure is a telemetry source today: Beacon reads Azure Monitor metrics and Log
          Analytics logs during an investigation. Opening incidents from Azure Monitor alerts is
          not built yet. If those alerts already page you through{' '}
          <a href="/integrations/pagerduty#trigger">PagerDuty</a> or{' '}
          <a href="/integrations/opsgenie#trigger">Opsgenie</a>, connect that tool's trigger and the page
          opens the room.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              A line starting <span className="mono">Azure token exchange HTTP</span> carries
              Entra ID's own reason. Check the tenant ID and client ID, and that you pasted the
              secret's Value rather than its Secret ID, and that the secret has not expired.
            </li>
            <li>
              A 401 or 403 from the Resource Manager check means the token works but has no Azure
              Resource Manager access. Check the role assignment.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <p style={{ margin: 0 }}>
            A connection that passes Test connection does not necessarily have Monitoring Reader
            and Log Analytics Reader. Without them, Beacon's reads fail with a 401 or 403. Also
            check that the role assignments cover the subscription or resource group the
            incident's resources are in.
          </p>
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
                <td>Directory (tenant) ID</td>
                <td>Entra ID tenant GUID, required</td>
              </tr>
              <tr>
                <td>Application (client) ID</td>
                <td>The app registration's client ID, required</td>
              </tr>
              <tr>
                <td>Client secret</td>
                <td>A client secret for the app registration, required; stored, never shown back</td>
              </tr>
              <tr>
                <td>Roles</td>
                <td>
                  <span className="mono">Reader</span>,{' '}
                  <span className="mono">Monitoring Reader</span>,{' '}
                  <span className="mono">Log Analytics Reader</span>
                </td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">azure-monitor</span>: discover, queryMetrics,
                  discoverLogs, queryLogs
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only: metric, table and query reads through Azure Resource Manager, with no write operation</td>
              </tr>
              <tr>
                <td>Secret storage</td>
                <td>Landfall's secret manager, never its database</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Delete the client secret or the app registration in Entra ID, or remove its role
                  assignments
                </td>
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
