import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function PrometheusDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Prometheus to Landfall</h1>
        <p className="lead">
          Connect your own Prometheus so Beacon and every agent in the war room can query its
          metrics during an incident, the same way they read any other connected source.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> Beacon and joined agents list metric names, run PromQL and
            read active alerts. It takes a base URL, plus a bearer token or a basic auth username
            and password if your Prometheus sits behind auth.
          </li>
          <li>
            <strong>As a trigger:</strong> a firing alerting rule opens a war room through
            Alertmanager, which authenticates with a per-organization webhook secret. See{' '}
            <a href="/triggering/prometheus">Opening a war room from a Prometheus alerting rule</a>.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Prometheus</div>
            <div className="fn">Base URL, optional auth</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Context sources</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">War room</div>
            <div className="fn">Beacon and joined agents query it</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A Prometheus server Landfall can reach. A Prometheus inside your own private network is
            usually not reachable from a hosted Landfall the way a public SaaS API is.
          </li>
          <li>
            Nothing to create on Prometheus's side unless it requires auth. The panel takes a bearer
            token, for a reverse proxy that asks for one, or an HTTP basic auth username and
            password.
          </li>
          <li>An admin on your Landfall organization. Only admins can list, test and save connections.</li>
        </ul>

        <h2 id="prometheus-side">1. Check Prometheus on its own side</h2>
        <p>
          Before you connect, confirm Prometheus scrapes what you want Beacon to ask about. Both
          checks happen in Prometheus's own web UI.
        </p>
        <ol className="steps">
          <li>
            <h3>Status → Target health</h3>
            <p>Every scrape pool you care about should read UP.</p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Prometheus · Status · Target health</div>
                </div>
                <img
                  src="/images/prometheus/prometheus-targets.jpg"
                  alt="Prometheus Target health page with four scrape pools, core-api, otel-collector, otel-collector-internal and prometheus, each reading 1/1 up."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Each pool shows its job label, when it was last scraped and its state. The endpoint
                addresses and some labels are blurred in this picture.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Alerts</h3>
            <p>
              The Alerts page lists the rule groups Prometheus loaded from{' '}
              <span className="mono">rule_files:</span>. These are the rules that can later open a
              war room through Alertmanager.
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
                  alt="Prometheus Alerts page with two rule groups loaded from /etc/prometheus/rules.yml, landfall-application with two rules and landfall-observability-pipeline with five, all inactive."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Inactive means the rule is loaded and not firing. Both pages are part of Prometheus
                itself.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Prometheus</h3>
            <p>
              Choose <strong>Integrations</strong> in the left menu, then the{' '}
              <strong>Prometheus</strong> tile under Context sources. Enter your server's base URL.
              Add a bearer token, or a basic auth username and password, only if your Prometheus
              needs one. When both are set, the bearer token is used.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Prometheus</div>
                </div>
                <img
                  src="/images/prometheus/connect-panel.jpg"
                  alt="Landfall's Prometheus panel, Not connected, with Base URL https://prometheus.example.com, a bearer token shown as dots and empty basic auth fields."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Base URL is the only required field. The token in this picture is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls your server's <span className="mono">/api/v1/status/buildinfo</span>{' '}
              with the credentials you entered and saves nothing. A good answer prints{' '}
              <span className="mono">Prometheus reachable at https://prometheus.example.com</span>,
              with your own base URL.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Prometheus</div>
                </div>
                <img
                  src="/images/prometheus/test-connection-ok.jpg"
                  alt="Landfall's Integrations page scrolled to the buttons of the docked Prometheus panel after Test connection, with a green connected mark next to the buttons and the line Prometheus reachable at http://127.0.0.1:19090 under them."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The green connected mark and the Prometheus reachable line. The address comes from a
                local test setup where Prometheus runs on the same machine as Landfall; yours is your
                own server&apos;s base URL.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Save checks the server again before it stores anything. A server that cannot be
              reached, or that rejects the credentials, is refused and nothing is stored. Once
              saved, the panel reads Connected and the Prometheus tile shows a green dot.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Prometheus</div>
                </div>
                <img
                  src="/images/prometheus/integrations-list-configured.jpg"
                  alt="Landfall's Integrations page after saving Prometheus: the Context sources grid with a green dot on the Prometheus tile, and the docked Prometheus panel reading Connected with Base URL http://127.0.0.1:19090."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The panel reads Connected and the tile&apos;s dot is green. The base URL is from the
                same test setup as the picture above.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          When Beacon or an agent runs <span className="mono">rangeQuery</span> over the incident's
          window, Landfall turns Prometheus's answer into series. That is the shape a Time series
          widget draws, so the result can sit on the war room's canvas next to the conversation.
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
                <td className="mono">listMetrics</td>
                <td>
                  The metric names Prometheus knows, from{' '}
                  <span className="mono">/api/v1/label/__name__/values</span>. An optional series
                  selector narrows the list.
                </td>
              </tr>
              <tr>
                <td className="mono">instantQuery</td>
                <td>
                  A PromQL expression evaluated at one instant, from{' '}
                  <span className="mono">/api/v1/query</span>. The instant defaults to now.
                </td>
              </tr>
              <tr>
                <td className="mono">rangeQuery</td>
                <td>
                  A PromQL expression over a time range, from{' '}
                  <span className="mono">/api/v1/query_range</span>. With no range given it reads the
                  last 60 minutes at a 15 s step.
                </td>
              </tr>
              <tr>
                <td className="mono">listAlerts</td>
                <td>
                  The alerts active in Prometheus right now, from{' '}
                  <span className="mono">/api/v1/alerts</span>, whether or not one has opened a
                  Landfall incident.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Every answer reaches the agent as Prometheus's own JSON, unchanged. These operations reach Beacon and every
          agent that joins the war room through <span className="mono">get_signal_catalog</span>{' '}
          and <span className="mono">query_signals</span>. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Prometheus</h2>
        <p>
          A Prometheus alerting rule can open a war room by itself. Prometheus never calls Landfall;
          Alertmanager does, through a webhook that carries your organization's secret. The setup
          has its own page,{' '}
          <a href="/triggering/prometheus">Opening a war room from a Prometheus alerting rule</a>.
          Reading metrics and opening incidents are independent, so you can set up either one
          alone.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              <span className="mono">Prometheus: credentials rejected (401/403)</span> means the
              token or the basic auth pair was refused. <span className="mono">Prometheus HTTP</span>{' '}
              followed by a status code means the server answered with that error.
            </li>
            <li>Check the base URL is reachable from where Landfall runs, not only from your own laptop. The two are often on different networks.</li>
            <li>
              Enter the origin only, such as <span className="mono">https://prometheus.example.com</span>.
              Landfall adds <span className="mono">/api/v1/</span> itself.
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
            <li>An empty <span className="mono">listMetrics</span> answer means Prometheus holds no series yet. Check Status → Target health.</li>
            <li>
              If people attached specific sources to the war room, <span className="mono">get_signal_catalog</span>{' '}
              lists only those. Attach Prometheus to the room, or ask someone in it to.
            </li>
            <li>
              A read that fails, for example after the token was revoked, reaches the agent marked
              as partial, so Beacon can tell a broken source from a quiet one.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Prometheus is not read in investigations?</span>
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
                <td>Integrations → Context sources → Prometheus, admins only</td>
              </tr>
              <tr>
                <td>Base URL</td>
                <td>Required. Your Prometheus server's origin, reachable from Landfall.</td>
              </tr>
              <tr>
                <td>Bearer token (optional)</td>
                <td>Sent as <span className="mono">Authorization: Bearer</span>. Used instead of basic auth when both are set.</td>
              </tr>
              <tr>
                <td>Basic auth username (optional), Basic auth password (optional)</td>
                <td>Used only when no bearer token is set.</td>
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
                <td>Read-only. Landfall sends GET requests under <span className="mono">/api/v1/</span> and writes nothing to Prometheus.</td>
              </tr>
              <tr>
                <td>Secrets</td>
                <td>The bearer token and password are kept in Landfall's secret store, apart from the rest of the config, and never shown again.</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Revoke the token where it was issued and reads fail from then on. The panel has no
                  remove control; an admin removes the connection with{' '}
                  <span className="mono">DELETE /o/&lt;your-org&gt;/integrations/prometheus/connections/&lt;connection id&gt;</span>.{' '}
                  <span className="mono">GET</span> on the same <span className="mono">/connections</span> path lists the ids.
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST {API_URL}/triggers/alertmanager</span>, called by
                  Alertmanager. See <a href="/triggering/prometheus">Opening incidents from Prometheus</a>.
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
