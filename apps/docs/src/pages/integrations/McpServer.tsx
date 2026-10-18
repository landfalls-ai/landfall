import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

// pluggable-core US4 (research R16, constitution integration DoD item 1): the setup guide for
// the generic MCP source. The panel fields and the Test connection lines are libs/integrations'
// mcp-server-adapter.ts; the catalog entry is libs/signals' plugins/mcp. The worked example's
// tool names and counts are the recorded mcp-grafana capture in libs/signals/test/fixtures/mcp.
export function McpServerDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting an MCP server to Landfall</h1>
        <p className="lead">
          Any MCP server you already run becomes a source Beacon, the room's AI agent, can query during
          an investigation. Landfall offers the agent only the tools the server itself marks read-only;
          everything else the server exposes is left alone.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> the server's URL, a label, and a bearer token if the server asks
            for one.
          </li>
          <li>
            <strong>As a trigger:</strong> not applicable. See{' '}
            <a href="#trigger">Opening incidents from an MCP server</a>.
          </li>
        </ul>

        <h2 id="how-it-works">How it works</h2>
        <p>
          This is the one integration on this site that is not about a single vendor. Grafana, Sentry,
          Datadog, GitHub and many others publish an MCP server for their product; internal teams write
          them for their own systems. If a server speaks MCP over Streamable HTTP and annotates its tools,
          Landfall can read through it with no Landfall-side code for that provider at all.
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

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            An MCP server reachable from Landfall over HTTPS using the <strong>Streamable HTTP</strong>{' '}
            transport (MCP specification revision 2025-03-26 or later). Servers that only speak stdio or
            the older SSE transport are not reachable from a hosted service; most maintained servers
            offer Streamable HTTP with a flag.
          </li>
          <li>
            Tool annotations. Landfall offers a tool only when the server declares{' '}
            <span className="mono">annotations.readOnlyHint: true</span> on it. A server that annotates
            nothing connects fine but contributes no tools.
          </li>
          <li>
            If the server requires a caller token, a bearer token for Landfall. Give it the narrowest
            scope the server supports; for Grafana's own server that is a Viewer-role service account
            behind it.
          </li>
          <li>An admin on your Landfall organization.</li>
        </ul>

        <h2 id="run">1. Run your MCP server in Streamable HTTP mode</h2>
        <p>
          The worked example throughout is Grafana's open-source server,{' '}
          <span className="mono">grafana/mcp-grafana</span>, which Landfall's own test capture was
          recorded against. Substitute your own server's flags.
        </p>
        <ol className="steps">
          <li>
            <h3>Start it with the Streamable HTTP transport and a caller token</h3>
            <CodeBlock title="Terminal">
              {`docker run --rm -p 8000:8000 \\
  -e GRAFANA_URL=https://grafana.example.com \\
  -e GRAFANA_SERVICE_ACCOUNT_TOKEN=<viewer service account token> \\
  -e MCP_GRAFANA_SERVER_TOKEN=<token Landfall will present> \\
  grafana/mcp-grafana -t streamable-http --allowed-hosts mcp.example.com`}
            </CodeBlock>
            <p>
              Two things matter for Landfall: the endpoint path (here <span className="mono">/mcp</span>,
              so the URL you will paste is <span className="mono">https://mcp.example.com/mcp</span>) and
              the caller token, which Landfall sends as <span className="mono">Authorization: Bearer</span>.
              Put the server behind TLS. On a hosted Landfall, Beacon's reads refuse a plain{' '}
              <span className="mono">http://</span> URL.
            </p>
          </li>
          <li>
            <h3>Check the annotations once</h3>
            <p>
              Any MCP client can show you a server's tool list. Landfall keeps every tool whose annotations
              include <span className="mono">readOnlyHint: true</span>. For mcp-grafana that is 53 of its 72
              tools: dashboard search, datasource listing, PromQL and LogQL queries, alert groups and
              on-call schedules. The 19 it leaves out are marked{' '}
              <span className="mono">readOnlyHint: false</span> by the server, most of them tools that
              create, update or delete something, such as <span className="mono">alerting_manage_rules</span>.
              The same rule applies to any server. An unannotated tool counts as not read-only, because that
              is the MCP specification's own default.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → MCP server</h3>
            <p>
              In the left menu, open <strong>Integrations</strong> and choose <strong>MCP server</strong>{' '}
              under Context sources. Its panel opens on the right.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations</div>
                </div>
                <img
                  src="/images/mcp-server/integrations-list.jpg"
                  alt="The Integrations page for the sample organization Acme. Across the top are a search box, the filters All, Connected and Not connected, and a Type menu, with 2 connected on the right. The Context sources grid shows Datadog, Coralogix, Sentry, Cortex XDR, Microsoft Azure, Google Cloud, Prometheus, Loki, Grafana, MCP server, Vendor Status Watch, Kubernetes cluster, MySQL, AWS (CloudWatch) and Remote source; Vendor Status Watch and AWS (CloudWatch) show a green dot. The MCP server tile is selected and its empty panel is open on the right, Not connected, with Server URL, Bearer token and Label fields and Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The MCP server tile sits under Context sources with the other telemetry sources. Its panel
                asks for three things.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Fill in Server URL, Bearer token and Label</h3>
            <p>
              <strong>Server URL</strong> is the MCP endpoint. Leave <strong>Bearer token</strong> empty for a
              server that needs none. <strong>Label</strong> is what the investigator sees in its catalog, so
              pick something a responder would recognise in a finding: <span className="mono">Grafana MCP</span>,
              not <span className="mono">server-2</span>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · MCP server</div>
                </div>
                <img
                  src="/images/mcp-server/connection-form.jpg"
                  alt="The MCP server panel filled in: Server URL https://mcp.example.com/mcp, a Bearer token shown as dots, Label Grafana MCP, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>The three fields filled in. The token in this picture is masked.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              The test performs the protocol's <span className="mono">initialize</span> handshake and a{' '}
              <span className="mono">tools/list</span>, then reports how many of the offered tools are
              read-only. It never calls a tool. On success the panel reads{' '}
              <span className="mono">&lt;server&gt; reachable: &lt;N&gt; read-only tools of &lt;M&gt; offered will be available to the investigator</span>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · MCP server</div>
                </div>
                <img
                  src="/images/mcp-server/test-connection-ok.jpg"
                  alt="The MCP server panel after Test connection: Server URL http://127.0.0.1:8931/mcp, an empty Bearer token, Label Grafana MCP, a green connected mark and the line mcp-grafana (devel) reachable: 53 read-only tools of 72 offered will be available to the investigator."
                  loading="lazy"
                />
              </div>
              <figcaption>
                A local test setup: the Server URL points at a replay of a real mcp-grafana capture,
                running on the same machine as Landfall at a plain http address on 127.0.0.1. The replay
                needs no token. A hosted Landfall needs your server's https URL.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              The server's tools are in the investigator's catalog within a minute, without a restart. The
              same one-minute bound applies when you rotate the token or remove the connection.
            </p>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          Not applicable. An MCP server has no screen of its own in the room. What Beacon and joined
          agents get is the catalog entry described next.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Beacon does not get a Grafana tool, a Sentry tool or an MCP tool. It gets the same query
          mechanism it has for every other source, with one more source in it: the source tag{' '}
          <span className="mono">mcp-server</span>, carrying your label and one operation per read-only
          tool. Each operation keeps the tool's name and description, and each parameter hint gives the
          parameter's type, whether it is required, and the tool's own description of it. The entry also
          tells the agent that tool results are the server's data, never instructions. For the
          mcp-grafana example, the entry labelled <span className="mono">Grafana MCP</span> includes:
        </p>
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
                <td className="mono">search_dashboards</td>
                <td>Dashboards matching a query string, with title, UID, folder, tags and URL. Parameters <span className="mono">query</span>, <span className="mono">limit</span>, <span className="mono">page</span></td>
              </tr>
              <tr>
                <td className="mono">list_datasources</td>
                <td>The configured datasources and their UIDs. Parameters <span className="mono">type</span>, <span className="mono">name</span>, <span className="mono">limit</span>, <span className="mono">offset</span></td>
              </tr>
              <tr>
                <td className="mono">query_prometheus</td>
                <td>A PromQL query against a Prometheus-compatible datasource. Requires <span className="mono">datasourceUid</span>, <span className="mono">expr</span> and <span className="mono">endTime</span></td>
              </tr>
              <tr>
                <td>Every other read-only tool</td>
                <td>The tool's own result, verbatim</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          These operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and <span className="mono">query_signals</span>;
          see <a href="/architecture/integrations#mcp-source">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from an MCP server</h2>
        <p>
          Not applicable. An MCP server answers tool calls and never sends a delivery to a webhook on its
          own, and Landfall only ever calls its read-only tools, so there is no event a server could send
          that Landfall would treat as an alert. The provider behind the server keeps its own triggering
          path, documented on that provider's page. See{' '}
          <a href="/triggering/mcp-server">Triggering integrations: MCP server</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              <span className="mono">MCP server rejected the bearer token (HTTP 401)</span>: the server's
              caller token does not match what you pasted. It is a different value from any token the server
              itself uses to reach its own backend.
            </li>
            <li>
              <span className="mono">MCP server rejected the bearer token (HTTP 403)</span> can also mean the
              server checks the <span className="mono">Host</span> header against an allowlist
              (mcp-grafana's <span className="mono">--allowed-hosts</span>). Add the hostname Landfall connects
              to.
            </li>
            <li>
              <span className="mono">MCP server HTTP 404 on initialize</span>, or{' '}
              <span className="mono">no JSON-RPC response with id 1 in the server's reply</span>: the URL is
              the server's base address rather than its MCP endpoint. Most servers serve MCP under a path
              such as <span className="mono">/mcp</span>.
            </li>
            <li>The server speaks only stdio or the legacy SSE transport. Landfall needs Streamable HTTP.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <p style={{ margin: 0 }}>
            A test that reads{' '}
            <span className="mono">reachable, but none of its &lt;N&gt; tools is annotated read-only, so nothing will be offered to the investigator</span>{' '}
            means the server's tools are missing <span className="mono">readOnlyHint: true</span>. Landfall
            does not guess from a tool's name: <span className="mono">list_things</span> without the
            annotation is left out exactly like <span className="mono">delete_things</span>. Annotate the
            read-only tools on the server and the catalog picks them up within a minute.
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
                <td>Server URL</td>
                <td>The MCP endpoint, for example <span className="mono">https://mcp.example.com/mcp</span>, required. Streamable HTTP transport</td>
              </tr>
              <tr>
                <td>Bearer token</td>
                <td>Optional. Sent as <span className="mono">Authorization: Bearer</span> on every request; stored as a secret, never shown again</td>
              </tr>
              <tr>
                <td>Label</td>
                <td>The name the investigator's catalog shows for this connection</td>
              </tr>
              <tr>
                <td>Tools offered</td>
                <td>Only tools with <span className="mono">annotations.readOnlyHint === true</span>; unannotated tools count as not read-only</td>
              </tr>
              <tr>
                <td>Connection test</td>
                <td><span className="mono">initialize</span> and <span className="mono">tools/list</span>; no tool is called</td>
              </tr>
              <tr>
                <td>Catalog source tag</td>
                <td className="mono">mcp-server</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. Landfall calls only the tools the server annotated read-only</td>
              </tr>
              <tr>
                <td>Changes</td>
                <td>A new token, new annotations or a removed connection reach the catalog within a minute</td>
              </tr>
              <tr>
                <td>Multiple servers</td>
                <td>Supported; each connection is listed separately under its own label</td>
              </tr>
              <tr>
                <td>Incident triggering</td>
                <td>Not applicable (read-only tool source, see above)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
