import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function PrometheusDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Telemetry</div>
        <h1>Prometheus</h1>
        <p className="lead">
          Connect your own Prometheus (self-hosted or otherwise) as a queryable source the
          room's AI agent reads from during an incident, the same way it reads Datadog or
          Coralogix.
        </p>

        <h2 id="prometheus-side">On Prometheus's own side</h2>
        <p>
          Before touching Landfall at all, confirm your Prometheus is actually scraping the things
          you want the room's AI agent to be able to ask about. Prometheus's own UI (
          <span className="mono">Status → Target health</span>) is the place to check, not
          Landfall's. This is the same self-hosted Prometheus this deployment dogfoods, mid-run:
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Prometheus · Status → Target health</div>
            </div>
            <img
              src="/images/prometheus/prometheus-targets.jpg"
              alt="Prometheus's own Targets page showing four real scrape jobs (core-api, otel-collector, otel-collector-internal, prometheus) all reporting state UP, with their endpoints and last-scrape timing."
            />
          </div>
        </figure>
        <p>
          Prometheus's own <span className="mono">Alerts</span> page is the second thing worth
          checking before connecting. It's where your <span className="mono">rule_files:</span>{' '}
          actually load, independent of anything Landfall does:
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Prometheus · Alerts</div>
            </div>
            <img
              src="/images/prometheus/prometheus-alerting-rules.jpg"
              alt="Prometheus's own Alerts page listing real loaded alerting rule groups (landfall-application, landfall-observability-pipeline) with several rules each, all currently inactive."
            />
          </div>
        </figure>
        <p>
          Nothing in either screenshot is Landfall-specific. This is what you'd see running
          Prometheus on its own, with or without ever connecting it here. There is no API key or
          account to create on Prometheus's side: it's a self-hosted server you already run, not a
          SaaS console.
        </p>

        <h2 id="connect">Connecting a Prometheus as a queryable source</h2>
        <p className="lead">
          An organization connects Prometheus the same way every other telemetry source is
          connected: through the integrations wizard. Once connected, the room's AI agent can
          query it during an incident with <strong>zero source-specific agent code</strong>, the
          same dynamic-discovery mechanism every other source uses (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>).
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Prometheus</div>
            <div className="fn">Base URL (+ optional auth)</div>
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
            A Prometheus server reachable FROM Landfall, a real constraint worth stating plainly. A
            Prometheus running inside your own private network is typically <em>not</em> reachable
            from a hosted Landfall the way a public SaaS API (Datadog, Coralogix, Sentry) is. This is
            a genuine limitation of Prometheus as a source, not an oversight.
          </li>
          <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
        </ul>

        <ol className="steps">
          <li>
            <h3>Settings → Integrations → Prometheus</h3>
            <p>
              Enter your Prometheus server's base URL. If it sits behind auth, add either a bearer
              token or a basic-auth username/password. Leave both blank for an unauthenticated
              instance, the common case for a self-hosted Prometheus already inside a private
              network.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Prometheus</div>
                </div>
                <img
                  src="/images/prometheus/connect-panel.jpg"
                  alt="Landfall's Prometheus integration panel: a Base URL field, optional Bearer token field, optional basic-auth username/password fields, and a Test connection button."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls your Prometheus's own{' '}
              <span className="mono">/api/v1/status/buildinfo</span> endpoint before saving
              anything, a cheap, read-only call that exists purely to answer "is this actually a
              reachable Prometheus." A server that can't be reached, or that rejects the supplied
              credentials, is refused outright rather than stored as "configured but unverified."
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Prometheus</div>
                </div>
                <img
                  src="/images/prometheus/test-connection-ok.jpg"
                  alt="Landfall's Prometheus integration panel showing a green connected status and the message Prometheus reachable at http://prometheus:9090."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>Prometheus now shows Configured alongside your organization's other connectors, and appears in the capability listing an incident's investigator (human or Beacon) can query against.</p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations</div>
                </div>
                <img
                  src="/images/prometheus/integrations-list-configured.jpg"
                  alt="Landfall's Integrations list showing the Prometheus tile with a green Configured status alongside Datadog, Coralogix, and AWS."
                />
              </div>
            </figure>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Confirm the base URL is reachable FROM wherever core-api runs, not just from your own browser/laptop. The two are frequently on different networks.</li>
            <li>If your Prometheus requires auth, confirm you've set exactly one of bearer token OR basic auth. A bearer token takes precedence when both are present.</li>
            <li>A plain <span className="mono">http://</span> URL is refused. A deployment can allow plain http for listed organizations and listed private address ranges (<span className="mono">INTEGRATIONS_PRIVATE_HTTP_ORG_IDS</span> and <span className="mono">INTEGRATIONS_PRIVATE_HTTP_CIDRS</span>, both empty by default); an org admin then ticks <strong>Allow plain http to a private address</strong> on the connection. Loopback, link-local, shared and public addresses always need https, whatever is listed. Use https wherever your Prometheus has it.</li>
            <li>The base URL should be the origin only (e.g. <span className="mono">http://prometheus.internal:9090</span>). Landfall appends <span className="mono">/api/v1/…</span> itself.</li>
          </ul>
        </div>

        <h2 id="triggering-heading">Alerting → incidents</h2>
        <p>
          Connecting Prometheus (above) lets the room's AI agent read your metrics during an
          investigation. Opening an incident automatically the moment a Prometheus alerting rule
          fires is a separate, independent capability, with its own dedicated setup guide: see{' '}
          <a href="/triggering/prometheus">Triggering Integrations → Prometheus</a>. The two are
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
                <td>Your Prometheus server's origin, reachable from Landfall, required</td>
              </tr>
              <tr>
                <td>Bearer token</td>
                <td>Optional; sent as <span className="mono">Authorization: Bearer</span></td>
              </tr>
              <tr>
                <td>Basic auth username/password</td>
                <td>Optional; ignored when a bearer token is set</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">listMetrics</span> (discover what metric names exist,{' '}
                  <span className="mono">/api/v1/label/__name__/values</span>),{' '}
                  <span className="mono">instantQuery</span> (<span className="mono">/api/v1/query</span>),{' '}
                  <span className="mono">rangeQuery</span> (<span className="mono">/api/v1/query_range</span>,
                  for correlating a metric against an incident's time window),{' '}
                  <span className="mono">listAlerts</span> (<span className="mono">/api/v1/alerts</span>)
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
