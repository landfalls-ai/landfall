import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function GrafanaDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Grafana to Landfall</h1>
        <p className="lead">
          Connect your own Grafana so Beacon and every agent in the war room can query through it
          during an incident. That reaches every datasource your Grafana already has, including
          ones Landfall has no adapter for, such as Tempo.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> Beacon and joined agents list your Grafana datasources and
            run queries through them. It takes a base URL and a Grafana service account token with
            the Viewer role.
          </li>
          <li>
            <strong>As a trigger:</strong> a Grafana alert rule opens a war room, either through
            Alertmanager with a per-organization webhook secret or straight to Landfall with your
            organization's ingest token. See{' '}
            <a href="/triggering/grafana">Opening a war room from a Grafana alert rule</a>.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Grafana</div>
            <div className="fn">Base URL, service account token</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Context sources</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">War room</div>
            <div className="fn">Beacon and joined agents query through it</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Beacon reads your Grafana's datasource list first, then sends a query through Grafana's
          own query API to the datasource that fits the incident. If you already connected
          Prometheus and Loki directly, querying them through Grafana adds no new reach. The value
          is in whatever else Grafana has configured that Landfall has no adapter of its own for.
          Grafana answers in its own Data Frame JSON, whatever the datasource behind it.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A Grafana instance Landfall can reach. A Grafana inside your own private network is
            usually not reachable from a hosted Landfall the way a public SaaS API is.
          </li>
          <li>
            A Grafana admin who can create a <strong>service account</strong> with the{' '}
            <strong>Viewer</strong> role. Grafana itself enforces read-only at that role, whatever
            Landfall calls. A broader role works too, but Landfall never calls a write endpoint.
          </li>
          <li>An admin on your Landfall organization. Only admins can list, test and save connections.</li>
        </ul>

        <h2 id="grafana-side">1. Create a service account token in Grafana</h2>
        <ol className="steps">
          <li>
            <h3>Administration → Users and access → Service accounts</h3>
            <p>
              Click <strong>Add service account</strong>, give it a name you will recognize later,
              such as <span className="mono">landfall-signals</span>, and set its role to{' '}
              <strong>Viewer</strong>.
            </p>
          </li>
          <li>
            <h3>Add service account token</h3>
            <p>
              On the new service account's page, click <strong>Add service account token</strong>.
              Grafana shows the token once. Copy it before you close the dialog; a lost token means
              creating a new one.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Grafana · Administration · Service accounts · landfall-signals</div>
                </div>
                <img
                  src="/images/grafana/create-service-account-token.jpg"
                  alt="Grafana's Service account token created dialog over the landfall-signals service account page, with the token value covered by a black box next to the Copy clipboard button."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Behind the dialog, the service account has the Viewer role. The token value is
                covered by a solid black box, and the second token's name and the user in the
                permissions list are blurred.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Grafana</h3>
            <p>
              Choose <strong>Integrations</strong> in the left menu, then the{' '}
              <strong>Grafana</strong> tile under Context sources. Enter your Grafana's base URL and
              the token you just created. Both fields are required.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Grafana</div>
                </div>
                <img
                  src="/images/grafana/connect-panel.jpg"
                  alt="Landfall's Grafana panel, Not connected, with Base URL https://grafana.example.com and a Service account token shown as dots."
                  loading="lazy"
                />
              </div>
              <figcaption>The token in this picture is masked.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls your Grafana's <span className="mono">/api/datasources</span> with the
              token and saves nothing. It does not use <span className="mono">/api/health</span>,
              which answers <span className="mono">200</span> even for a missing or bad token. A good
              answer prints{' '}
              <span className="mono">Grafana reachable at https://grafana.example.com</span>, with
              your own base URL.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Grafana</div>
                </div>
                <img
                  src="/images/grafana/test-connection-ok.jpg"
                  alt="Landfall's Integrations page with the Grafana panel docked on the right, filled in and tested: a green connected mark beside the buttons and the line Grafana reachable at http://127.0.0.1:13000, while the panel header still reads Not connected and the Grafana tile's dot is grey."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Tested, not yet saved, so the panel still reads Not connected. The address
                http://127.0.0.1:13000 comes from a local test setup where Grafana runs on the same
                machine as Landfall; yours is your own Grafana&apos;s base URL. The token is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Save checks Grafana again before it stores anything. A Grafana that cannot be reached,
              or that rejects the token, is refused and nothing is stored. Once saved, the panel
              reads Connected and the Grafana tile shows a green dot.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Grafana</div>
                </div>
                <img
                  src="/images/grafana/integrations-list-configured.jpg"
                  alt="Landfall's Integrations page after saving Grafana: the Grafana tile with a green dot, and the panel reading Connected with connected and saved marks under the buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The panel reads Connected and the tile&apos;s dot is green, with a saved mark under
                the buttons. The base URL is from the same test setup as the picture above.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          The signal catalog tells Beacon to call <span className="mono">listDatasources</span>{' '}
          first, then <span className="mono">queryDatasource</span> against the datasource that
          fits. Landfall has no shape adapter for Grafana's Data Frame answers yet, so a widget fed
          from Grafana is built from that raw answer.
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
                <td className="mono">listDatasources</td>
                <td>
                  Every datasource your Grafana has, with its name, type and uid, from{' '}
                  <span className="mono">/api/datasources</span>. The catalog tells agents to call this first.
                </td>
              </tr>
              <tr>
                <td className="mono">queryDatasource</td>
                <td>
                  A query Grafana runs against one datasource uid, through{' '}
                  <span className="mono">/api/ds/query</span>. The answer is Grafana's Data Frame
                  JSON, not the datasource's own format. With no range given it reads{' '}
                  <span className="mono">now-1h</span> to <span className="mono">now</span>.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          These operations reach Beacon and every agent that joins the war room through{' '}
          <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span>. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Grafana</h2>
        <p>
          A Grafana alert rule can open a war room by itself. Grafana either pushes the alert into
          the Alertmanager you already pointed at Landfall, or posts it to Landfall's own Grafana
          webhook. Both are on{' '}
          <a href="/triggering/grafana">Opening a war room from a Grafana alert rule</a>. Querying
          through Grafana and opening incidents from it are independent, so you can set up either
          one alone.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              A line starting <span className="mono">Grafana: credentials rejected (401/403)</span>{' '}
              means Grafana refused the token, for example because it was revoked, expired or
              mistyped.{' '}
              <span className="mono">Grafana HTTP</span> followed by a status code means Grafana
              answered with that error.
            </li>
            <li>Check the base URL is reachable from where Landfall runs, not only from your own laptop. The two are often on different networks.</li>
            <li>
              Enter the origin only, such as <span className="mono">https://grafana.example.com</span>.
              Landfall adds <span className="mono">/api/</span> itself.
            </li>
            <li>
              A plain <span className="mono">http://</span> URL is refused. A deployment can allow
              it for listed organizations and address ranges (
              <span className="mono">INTEGRATIONS_PRIVATE_HTTP_ORG_IDS</span> and{' '}
              <span className="mono">INTEGRATIONS_PRIVATE_HTTP_CIDRS</span>, both empty by default).
              Only then does the panel show the checkbox{' '}
              <strong>Allow plain http to a private address (this network only)</strong>. With it
              on, the address must resolve to 10.x, 172.16.x to 172.31.x, 192.168.x or an IPv6
              unique-local address. Loopback, cloud metadata, shared (100.64.x) and public addresses
              always need https.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              <span className="mono">queryDatasource</span> needs a datasource uid and type from{' '}
              <span className="mono">listDatasources</span>. A datasource missing from that list
              cannot be queried.
            </li>
            <li>
              If people attached specific sources to the war room, <span className="mono">get_signal_catalog</span>{' '}
              lists only those. Attach Grafana to the room, or ask someone in it to.
            </li>
            <li>
              A read that fails, for example after the token was deleted, reaches the agent marked
              as partial, so Beacon can tell a broken source from a quiet one.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Grafana is not read in investigations?</span>
          <p style={{ margin: 0 }}>
            An admin can turn a source off with the <strong>Use in investigations</strong> switch
            in its card on the Integrations page. While it is off, no investigation reads it and
            its card reads Not connected. Turn the switch back on there.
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
                <td>Where</td>
                <td>Integrations → Context sources → Grafana, admins only</td>
              </tr>
              <tr>
                <td>Base URL</td>
                <td>Required. Your Grafana's origin, reachable from Landfall.</td>
              </tr>
              <tr>
                <td>Service account token</td>
                <td>Required. A Grafana service account token, Viewer role recommended. Sent as <span className="mono">Authorization: Bearer</span>.</td>
              </tr>
              <tr>
                <td>Allow plain http to a private address (this network only)</td>
                <td>Shown only where the deployment allows it for your organization. Off by default.</td>
              </tr>
              <tr>
                <td>Scopes / capabilities</td>
                <td className="mono">telemetry</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Read-only. Landfall sends <span className="mono">GET /api/datasources</span> and{' '}
                  <span className="mono">POST /api/ds/query</span>, which runs a query and changes
                  nothing. At the Viewer role Grafana refuses writes itself.
                </td>
              </tr>
              <tr>
                <td>Secrets</td>
                <td>The token is kept in Landfall's secret store, apart from the rest of the config, and never shown again.</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Delete the token from the service account's Tokens list in Grafana and reads fail
                  from then on. The panel has no remove control; an admin removes the connection with{' '}
                  <span className="mono">DELETE /o/&lt;your-org&gt;/integrations/grafana/connections/&lt;connection id&gt;</span>.{' '}
                  <span className="mono">GET</span> on the same <span className="mono">/connections</span> path lists the ids.
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST {API_URL}/triggers/alertmanager</span> through
                  Alertmanager, or <span className="mono">POST {API_URL}/triggers/grafana</span>{' '}
                  straight from a Grafana webhook. See{' '}
                  <a href="/triggering/grafana">Opening incidents from Grafana</a>.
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
