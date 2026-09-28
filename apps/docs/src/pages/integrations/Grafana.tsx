import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function GrafanaDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Telemetry</div>
        <h1>Grafana</h1>
        <p className="lead">
          Connect your own Grafana (self-hosted, or Grafana Cloud) as a source the diagnosis
          agent reads from during an incident, reaching not just Grafana itself, but{' '}
          <strong>every datasource Grafana already has configured</strong> (Prometheus, Loki,
          Tempo, or anything else Landfall has no dedicated adapter for), proxied through Grafana's
          own query API.
        </p>

        <h2 id="why">Why connect Grafana, not just its datasources directly</h2>
        <p>
          If you already run Grafana, it very likely aggregates more than Landfall has native
          plugins for. Connecting it directly to the same Prometheus and Loki you might also
          connect separately adds no new reach. The real value is querying through Grafana to
          whatever <em>else</em> it has configured that Landfall doesn't have a dedicated adapter
          for. The room's AI agent discovers your Grafana's datasource list first, then queries
          through whichever one is relevant to the incident, exactly as a human would in Grafana's
          own Explore view.
        </p>

        <h2 id="connect">Connecting Grafana as a queryable source</h2>
        <p className="lead">
          An organization connects Grafana the same way every other telemetry source is connected:
          through the integrations wizard, authenticated with a Grafana{' '}
          <strong>service account token</strong>, Grafana's own modern replacement for legacy API
          keys. Once connected, the room's AI agent can query it during an incident with{' '}
          <strong>zero source-specific agent code</strong>, the same dynamic-discovery mechanism
          every other source uses (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>).
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Grafana</div>
            <div className="fn">Service account token</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Settings → Integrations</div>
          </div>
        </div>

        <h3>What you'll need</h3>
        <ul>
          <li>
            A Grafana instance reachable FROM Landfall, the same genuine limitation already
            documented for Prometheus and Loki: a Grafana running inside your own private network
            is typically not reachable from a hosted Landfall the way a public SaaS API is.
          </li>
          <li>
            A Grafana <strong>service account</strong> with the <strong>Viewer</strong> role.
            Grafana itself enforces read-only at that role, independent of anything Landfall
            chooses to call. A broader role works too, but Landfall never calls a write endpoint
            regardless of what the token could technically do.
          </li>
          <li>
            An admin on your Landfall organization, to save the connection under{' '}
            <span className="mono">Settings → Integrations</span>.
          </li>
        </ul>

        <h2>1. Create a Grafana service account token</h2>
        <p className="lead">
          Landfall only ever <em>reads</em> through Grafana: it verifies the token is alive and
          then proxies queries when an incident is being investigated. Give it a service account
          scoped to match, <strong>Viewer</strong>, not Admin or Editor.
        </p>
        <ol className="steps">
          <li>
            <h3>Administration → Users and access → Service accounts</h3>
            <p>
              Click <span className="mono">Add service account</span>, give it a name you'll
              recognize later (e.g. <span className="mono">landfall-signals</span>), and leave the
              role at its default of <strong>Viewer</strong>.
            </p>
          </li>
          <li>
            <h3>Add service account token</h3>
            <p>
              On the new service account's page, click{' '}
              <span className="mono">Add service account token</span>. No expiration is required,
              but setting one is a reasonable default if your organization rotates credentials on a
              schedule.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Administration → Service accounts → landfall-signals</div>
                </div>
                <img
                  src="/images/grafana/create-service-account-token.jpg"
                  alt="Grafana's Add service account token dialog, showing a newly created token's field with its value redacted by a solid black box, alongside a Copy clipboard button."
                />
              </div>
              <figcaption>
                The token is shown exactly once, so this screenshot's value is redacted. Copy the
                real one from your own screen before closing the dialog, since Grafana itself never
                shows it again either.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2>2. Add it to Landfall</h2>
        <p className="lead">
          In Landfall, open <span className="mono">Settings → Integrations → Grafana</span> for
          your organization. It asks for exactly two things: your Grafana's base URL, and the
          token you just created.
        </p>
        <ol className="steps">
          <li>
            <h3>Base URL + service account token</h3>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Grafana</div>
                </div>
                <img
                  src="/images/grafana/connect-panel.jpg"
                  alt="Landfall's Grafana integration panel: a Base URL field, a Service account token field, and a Test connection button."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls your Grafana's own{' '}
              <span className="mono">/api/datasources</span> endpoint before saving anything,
              deliberately <strong>not</strong> <span className="mono">/api/health</span>, which
              answers <span className="mono">200</span> even for a garbage or missing token. A
              Grafana that can't be reached, or that rejects the supplied token, is refused outright
              rather than stored as "configured but unverified."
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Grafana</div>
                </div>
                <img
                  src="/images/grafana/test-connection-ok.jpg"
                  alt="Landfall's Grafana integration panel showing a green connected status and the message Grafana reachable at http://grafana:3000."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Grafana now shows Configured alongside your organization's other connectors, and
              appears in the capability listing an incident's investigator (human or Beacon) can
              query against.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations</div>
                </div>
                <img
                  src="/images/grafana/integrations-list-configured.jpg"
                  alt="Landfall's Integrations list showing the Grafana tile with a green Configured status alongside Prometheus, Loki, Coralogix, and AWS CloudWatch."
                />
              </div>
            </figure>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              Confirm the base URL is reachable FROM wherever core-api runs, not just from your own
              browser/laptop. The two are frequently on different networks.
            </li>
            <li>A 401/403 usually means the token was revoked, expired, or mistyped.</li>
            <li>A plain <span className="mono">http://</span> URL is refused. A deployment can allow plain http for listed organizations and listed private address ranges (<span className="mono">INTEGRATIONS_PRIVATE_HTTP_ORG_IDS</span> and <span className="mono">INTEGRATIONS_PRIVATE_HTTP_CIDRS</span>, both empty by default); an org admin then ticks <strong>Allow plain http to a private address</strong> on the connection. Loopback, link-local, shared and public addresses always need https, whatever is listed. Use https wherever your Grafana has it.</li>
            <li>
              The base URL should be the origin only (e.g.{' '}
              <span className="mono">http://grafana.internal:3000</span>). Landfall appends{' '}
              <span className="mono">/api/…</span> itself.
            </li>
          </ul>
        </div>

        <h2 id="triggering-heading">Alerting → incidents</h2>
        <p>
          Connecting Grafana (above) lets the room's AI agent query through it during an
          investigation. Opening an incident automatically the moment a Grafana Unified Alerting
          rule fires is a separate, independent capability, with its own dedicated setup guide: see{' '}
          <a href="/triggering/grafana">Triggering Integrations → Grafana</a>. The two are
          independent; most teams eventually set up both.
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
                <td>Base URL</td>
                <td>Your Grafana server's origin, reachable from Landfall, required</td>
              </tr>
              <tr>
                <td>Service account token</td>
                <td>
                  A Grafana service account token, <span className="mono">Viewer</span> role
                  recommended, required
                </td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">listDatasources</span> (discover what datasources exist,{' '}
                  <span className="mono">/api/datasources</span>),{' '}
                  <span className="mono">queryDatasource</span> (proxy a query through Grafana to a
                  named datasource UID, <span className="mono">/api/ds/query</span>). The response
                  is Grafana's own Data Frame JSON shape, not the underlying datasource's native
                  format.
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
