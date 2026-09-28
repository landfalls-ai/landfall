import React from 'react';

export function AzureDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Cloud</div>
      <h1>Connecting Azure to Landfall</h1>
      <p className="lead">
        Landfall reads your Azure resource state through a single app registration (service
        principal) you create and scope yourself. Three values (a tenant ID, a client ID, and a
        client secret) are all it needs; nothing else is stored.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Azure</div>
          <div className="fn">App registration</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>An Azure AD (Entra ID) tenant, and permission to register an application in it.</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
      </ul>

      <h2>1. Register an app in Entra ID</h2>
      <p className="lead">
        Give the app registration read-only access scoped to what an investigation actually needs
        (e.g. <span className="mono">Reader</span> at the subscription or resource-group level),
        not a broad Owner/Contributor role.
      </p>
      <ol className="steps">
        <li>
          <h3>Entra ID → App registrations → New registration</h3>
          <p>Name it something recognizable (e.g. <span className="mono">landfall-integration</span>).</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">portal.azure.com/#view/Microsoft_AAD_RegisteredApps</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Entra ID's App registrations page.</span>
              </div>
            </div>
            <figcaption>The App registrations page in Entra ID with a new landfall-integration registration.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Copy the Directory (tenant) ID and Application (client) ID</h3>
          <p>Both are shown on the app registration's Overview page immediately after creation.</p>
        </li>
        <li>
          <h3>Certificates &amp; secrets → New client secret</h3>
          <p>
            Copy the secret's <strong>value</strong> (not its ID) immediately: Azure shows it once.
          </p>
        </li>
        <li>
          <h3>Grant a read-only role</h3>
          <p>
            Under the subscription or resource group Landfall should see, add a role assignment for
            the app registration; <span className="mono">Reader</span> is enough for the
            room's AI agent's read-only queries.
          </p>
        </li>
        <li>
          <h3>Grant Azure Monitor telemetry access (epic #275)</h3>
          <p>
            Beacon, the room's AI agent reads live Azure Monitor metrics and Log Analytics logs
            through this same app registration, not just the connection health check above. Add
            these two roles alongside (or instead of, if narrower is preferred) the general{' '}
            <span className="mono">Reader</span> role:
          </p>
          <ul>
            <li><span className="mono">Monitoring Reader</span> — read Azure Monitor metrics and metric definitions.</li>
            <li><span className="mono">Log Analytics Reader</span> — query Log Analytics workspaces (via Azure Resource Manager; no separate workspace credential is needed).</li>
          </ul>
          <p>
            A connection that already passes <span className="mono">Test connection</span> above
            is not guaranteed to have these two roles — without them, the agent's reads will fail
            with a 401/403 the same way any other under-permissioned Azure call would.
          </p>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Azure</span> and paste
        the three values, then run <span className="mono">Test connection</span>.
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
              <td>Directory (tenant) ID</td>
              <td>Entra ID tenant GUID</td>
            </tr>
            <tr>
              <td>Application (client) ID</td>
              <td>The app registration's client ID</td>
            </tr>
            <tr>
              <td>Client secret</td>
              <td>A client secret for the app registration (stored, never echoed back)</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="lead">
        This connection is read-only: the agent queries resource state, it never writes. See{' '}
        <a href="/architecture/integrations">Integrations architecture</a> for how every Landfall
        integration shares this same connector shape, and today's actual agent-access and
        incident-triggering status per integration (Azure is a genuine telemetry source today —
        the room's AI agent reads Azure Monitor metrics and Log Analytics logs during an
        investigation; incident-triggering from Azure Monitor's own alerts is tracked as a
        follow-up, not yet built).
      </p>
    </div>
  );
}
