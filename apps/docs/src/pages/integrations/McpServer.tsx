import React from 'react';

// pluggable-core US4 (research R16, constitution integration DoD item 1): the setup guide for
// the generic MCP source. Structure mirrors Coralogix.tsx. The screenshots are OWED BY THE
// OPERATOR at the end of the feature: every <img> below is a placeholder whose alt text
// says exactly which frame to capture, and each figcaption starts with "Screenshot to
// capture" so a reader of the deployed page knows it is pending rather than broken.
export function McpServerDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting an MCP server to Landfall</h1>
      <p className="lead">
        Any MCP server you already run becomes a source Beacon, Landfall's diagnosis agent, can
        query during an investigation. One URL, an optional bearer token, and a label. Landfall
        offers the agent only the tools the server itself marks read-only; everything else the
        server exposes is left alone.
      </p>
      <p>
        This is the one integration on this site that is not about a single vendor. Grafana,
        Sentry, Datadog, GitHub and many others publish an MCP server for their product; internal
        teams write them for their own systems. If a server speaks MCP over Streamable HTTP and
        annotates its tools, Landfall can read through it with no Landfall-side code for that
        provider at all.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Your MCP server</div>
          <div className="fn">tools/list</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">keeps readOnlyHint = true</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Beacon</div>
          <div className="fn">tools/call during an incident</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>
          An MCP server reachable from Landfall over HTTPS using the{' '}
          <strong>Streamable HTTP</strong> transport (MCP specification revision 2025-03-26 or
          later). Servers that only speak stdio or the older SSE transport are not reachable from
          a hosted service; most maintained servers offer Streamable HTTP with a flag.
        </li>
        <li>
          Tool annotations. Landfall offers a tool only when the server declares{' '}
          <span className="mono">annotations.readOnlyHint: true</span> on it. A server that
          annotates nothing connects fine but contributes no tools.
        </li>
        <li>
          If the server requires a caller token, a bearer token for Landfall. Give it the
          narrowest scope the server supports; for Grafana's own server that is a Viewer-role
          service account behind it.
        </li>
        <li>
          An admin on your Landfall organization, to save the connection under{' '}
          <span className="mono">Settings → Integrations</span>.
        </li>
      </ul>

      <h2>1. Run your MCP server in Streamable HTTP mode</h2>
      <p className="lead">
        The worked example throughout is Grafana's open-source server,{' '}
        <span className="mono">grafana/mcp-grafana</span>, which is what Landfall's own local
        fixture was recorded against. Substitute your own server's flags.
      </p>
      <ol className="steps">
        <li>
          <h3>Start it with the Streamable HTTP transport and a caller token</h3>
          <pre className="mono">{`docker run --rm -p 8000:8000 \\
  -e GRAFANA_URL=https://grafana.example.com \\
  -e GRAFANA_SERVICE_ACCOUNT_TOKEN=<viewer service account token> \\
  -e MCP_GRAFANA_SERVER_TOKEN=<token Landfall will present> \\
  grafana/mcp-grafana -t streamable-http -allowed-hosts mcp.example.com`}</pre>
          <p>
            Two things matter for Landfall: the endpoint path (here{' '}
            <span className="mono">/mcp</span>, so the URL you will paste is{' '}
            <span className="mono">https://mcp.example.com/mcp</span>) and the caller token,
            which Landfall sends as <span className="mono">Authorization: Bearer</span>. Put the
            server behind TLS; Landfall will connect to a plain <span className="mono">http://</span>{' '}
            URL, but nothing about a bearer token is private over one.
          </p>
        </li>
        <li>
          <h3>Check the annotations once</h3>
          <p>
            Any MCP client can show you a server's tool list. What Landfall will keep is every tool
            whose annotations include <span className="mono">readOnlyHint: true</span>. For
            mcp-grafana that is 53 of its 72 tools: dashboard search, datasource listing, PromQL
            and LogQL queries, alert rule reads. The 19 it excludes are the ones that create,
            update or delete something, and the same rule applies to any server: an unannotated
            tool counts as not read-only, because that is the MCP specification's own default.
          </p>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → MCP server</span> for
        your organization. It asks for three things: the endpoint URL, the bearer token (if the
        server needs one), and a label.
      </p>
      <ol className="steps">
        <li>
          <h3>Open the Integrations list and pick MCP server</h3>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations</div>
              </div>
              <img
                src="/images/mcp-server/integrations-list.jpg"
                alt="Screenshot to capture: Landfall's Settings → Integrations list, showing the MCP server tile (the Model Context Protocol mark) alongside the organization's other connectors such as AWS, Datadog and Grafana, before it is configured."
              />
            </div>
            <figcaption>Screenshot to capture: the Integrations list with the MCP server tile visible and not yet configured.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Paste the URL, the token and a label</h3>
          <p>
            The label is what the investigator sees in its catalog. Pick something a responder
            would recognise in a finding: <span className="mono">Grafana MCP</span>, not{' '}
            <span className="mono">server-2</span>. You can connect more than one MCP server;
            each is its own connection and each keeps its own label.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → MCP server</div>
              </div>
              <img
                src="/images/mcp-server/connection-form.jpg"
                alt="Screenshot to capture: Landfall's MCP server integration form with three fields filled in: Server URL set to an https address ending in /mcp, Bearer token entered and masked, and Label reading Grafana MCP, with the Test connection button below."
              />
            </div>
            <figcaption>Screenshot to capture: the MCP server form, all three fields filled, token masked.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Test connection</h3>
          <p>
            The test performs the protocol's <span className="mono">initialize</span> handshake
            and a <span className="mono">tools/list</span>, then reports how many of the offered
            tools are read-only. It never calls a tool. A result that reads "reachable, but none of
            its tools is annotated read-only" means the connection works and the agent will get
            nothing from it: fix the annotations on the server side first.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → MCP server</div>
              </div>
              <img
                src="/images/mcp-server/test-connection-ok.jpg"
                alt="Screenshot to capture: Landfall's MCP server integration panel showing a green connected status and the message mcp-grafana reachable: 53 read-only tools of 72 offered will be available to the investigator."
              />
            </div>
            <figcaption>Screenshot to capture: a successful test naming the server and its read-only tool count.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Save integration</h3>
          <p>
            The server's tools are in the investigator's catalog within a minute, without a
            restart. The same one-minute bound applies when you rotate the token or remove the
            connection.
          </p>
        </li>
      </ol>

      <h2>3. What the investigator sees</h2>
      <p>
        Beacon does not get a Grafana tool, a Sentry tool or an MCP tool. It gets the same generic
        query mechanism it already has for every other source, with one more source in it:{' '}
        <span className="mono">mcp-server</span>, carrying your label and one operation per
        read-only tool, each with the parameter hints taken from the tool's own input schema. Tool
        results come back verbatim and are treated as data the server returned, never as
        instructions.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">war room · investigator catalog</div>
          </div>
          <img
            src="/images/mcp-server/investigator-catalog.jpg"
            alt="Screenshot to capture: an open war room's investigator capability catalog listing the mcp-server source with the label Grafana MCP and its read-only operations such as search_dashboards, list_datasources and query_prometheus, each with parameter hints, next to the organization's other sources."
          />
        </div>
        <figcaption>Screenshot to capture: the catalog entry for the connected MCP server, showing its read-only tools.</figcaption>
      </figure>

      <div className="callout warn">
        <span className="callout-label">Test connection failed?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>"rejected the bearer token (HTTP 401)": the server's caller token does not match what you pasted. It is a different value from any token the server itself uses to reach its own backend.</li>
          <li>"HTTP 403" with a host error: many servers validate the <span className="mono">Host</span> header against an allowlist (mcp-grafana's <span className="mono">-allowed-hosts</span>). Add the hostname Landfall connects to.</li>
          <li>"HTTP 404" or "no JSON-RPC response": the URL is the server's base address rather than its MCP endpoint. Most servers serve MCP under a path such as <span className="mono">/mcp</span>.</li>
          <li>The server speaks only stdio or the legacy SSE transport. Landfall needs Streamable HTTP.</li>
        </ul>
      </div>

      <div className="callout warn">
        <span className="callout-label">Connected, but the agent never finds a tool?</span>
        <p style={{ margin: 0 }}>
          The server's tools are missing <span className="mono">readOnlyHint: true</span>. Landfall
          does not guess from a tool's name: <span className="mono">list_things</span> without the
          annotation is excluded exactly like <span className="mono">delete_things</span>, and each
          exclusion is logged once on the Landfall side. Annotate the read-only tools on the
          server and the catalog picks them up within a minute.
        </p>
      </div>

      <h2 id="triggering">Triggering: not applicable</h2>
      <p>
        Every other integration on this site has a second direction, a webhook through which the
        provider's own alert opens a Landfall incident. An MCP server has no such direction, by
        the protocol's design: it answers tool calls and never initiates a delivery to a
        webhook, and Landfall only ever calls its read-only tools, so there is no event a server
        could send that Landfall would treat as an alert. The provider behind the server (Grafana's
        alerting, Sentry's issue alerts) keeps its own triggering path, documented on that
        provider's page. This is recorded as not applicable rather than as an open gap on{' '}
        <a href="/triggering/mcp-server">Triggering Integrations: MCP servers</a>.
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
              <td>Server URL</td>
              <td>The MCP endpoint, e.g. <span className="mono">https://mcp.example.com/mcp</span>. Streamable HTTP transport.</td>
            </tr>
            <tr>
              <td>Bearer token</td>
              <td>Optional. Sent as <span className="mono">Authorization: Bearer</span> on every request; stored as a secret, never shown again.</td>
            </tr>
            <tr>
              <td>Label</td>
              <td>The name the investigator's catalog shows for this connection.</td>
            </tr>
            <tr>
              <td>Tools offered</td>
              <td>Only tools with <span className="mono">annotations.readOnlyHint === true</span>; unannotated tools count as not read-only.</td>
            </tr>
            <tr>
              <td>Connection test</td>
              <td><span className="mono">initialize</span> + <span className="mono">tools/list</span>; no tool is called.</td>
            </tr>
            <tr>
              <td>Multiple servers</td>
              <td>Supported; each connection is listed separately under its own label.</td>
            </tr>
            <tr>
              <td>Local development</td>
              <td>
                <span className="mono">pnpm nx run signals:mcp-fixture-server</span> replays a real
                capture of mcp-grafana on <span className="mono">http://127.0.0.1:8931/mcp</span>, no
                Grafana or credential needed.
              </td>
            </tr>
            <tr>
              <td>Incident triggering</td>
              <td>Not applicable (read-only tool source, see above).</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
