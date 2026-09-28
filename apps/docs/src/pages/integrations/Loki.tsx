import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function LokiDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Telemetry</div>
        <h1>Loki</h1>
        <p className="lead">
          Connect your own Grafana Loki (self-hosted or otherwise) as a source the diagnosis
          agent reads from during an incident, the same way it reads Datadog, Coralogix, or
          Prometheus.
        </p>

        <h2 id="why">Why logs, not just metrics</h2>
        <p>
          A metric can show <em>that</em> something broke; the log line is frequently what shows{' '}
          <em>why</em>, a stack trace, a specific error message, a request id. Connecting Loki
          gives the room's AI agent that evidence directly, alongside whatever metrics sources
          you've already connected.
        </p>

        <h2 id="loki-side">On Loki's own side</h2>
        <p>
          Unlike Prometheus or Alertmanager, Loki has no web UI of its own to check before
          connecting, confirmed directly against a real Loki server: its root path returns a plain{' '}
          <span className="mono">404</span>, by design. There's nothing to screenshot and no API key
          or account to create. Loki's own "is it working" check is its API:
        </p>
        <CodeBlock title="Terminal">
          {`curl -s http://<your-loki>:3100/loki/api/v1/labels`}
        </CodeBlock>
        <p>
          A working Loki returns <span className="mono">{'{"status":"success","data":[...]}'}</span>{' '}
          listing whatever label names it's actually ingested. If you get a connection error or an
          empty <span className="mono">data</span> array, nothing has reached it yet to discover,
          and that's worth fixing before connecting Landfall to it.
        </p>

        <h2 id="connect">Connecting a Loki as a queryable source</h2>
        <p className="lead">
          An organization connects Loki the same way every other telemetry source is connected:
          through the integrations wizard. Once connected, the room's AI agent can query it
          during an incident with <strong>zero source-specific agent code</strong>, the same
          dynamic-discovery mechanism every other source uses (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>).
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Loki</div>
            <div className="fn">Base URL + optional tenant id/auth</div>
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
            A Loki server reachable FROM Landfall, the same genuine limitation already documented
            for Prometheus: a Loki running inside your own private network is typically not
            reachable from a hosted Landfall the way a public SaaS API is.
          </li>
          <li>
            If your Loki runs multi-tenant (the common case for a customer-run or Grafana Cloud
            Loki, Loki's own default), its <strong>tenant id</strong>, sent as{' '}
            <span className="mono">X-Scope-OrgID</span> on every request.
          </li>
          <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
        </ul>

        <ol className="steps">
          <li>
            <h3>Settings → Integrations → Loki</h3>
            <p>
              Enter your Loki server's base URL. If it's multi-tenant, add the tenant id. If it
              sits behind auth, add either a bearer token or a basic-auth username/password. Leave
              all three blank for an unauthenticated, single-tenant instance.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Loki</div>
                </div>
                <img
                  src="/images/loki/connect-panel.jpg"
                  alt="Landfall's Loki integration panel: a Base URL field, optional Tenant ID field, optional Bearer token field, optional basic-auth username/password fields, and a Test connection button."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls your Loki's own <span className="mono">/loki/api/v1/labels</span>{' '}
              endpoint before saving anything, deliberately <strong>not</strong>{' '}
              <span className="mono">/ready</span>, which answers before Loki checks tenancy or
              auth at all. A Loki that can't be reached, or that rejects the supplied tenant id or
              credentials, is refused outright rather than stored as "configured but unverified."
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Loki</div>
                </div>
                <img
                  src="/images/loki/test-connection-ok.jpg"
                  alt="Landfall's Loki integration panel showing a green connected status and the message Loki reachable at http://loki:3100."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>Loki now shows Configured alongside your organization's other connectors, and appears in the capability listing an incident's investigator (human or Beacon) can query against.</p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations</div>
                </div>
                <img
                  src="/images/loki/integrations-list-configured.jpg"
                  alt="Landfall's Integrations list showing the Loki tile with a green Configured status alongside Prometheus, Datadog, and Coralogix."
                />
              </div>
            </figure>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Confirm the base URL is reachable FROM wherever core-api runs, not just from your own browser/laptop. The two are frequently on different networks.</li>
            <li>A 401/403 usually means a missing or wrong tenant id. Most self-hosted and every Grafana Cloud Loki run multi-tenant by default.</li>
            <li>If your Loki requires auth, confirm you've set exactly one of bearer token OR basic auth. A bearer token takes precedence when both are present.</li>
            <li>A plain <span className="mono">http://</span> URL is refused. A deployment can allow plain http for listed organizations and listed private address ranges (<span className="mono">INTEGRATIONS_PRIVATE_HTTP_ORG_IDS</span> and <span className="mono">INTEGRATIONS_PRIVATE_HTTP_CIDRS</span>, both empty by default); an org admin then ticks <strong>Allow plain http to a private address</strong> on the connection. Loopback, link-local, shared and public addresses always need https, whatever is listed. Use https wherever your Loki has it.</li>
            <li>The base URL should be the origin only (e.g. <span className="mono">http://loki.internal:3100</span>). Landfall appends <span className="mono">/loki/api/v1/…</span> itself.</li>
          </ul>
        </div>

        <h2 id="triggering-heading">Alerting → incidents</h2>
        <p>
          Connecting Loki (above) lets the room's AI agent read your logs during an
          investigation. Opening an incident automatically the moment a log-pattern condition fires
          is a separate, independent capability, with its own dedicated setup guide: see{' '}
          <a href="/triggering/loki">Triggering Integrations → Loki</a>. The two are independent;
          most teams eventually set up both.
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
                <td>Your Loki server's origin, reachable from Landfall, required</td>
              </tr>
              <tr>
                <td>Tenant ID</td>
                <td>Optional; sent as <span className="mono">X-Scope-OrgID</span>. Required by most multi-tenant/Grafana Cloud Loki deployments.</td>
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
                  <span className="mono">listLabels</span> (discover what log streams exist,{' '}
                  <span className="mono">/loki/api/v1/labels</span>; this is Loki's own name for
                  stream discovery, the earlier <span className="mono">describeLogGroups</span>{' '}
                  alias is gone now that every source declares its kinds),{' '}
                  <span className="mono">queryRange</span> (<span className="mono">/loki/api/v1/query_range</span>,
                  for correlating log lines against an incident's time window),{' '}
                  <span className="mono">queryInstant</span> (<span className="mono">/loki/api/v1/query</span>)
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
