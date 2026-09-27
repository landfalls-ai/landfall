import React from 'react';

export function CortexXdrDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Security</div>
      <h1>Connecting Palo Alto Cortex XDR to Landfall</h1>
      <p className="lead">
        Cortex XDR is a real trigger source, not just a lookup during an investigation someone
        else already started: its own incident-notification webhook can open a Landfall war room
        the moment a detection fires, pre-classified as a security incident. This guide covers
        three things: generating a Standard-type API key and pasting it in, what the diagnosis
        agent can read once connected, and, under its own section below, wiring Cortex XDR's
        signed webhook so it opens a Landfall war room automatically.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Cortex XDR</div>
          <div className="fn">API key + key ID</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>A Cortex XDR tenant with admin access to <span className="mono">Settings → Configurations → Integrations → API Keys</span>.</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
        <li>Your tenant's full API origin (scheme + host), e.g. <span className="mono">https://api-&lt;tenant&gt;.xdr.us.paloaltonetworks.com</span> — shown alongside the key, or derivable from your Cortex XDR console URL.</li>
      </ul>

      <div className="callout warn">
        <span className="callout-label">Auth model correction</span>
        <p style={{ margin: 0 }}>
          Cortex XDR authenticates every API call with a static <strong>API Key + API Key ID</strong> pair
          sent as two headers — there is no OAuth2 token endpoint, no client-credentials grant, no
          bearer-token refresh cycle. If you've seen this integration described as OAuth2
          elsewhere, that description is wrong; Landfall's connection form reflects the real API.
        </p>
      </div>

      <h2>1. Generate a Standard API key in Cortex XDR</h2>
      <p className="lead">
        Landfall only ever <em>reads</em> from Cortex XDR: it verifies the key against a
        low-privilege call and then reads alerts/incidents when a security-classified incident is
        being investigated. Two key types exist — <strong>Standard</strong> and{' '}
        <strong>Advanced</strong>. Only Standard is supported today; choosing Advanced in
        Landfall's connection form fails immediately with a clear message rather than a confusing
        generic auth error.
      </p>
      <ol className="steps">
        <li>
          <h3>Cortex XDR → Settings → Configurations → Integrations → API Keys → New Key</h3>
          <p>Choose <strong>Standard</strong>. Scope the key to the narrowest role that can read alerts/incidents — never an admin-scoped key.</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Cortex XDR → Settings → Configurations → Integrations → API Keys</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Cortex XDR's New API Key dialog, Standard type selected, scoped to a low-privilege read role.</span>
              </div>
            </div>
            <figcaption>Cortex XDR's New API Key dialog with the Standard type selected and a low-privilege read role chosen.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Copy the API Key and the API Key ID</h3>
          <p>
            Both are shown once, next to each other, when the key is generated. Copy them now —
            you'll paste them straight into Landfall in the next step.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Cortex XDR → API Keys → newly created key</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Cortex XDR showing a newly generated API Key value alongside its numeric API Key ID.</span>
              </div>
            </div>
            <figcaption>Cortex XDR showing the newly generated API Key value next to its numeric API Key ID.</figcaption>
          </figure>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Cortex XDR</span> for
        your organization. It asks for the API key, the API key ID, the API key type (leave as
        Standard), and your tenant's API base URL.
      </p>
      <ol className="steps">
        <li>
          <h3>Paste the API key, key ID, and full API base URL, then Test connection</h3>
          <p>
            The API base URL field takes the FULL origin — scheme and host, e.g.{' '}
            <span className="mono">https://api-&lt;tenant&gt;.xdr.us.paloaltonetworks.com</span> —
            not just the hostname. Landfall calls Cortex XDR's own <span className="mono">incidents/get_incidents</span> endpoint
            with a 1-row bound before saving anything: a rejected key, an under-scoped key, or an
            unreachable tenant are each reported with a distinct reason rather than stored as
            "configured but unverified."
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → Cortex XDR</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Landfall's Cortex XDR integration panel showing a green connected status and the message Cortex XDR tenant verified.</span>
              </div>
            </div>
            <figcaption>Landfall's Cortex XDR integration panel with a green connected status and the message Cortex XDR tenant verified.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Save integration</h3>
          <p>Cortex XDR now shows Configured alongside your organization's other connectors.</p>
        </li>
      </ol>

      <h2 id="triggering-heading">3. Triggering Landfall from Cortex XDR</h2>
      <p>
        Connecting Cortex XDR (above) lets the room's AI agent read your alerts and incidents
        during an investigation. It's a separate step to have a Cortex XDR incident notification{' '}
        <em>open</em> that investigation in the first place; see{' '}
        <a href="/triggering/cortex-xdr">Triggering Integrations → Cortex XDR</a> for the signed
        webhook setup, the exact body Cortex XDR sends, and worked examples. The two are
        independent; most teams eventually set up both.
      </p>

      <div className="callout warn">
        <span className="callout-label">Test connection failed?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>A 401 means the API key (or key ID) is wrong, or an Advanced-type key was pasted in — only Standard keys authenticate this way.</li>
          <li>A 403 means the key is valid but lacks permission for this call — check the key's assigned role in Cortex XDR and widen it to include alert/incident reads.</li>
          <li>Confirm the API base URL is the FULL origin (<span className="mono">https://…</span>), not a bare hostname — a bare hostname is refused before any network call is even made.</li>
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
              <td>A Cortex XDR Standard-type API key, sent as <span className="mono">Authorization: &lt;key&gt;</span></td>
            </tr>
            <tr>
              <td>API key ID</td>
              <td>Sent as <span className="mono">x-xdr-auth-id: &lt;key id&gt;</span></td>
            </tr>
            <tr>
              <td>API key type</td>
              <td>Standard only; Advanced fails fast with a clear message (not yet supported)</td>
            </tr>
            <tr>
              <td>API base URL</td>
              <td>Required; the tenant's full origin, e.g. <span className="mono">https://api-&lt;tenant&gt;.xdr.us.paloaltonetworks.com</span></td>
            </tr>
            <tr>
              <td>Read operations</td>
              <td>
                <span className="mono">listAlerts</span> / <span className="mono">listIncidents</span> (summary rows,
                filterable by severity/status/time window) and{' '}
                <span className="mono">getIncidentExtraData</span> (full incident detail: hosts,
                users, network/file artifacts) — every response returned exactly as Cortex XDR
                sends it, never normalized.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
