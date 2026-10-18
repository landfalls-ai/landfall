import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function CortexXdrDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Palo Alto Cortex XDR to Landfall</h1>
        <p className="lead">
          Connect Cortex XDR so Beacon, the room&apos;s AI agent, can read your alerts and incidents
          during an investigation.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> a Standard API key and its API key ID, pasted into Landfall.
          </li>
          <li>
            <strong>As a trigger:</strong> a webhook signing secret you choose, kept on the same
            connection; see <a href="#trigger">Opening incidents from Cortex XDR</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Cortex XDR</div>
            <div className="fn">API key + key ID</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Context sources</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Cortex XDR authenticates every API call with a static API Key and API Key ID sent as two
          headers. There is no OAuth2 token endpoint, no client-credentials grant and no token
          refresh. Landfall sends the key as <span className="mono">Authorization</span> and the key
          ID as <span className="mono">x-xdr-auth-id</span> to your tenant&apos;s API URL.
        </p>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>
            A Cortex XDR tenant, with access to{' '}
            <span className="mono">Settings → Configurations → Integrations → API Keys</span>.
          </li>
          <li>An admin on your Landfall organization, to save the connection.</li>
          <li>
            Your tenant&apos;s API URL, the full origin with the scheme, for example{' '}
            <span className="mono">https://api-&lt;tenant&gt;.xdr.us.paloaltonetworks.com</span>. Step
            1 shows where to copy it.
          </li>
        </ul>

        <h2 id="create-key">1. Generate a Standard API key in Cortex XDR</h2>
        <p>
          Landfall only reads from Cortex XDR. Two key types exist: Standard and Advanced. Only
          Standard is supported today, and choosing Advanced in Landfall&apos;s panel fails before
          any call to Cortex XDR, with a message saying so.
        </p>
        <ol className="steps">
          <li>
            <h3>Settings → Configurations → Integrations → API Keys → New Key</h3>
            <p>
              Under Security Level, choose <strong>Standard</strong>. Scope the key to the narrowest
              role that can read alerts and incidents, never an admin-scoped key.
            </p>
          </li>
          <li>
            <h3>Copy the API key and its ID</h3>
            <p>
              Cortex XDR shows the key once, in a notification. Copy it before you close the
              notification; you paste it into Landfall in the next step. The API key ID is the
              number in the new key&apos;s <strong>ID</strong> field in the API Keys table.
            </p>
          </li>
          <li>
            <h3>Copy the API URL</h3>
            <p>
              On the API Keys page, <strong>Copy API URL</strong> gives your tenant&apos;s API
              origin, for example{' '}
              <span className="mono">https://api-&lt;tenant&gt;.xdr.us.paloaltonetworks.com</span>.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Cortex XDR</h3>
            <p>
              Fill in <strong>API key</strong>, <strong>API key ID</strong> and{' '}
              <strong>Tenant API base URL</strong>, and leave <strong>API key type</strong> on{' '}
              <span className="mono">standard</span>. The Tenant API base URL field takes the full origin,
              scheme and host, for example{' '}
              <span className="mono">https://api-&lt;tenant&gt;.xdr.us.paloaltonetworks.com</span>,
              not just the hostname. <strong>Webhook signing secret</strong> is optional; fill it in
              now if you also want Cortex XDR to open incidents (see{' '}
              <a href="#trigger">below</a>).
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Cortex XDR</div>
                </div>
                <img
                  src="/images/cortex-xdr/connect-panel.jpg"
                  alt="Landfall's Cortex XDR panel, Not connected, with the API key and API key ID shown as dots, Tenant API base URL https://api-acme.xdr.us.paloaltonetworks.com, API key type standard, and the Webhook signing secret field below them, still empty."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Cortex XDR panel filled in, before Test connection: the API key and key ID are
                masked, the tenant API base URL is{' '}
                <span className="mono">https://api-acme.xdr.us.paloaltonetworks.com</span>, the key
                type is <span className="mono">standard</span>, and the webhook signing secret is
                still empty. The key and key ID in this picture are masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls Cortex XDR&apos;s <span className="mono">incidents/get_incidents</span>{' '}
              endpoint, asking for a single row. When the key works, the panel shows{' '}
              <strong>connected</strong> and the line:
            </p>
            <p className="mono">Cortex XDR tenant verified</p>
            <p>
              A rejected key, an under-scoped key and an unreachable tenant each get their own
              message; see <a href="#troubleshooting">Troubleshooting</a>.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Saving runs the same check again, and a key Cortex XDR refuses is never saved. The key
              and key ID go to Landfall&apos;s secrets store and are never shown again. The Cortex XDR
              tile now reads <strong>Configured</strong>.
            </p>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          With Cortex XDR configured, Beacon can list alerts and incidents and read one
          incident&apos;s full detail during an investigation. Each read through the signal catalog
          is recorded in your organization&apos;s audit log.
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
                <td className="mono">listAlerts</td>
                <td>Alerts, filterable by severity, status and a creation-time window, 100 rows per call by default.</td>
              </tr>
              <tr>
                <td className="mono">listIncidents</td>
                <td>Incidents, with the same filters and paging.</td>
              </tr>
              <tr>
                <td className="mono">getIncidentExtraData</td>
                <td>One incident&apos;s full detail: hosts, users, network and file artifacts, and its alerts.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Every response is returned exactly as Cortex XDR sends it, never normalized. These
          operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and <span className="mono">query_signals</span>.
          See <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Cortex XDR</h2>
        <p>
          Cortex XDR&apos;s own incident notification webhook can open a war room, marked as a
          likely security incident. It has its own signed route, and the signing secret lives in this
          connection&apos;s <strong>Webhook signing secret</strong> field. See{' '}
          <a href="/triggering/cortex-xdr">Opening a war room from a Cortex XDR incident</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              <span className="mono">Cortex XDR API key rejected (401)</span>: the API key or key ID
              is wrong, or an Advanced key was pasted in; only Standard keys authenticate this way.
            </li>
            <li>
              A message ending in <span className="mono">(403)</span> means the key is valid but lacks
              permission. Check the key&apos;s role in Cortex XDR and widen it to include alert and
              incident reads.
            </li>
            <li>
              Confirm the Tenant API base URL is the full origin (<span className="mono">https://…</span>),
              not a bare hostname. Landfall refuses a bare hostname before making any network call.
            </li>
            <li>
              Selecting <span className="mono">advanced</span> as the key type fails at once. Generate
              a Standard key instead.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The test reads incidents only. If alert reads fail with{' '}
              <span className="mono">Cortex XDR HTTP 403</span>, the key&apos;s role does not cover
              alerts; widen it in Cortex XDR.
            </li>
            <li>
              A narrow time window or severity filter can return nothing. Ask Beacon to widen the
              window.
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
                <td>Panel</td>
                <td>Integrations → Context sources → Cortex XDR</td>
              </tr>
              <tr>
                <td>API key</td>
                <td>Required. A Standard API key, sent as <span className="mono">Authorization: &lt;key&gt;</span></td>
              </tr>
              <tr>
                <td>API key ID</td>
                <td>Required. Sent as <span className="mono">x-xdr-auth-id: &lt;key id&gt;</span></td>
              </tr>
              <tr>
                <td>Tenant API base URL</td>
                <td>
                  Required. The tenant&apos;s full origin, for example{' '}
                  <span className="mono">https://api-&lt;tenant&gt;.xdr.us.paloaltonetworks.com</span>
                </td>
              </tr>
              <tr>
                <td>API key type</td>
                <td><span className="mono">standard</span> only; <span className="mono">advanced</span> fails before any network call</td>
              </tr>
              <tr>
                <td>Webhook signing secret</td>
                <td>Optional. Used only to verify incoming webhook deliveries; see the triggering page</td>
              </tr>
              <tr>
                <td>Verified with</td>
                <td>
                  <span className="mono">POST /public_api/v1/incidents/get_incidents/</span> with a
                  one-row bound, on Test connection and again on Save
                </td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">listAlerts</span>, <span className="mono">listIncidents</span>,{' '}
                  <span className="mono">getIncidentExtraData</span>
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. No response action, endpoint action or script runs through this connection.</td>
              </tr>
              <tr>
                <td>Secret storage</td>
                <td>Landfall&apos;s secrets store, never a database column, and never shown back</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>Remove the key from Settings → Configurations → Integrations → API Keys in Cortex XDR</td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST {API_URL}/triggers/cortex-xdr/&lt;your-org-slug&gt;</span>;
                  see <a href="/triggering/cortex-xdr">the triggering page</a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
