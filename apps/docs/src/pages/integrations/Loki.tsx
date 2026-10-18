import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function LokiDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Loki to Landfall</h1>
        <p className="lead">
          Connect your own Grafana Loki so Beacon and every agent in the war room can read its logs
          during an incident. A metric shows that something broke; the log line often shows why,
          with a stack trace, an error message or a request id.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> Beacon and joined agents discover your labels and run
            LogQL. It takes a base URL, a tenant ID if your Loki runs multi-tenant, and a bearer
            token or a basic auth username and password if it sits behind auth.
          </li>
          <li>
            <strong>As a trigger:</strong> a rule in Loki's ruler opens a war room through
            Alertmanager, which authenticates with a per-organization webhook secret. See{' '}
            <a href="/triggering/loki">Opening a war room from a Loki ruler alert</a>.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Loki</div>
            <div className="fn">Base URL, optional tenant ID and auth</div>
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
            A Loki server Landfall can reach. A Loki inside your own private network is usually not
            reachable from a hosted Landfall the way a public SaaS API is.
          </li>
          <li>
            Its <strong>tenant ID</strong> if it runs multi-tenant, the common case for a Loki you
            run yourself. Landfall sends it as{' '}
            <span className="mono">X-Scope-OrgID</span> on every request. A single-tenant Loki
            running with <span className="mono">auth_enabled: false</span> needs none.
          </li>
          <li>An admin on your Landfall organization. Only admins can list, test and save connections.</li>
        </ul>

        <h2 id="loki-side">1. Check Loki on its own side</h2>
        <p>
          The quickest check is Loki's own API, from a machine on the same network as the server.
          There is no key or account to create in Loki.
        </p>
        <ol className="steps">
          <li>
            <h3>curl /loki/api/v1/labels</h3>
            <CodeBlock title="Terminal">
              {`curl -s https://loki.example.com/loki/api/v1/labels \\
  -H "X-Scope-OrgID: acme"   # only for a multi-tenant Loki`}
            </CodeBlock>
            <p>
              A working Loki answers{' '}
              <span className="mono">{'{"status":"success","data":["app","level","namespace"]}'}</span>,
              listing the label names it has ingested. An empty <span className="mono">data</span>{' '}
              list means Loki has no recent logs for that tenant. Fix that before you connect
              Landfall.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Loki</h3>
            <p>
              Choose <strong>Integrations</strong> in the left menu, then the <strong>Loki</strong>{' '}
              tile under Context sources. Enter your server's base URL, and the tenant ID if it runs
              multi-tenant. Add a bearer token, or a basic auth username and password, only if your
              Loki needs one. When both are set, the bearer token is used.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Loki</div>
                </div>
                <img
                  src="/images/loki/connect-panel.jpg"
                  alt="Landfall's Loki panel, Not connected, with Base URL https://loki.example.com, Tenant ID acme, a bearer token shown as dots and empty basic auth fields."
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
              Landfall calls your server's <span className="mono">/loki/api/v1/labels</span> with the
              tenant ID and credentials you entered, and saves nothing. It does not use{' '}
              <span className="mono">/ready</span>, which answers before Loki checks the tenant or
              auth at all. A good answer prints{' '}
              <span className="mono">Loki reachable at https://loki.example.com</span>, with your own
              base URL.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Loki</div>
                </div>
                <img
                  src="/images/loki/test-connection-ok.jpg"
                  alt="Landfall's Integrations page scrolled to the buttons of the docked Loki panel after Test connection, with a green connected mark and the line Loki reachable at http://127.0.0.1:13100."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Tested, not yet saved. The address http://127.0.0.1:13100 comes from a local test
                setup where Loki runs on the same machine as Landfall; yours is your own
                server&apos;s base URL.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Save checks the server again before it stores anything. A Loki that cannot be reached,
              or that rejects the tenant ID or credentials, is refused and nothing is stored. Once
              saved, the panel reads Connected and the Loki tile shows a green dot.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Loki</div>
                </div>
                <img
                  src="/images/loki/integrations-list-configured.jpg"
                  alt="Landfall's Integrations page after saving Loki: the Loki tile with a green dot, and the docked Loki panel reading Connected with Base URL http://127.0.0.1:13100."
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
          When Beacon or an agent runs <span className="mono">queryRange</span> over the incident's
          window, Landfall flattens Loki's streams into log entries, each with its stream's labels.
          That is the shape a Log view widget shows, so the lines can sit on the war room's canvas
          next to the conversation.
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
                <td className="mono">listLabels</td>
                <td>
                  The label names Loki holds, from <span className="mono">/loki/api/v1/labels</span>,
                  so a LogQL query can target the right streams.
                </td>
              </tr>
              <tr>
                <td className="mono">queryRange</td>
                <td>
                  A LogQL query over a time range, from{' '}
                  <span className="mono">/loki/api/v1/query_range</span>, with an optional entry
                  limit and direction.
                </td>
              </tr>
              <tr>
                <td className="mono">queryInstant</td>
                <td>
                  A LogQL query evaluated at one instant, from{' '}
                  <span className="mono">/loki/api/v1/query</span>, for example an aggregate count.
                  The instant defaults to now.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Every answer reaches the agent as Loki's own JSON, unchanged. These operations reach Beacon and every agent
          that joins the war room through <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span>. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Loki</h2>
        <p>
          A rule in Loki's bundled ruler can open a war room by itself. The ruler notifies
          Alertmanager, and Alertmanager calls Landfall through a webhook that carries your
          organization's secret. The setup has its own page,{' '}
          <a href="/triggering/loki">Opening a war room from a Loki ruler alert</a>. Reading logs
          and opening incidents are independent, so you can set up either one alone.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              A line starting <span className="mono">Loki: credentials rejected (401/403)</span>{' '}
              often means the tenant ID is missing, since a multi-tenant Loki rejects a request
              without one. It can also mean the token or basic auth pair was refused.
            </li>
            <li>
              <span className="mono">Loki HTTP</span> followed by a status code means the server
              answered with that error.
            </li>
            <li>Check the base URL is reachable from where Landfall runs, not only from your own laptop. The two are often on different networks.</li>
            <li>
              Enter the origin only, such as <span className="mono">https://loki.example.com</span>.
              Landfall adds <span className="mono">/loki/api/v1/</span> itself.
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
              An empty <span className="mono">listLabels</span> answer means Loki holds no streams
              for the tenant you entered. Check the Tenant ID matches the one your log shipper
              writes with.
            </li>
            <li>
              If people attached specific sources to the war room, <span className="mono">get_signal_catalog</span>{' '}
              lists only those. Attach Loki to the room, or ask someone in it to.
            </li>
            <li>
              A read that fails, for example after the token was revoked, reaches the agent marked
              as partial, so Beacon can tell a broken source from a quiet one.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Loki is not read in investigations?</span>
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
                <td>Integrations → Context sources → Loki, admins only</td>
              </tr>
              <tr>
                <td>Base URL</td>
                <td>Required. Your Loki server's origin, reachable from Landfall.</td>
              </tr>
              <tr>
                <td>Tenant ID (optional)</td>
                <td>Sent as <span className="mono">X-Scope-OrgID</span> on every request. Needed by a multi-tenant Loki.</td>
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
                <td>Read-only. Landfall sends GET requests under <span className="mono">/loki/api/v1/</span> and writes nothing to Loki.</td>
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
                  <span className="mono">DELETE /o/&lt;your-org&gt;/integrations/loki/connections/&lt;connection id&gt;</span>.{' '}
                  <span className="mono">GET</span> on the same <span className="mono">/connections</span> path lists the ids.
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST {API_URL}/triggers/alertmanager</span>, called by
                  Alertmanager. See <a href="/triggering/loki">Opening incidents from Loki</a>.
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
