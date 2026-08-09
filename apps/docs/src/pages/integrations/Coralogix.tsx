import React from 'react';

export function CoralogixDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting Coralogix to Landfall</h1>
      <p className="lead">
        Landfall reads your telemetry through a single Coralogix API key — nothing more. How you
        get logs and events into Coralogix in the first place (CloudWatch, CloudTrail, an agent,
        whatever) is entirely between you and Coralogix; this guide covers the two steps on
        Landfall's side: creating a key scoped for the job, and pasting it in.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Coralogix</div>
          <div className="fn">API key</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>A Coralogix account, and to know which region domain your team logs in with (shown at sign-in — <span className="mono">eu1</span>/<span className="mono">eu2</span>/<span className="mono">us1</span>/<span className="mono">us2</span>/<span className="mono">ap1</span>/<span className="mono">ap2</span>/<span className="mono">ap3</span>).</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
      </ul>

      <h2>1. Create a Coralogix API key</h2>
      <p className="lead">
        Landfall only ever <em>reads</em> from Coralogix — it verifies the key is alive and then
        queries your logs when an incident is being investigated. Give it a key scoped to match: a{' '}
        <strong>Team</strong> key with the <strong>Actions</strong> and <strong>DataQuerying</strong>{' '}
        role presets, not a broader admin key. <span className="mono">Actions</span> alone is
        enough for the connection test below to pass, but the investigator agent needs{' '}
        <span className="mono">DataQuerying</span> too — without it, log queries fail with a
        permissions error even though the integration shows as connected.
      </p>
      <ol className="steps">
        <li>
          <h3>Coralogix → Settings → API Keys</h3>
          <p>Open the API Keys page and click <span className="mono">Add key</span>.</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">coralogix.com/settings/api-keys</div>
              </div>
              <img
                src="/images/coralogix/api-keys-list.jpg"
                alt="Coralogix's API Keys settings page, listing existing keys with their type, role preset, and masked key value."
              />
            </div>
          </figure>
        </li>
        <li>
          <h3>Key type: Team · Role presets: Actions + DataQuerying</h3>
          <p>
            Name it something you'll recognize later (e.g. <span className="mono">landfall-integration</span>), set{' '}
            <span className="mono">Key type</span> to <strong>Team Key</strong>, and pick{' '}
            <strong>both</strong> <strong>Actions</strong> <em>and</em> <strong>DataQuerying</strong> from
            Role Presets — the narrowest combination that covers Landfall's connection check and its
            actual log queries. Neither preset alone is sufficient.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">coralogix.com/settings/api-keys · Add key</div>
              </div>
              <img
                src="/images/coralogix/create-key-configured.jpg"
                alt="Coralogix's Add key dialog with Team Key selected and a key name entered. Role Presets is a multi-select — pick Actions and DataQuerying here, not just one."
              />
            </div>
            <figcaption>Role Presets accepts more than one — select Actions, then add DataQuerying the same way.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Copy the value</h3>
          <p>
            Coralogix shows the raw key exactly once. Copy it now — you'll paste it straight into
            Landfall in the next step, and it won't be shown again.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">coralogix.com/settings/api-keys</div>
              </div>
              <img
                src="/images/coralogix/create-key-reveal.jpg"
                alt="Coralogix showing a newly created API key's raw value, shown once, with a copy-to-clipboard button."
              />
            </div>
          </figure>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Coralogix</span> for
        your organization. It asks for exactly two things: the key you just created, and your
        region domain.
      </p>
      <ol className="steps">
        <li>
          <h3>Paste the key, select your region domain, and Test connection</h3>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → Coralogix</div>
              </div>
              <img
                src="/images/coralogix/test-connection-ok.jpg"
                alt="Landfall's Coralogix integration panel showing a green connected status and the message Coralogix API key valid."
              />
            </div>
            <figcaption>A successful test reads "Coralogix API key valid (&lt;your-domain&gt;)".</figcaption>
          </figure>
        </li>
        <li>
          <h3>Save integration</h3>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations</div>
              </div>
              <img
                src="/images/coralogix/saved-configured.jpg"
                alt="Landfall's Integrations list showing the Coralogix tile with a green Configured status."
              />
            </div>
            <figcaption>Coralogix now shows Configured alongside your organization's other connectors.</figcaption>
          </figure>
        </li>
      </ol>

      <div className="callout warn">
        <span className="callout-label">Test connection failed?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Double check the region domain matches exactly what you log into Coralogix with — a mismatched region is the most common cause.</li>
          <li>Confirm the key is enabled and hasn't been rotated or deleted since you copied it.</li>
          <li>The key needs the <span className="mono">Actions</span> role preset (or equivalent read access) — a Send Your Data-only key will be rejected.</li>
        </ul>
      </div>

      <div className="callout warn">
        <span className="callout-label">Integration connects, but the agent can't find any logs?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            The connection test above only checks <span className="mono">Actions</span> — it doesn't
            exercise a log query. If the key is missing <span className="mono">DataQuerying</span>,
            Coralogix rejects every query with a permissions error even though the integration shows
            <strong> Configured</strong>.
          </li>
          <li>
            Edit the key in Coralogix (Settings → API Keys) and add the{' '}
            <span className="mono">DataQuerying</span> role preset — no need to create a new key or
            reconnect in Landfall, the existing key value keeps working.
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
              <td>API key</td>
              <td>A Coralogix API key, sent as <span className="mono">Authorization: Bearer</span></td>
            </tr>
            <tr>
              <td>Required role presets</td>
              <td><span className="mono">Actions</span> (connection check) + <span className="mono">DataQuerying</span> (log queries)</td>
            </tr>
            <tr>
              <td>Region domain</td>
              <td className="mono">coralogix.com · eu2.coralogix.com · coralogix.us · cx498.coralogix.com · coralogix.in · coralogixsg.com · ap3.coralogix.com</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
