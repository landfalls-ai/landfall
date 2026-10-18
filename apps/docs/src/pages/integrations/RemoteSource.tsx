// 20260906-204144-data-source-sdk (FR-014, US4): the setup guide for a developer-hosted
// remote source. The panel fields and the Test connection line are libs/integrations'
// remote-source-adapter.ts; the reference server and its defaults are
// libs/signals/src/protocol/reference-server.ts. The two panel pictures come from a local test
// setup (Landfall and the service on one machine) with the token masked.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function RemoteSourceDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting a remote source to Landfall</h1>
        <p className="lead">
          Connect a telemetry service you host yourself, in any language, as a source Beacon, the
          room's AI agent, reads from during an incident. The service speaks the Landfall Source
          Protocol over HTTP or gRPC, and Landfall connects to it by base URL.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> a bearer token your service accepts, or a client
            certificate and key it trusts for mutual TLS.
          </li>
          <li>
            <strong>As a trigger:</strong> your organization's trigger ingest token, the same one every
            alert source uses. See <a href="#trigger">Opening incidents from your service</a>.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your service</div>
            <div className="fn">HTTP or gRPC, any language</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Remote source</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Beacon and joining agents</div>
            <div className="fn">discover, query, chart</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Every bundled source (Datadog, CloudWatch, Prometheus, Loki, and the rest) is a package
          Landfall ships. A remote source is the same contract turned inside out. Instead of Landfall
          holding the vendor client, <strong>you</strong> run a small service that answers seven
          calls, and Landfall asks it what it can do. Landfall needs no code change to reach a system
          it has never heard of; the service's own capabilities listing is what the investigator
          reads.
        </p>
        <p>
          The seven calls are a capabilities listing, a health check, a raw invoke for any operation
          the service advertises, and list-and-range calls for metrics and for logs. The full wire
          contract and the conformance suite are on the{' '}
          <a href="/reference/source-sdk">Source SDK reference</a>; the design behind it is on{' '}
          <a href="/architecture/data-sources">Data sources architecture</a>.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A service implementing the Source Protocol, reachable <em>from</em> Landfall. On a hosted
            Landfall that means <span className="mono">https://</span> for HTTP or{' '}
            <span className="mono">grpcs://</span> for gRPC. A service inside your private network is
            typically not reachable from a hosted Landfall, the same limit documented for Prometheus
            and Loki.
          </li>
          <li>
            Either a <strong>bearer token</strong> the service will accept, or a client certificate and
            key the service trusts. One credential per connection.
          </li>
          <li>An admin on your Landfall organization.</li>
          <li>
            The Remote source integration turned on for your organization. It is on unless an
            admin turned off <strong>Use in investigations</strong> in its card on the
            Integrations page.
          </li>
        </ul>

        <h2 id="run">1. Run a Source Protocol service</h2>
        <ol className="steps">
          <li>
            <h3>Start the reference server</h3>
            <p>
              Nothing to try yet? The SDK's reference server serves a fake metrics and logs store over
              both transports and accepts the bearer token <span className="mono">dev-token</span>.
              Running it needs a checkout of the Landfall monorepo, which is private. If you have one,
              start it with HTTP on port 8787 and gRPC on port 8788:
            </p>
            <CodeBlock title="Terminal">
              {`HTTP_PORT=8787 GRPC_PORT=8788 pnpm exec ts-node --project libs/signals/tsconfig.spec.json \\
  --transpile-only libs/signals/src/protocol/reference-server.ts`}
            </CodeBlock>
            <p>
              It prints{' '}
              <span className="mono">Landfall reference source: http http://127.0.0.1:8787  grpc 127.0.0.1:8788  (bearer dev-token)</span>.
              It listens on 127.0.0.1 unless you set <span className="mono">HOST</span>, and it serves
              plain http, so it suits a local test setup where Landfall runs on the same machine. A hosted
              Landfall cannot use it. Without a checkout, start your own service;
              the check in the next step works the same against it. The{' '}
              <a href="/reference/source-sdk#reference-server">Source SDK reference</a> has more on the
              reference server.
            </p>
          </li>
          <li>
            <h3>Check that it answers</h3>
            <p>
              A working service returns its capabilities listing, the same document Landfall reads on
              Test connection:
            </p>
            <CodeBlock title="Terminal">
              {`curl -s -H "Authorization: Bearer dev-token" http://127.0.0.1:8787/v1/capabilities`}
            </CodeBlock>
            <p>
              The reference server answers with <span className="mono">protocolVersion</span>{' '}
              <span className="mono">"1"</span>, <span className="mono">source</span>{' '}
              <span className="mono">"fake"</span>, the kinds <span className="mono">metrics</span> and{' '}
              <span className="mono">logs</span>, and four operations. Without the token it answers 401.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Remote source</h3>
            <p>
              In the left menu, open <strong>Integrations</strong> and choose{' '}
              <strong>Remote source</strong> under Context sources. Fill in <strong>Base URL</strong>{' '}
              (the origin only; Landfall appends <span className="mono">/v1/…</span> itself), choose the{' '}
              <strong>Transport</strong> the service speaks (<span className="mono">http</span> or{' '}
              <span className="mono">grpc</span>), and supply the credential:{' '}
              <strong>Bearer token (optional)</strong>, or <strong>Client certificate (optional, PEM)</strong>{' '}
              and <strong>Client key (optional, PEM)</strong> together for mutual TLS.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Remote source</div>
                </div>
                <img
                  src="/images/remote-source/connect-panel.jpg"
                  alt="The Remote source panel, Not connected: Base URL https://signals.example.com, Transport http, a Bearer token shown as dots, empty Client certificate and Client key fields, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The panel filled in for an HTTP service with a bearer token. The token in this picture is
                masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls the service's <span className="mono">/v1/health</span> and then{' '}
              <span className="mono">/v1/capabilities</span> with the credential you supplied, before
              saving anything. A service that cannot be reached, rejects the credential, reports{' '}
              <span className="mono">ok: false</span>, or announces a protocol version Landfall does not
              speak is refused. On success the panel reads{' '}
              <span className="mono">&lt;source&gt; reachable over &lt;transport&gt; (&lt;kinds&gt;, &lt;N&gt; operations)</span>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Remote source</div>
                </div>
                <img
                  src="/images/remote-source/test-connection-ok.jpg"
                  alt="The Remote source panel after Test connection: Base URL http://127.0.0.1:8797, Transport http, a masked Bearer token, empty Client certificate and Client key fields, a green connected mark, and the line acme-signals reachable over http (metrics, logs, 4 operations)."
                  loading="lazy"
                />
              </div>
              <figcaption>
                A local test setup: Landfall and a Source Protocol service ran on one machine, so the Base
                URL is a plain http address on 127.0.0.1. A hosted Landfall needs https. The token in this
                picture is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Save checks the service again and stores nothing if the check fails. The tile then reads
              Configured. The capabilities captured at verification are stored with the connection and
              refreshed on every later health check, so a service that gains an operation is picked up the
              next time the connection is checked, and a query for an operation the service no longer lists
              is refused before any network call.
            </p>
          </li>
        </ol>

        <h2 id="other-ways">Other ways to connect</h2>
        <p>
          The panel saves one connection, with the id <span className="mono">default</span>. To connect
          a second service, or to choose the connection id a trigger names, an admin adds a connection
          through the API with a personal API key from{' '}
          <a href="/administration#api-keys">Your settings → API keys</a>. The connection id is made
          from the label when you leave it out.
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST ${API_URL}/o/<your-org>/integrations/remote-source/connections \\
  -H "Authorization: Bearer lf_key_..." \\
  -H "Content-Type: application/json" \\
  -d '{
    "connectionId": "acme-metrics",
    "label": "Acme metrics",
    "config": {
      "baseUrl": "https://metrics.example.com",
      "transport": "http",
      "bearerToken": "<the token your service accepts>"
    }
  }'`}
        </CodeBlock>
        <p>The same check runs as for Test connection, and nothing is stored if it fails.</p>

        <h2 id="result">What it looks like</h2>
        <p>
          In a room, Beacon reads the service the way it reads Prometheus or Loki: it lists what metrics
          exist, reads a metric over the incident's window, lists log streams and reads log entries.
          Beacon uses the service's shaped <span className="mono">series</span> or{' '}
          <span className="mono">entries</span> when the service returns them. A canvas widget built on a
          remote read draws from the service's raw payload for now.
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
              <tr><td className="mono">metrics/list</td><td>Which metrics the service has, for a service that declares the <span className="mono">metrics</span> kind</td></tr>
              <tr><td className="mono">metrics/range</td><td>One metric over a window, as the service's raw payload, plus <span className="mono">series</span> when the service shapes it</td></tr>
              <tr><td className="mono">logs/streams</td><td>Which log streams the service has, for a service that declares the <span className="mono">logs</span> kind</td></tr>
              <tr><td className="mono">logs/range</td><td>Log entries over a window, raw, plus <span className="mono">entries</span> when the service shapes them</td></tr>
              <tr><td>Each advertised operation</td><td>Whatever the service returns for it, verbatim, through <span className="mono">invoke</span></td></tr>
            </tbody>
          </table>
        </div>
        <p>
          The connection appears in the signal catalog under the source tag{' '}
          <span className="mono">remote</span>, with its kinds and its own operations, each tagged with
          the kind of data it reads. Every read passes the same guardrails as a bundled source: the
          incident-scoped grant, tenant scoping, the audit trail and the timeout budget. A service that is
          unreachable or errors produces a partial result with the reason, never a silent empty. These
          operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and <span className="mono">query_signals</span>;
          see <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from your service</h2>
        <p>
          Your service can open a war room by posting the protocol's trigger payload to Landfall's
          trigger endpoint, attributed to this connection. That has its own guide:{' '}
          <a href="/triggering/remote-source">Opening a war room from a remote source alert</a>. Reading and
          triggering are independent; you can set up either one alone.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Confirm the base URL is reachable from wherever Landfall runs, not only from your own laptop.</li>
            <li>
              <span className="mono">remote source refused the credential (HTTP 401)</span> or{' '}
              <span className="mono">(HTTP 403)</span>, or <span className="mono">(UNAUTHENTICATED)</span>{' '}
              or <span className="mono">(PERMISSION_DENIED)</span> over gRPC: the service rejected the
              token or the client certificate.
            </li>
            <li>
              <span className="mono">remote source baseUrl must be https://</span>, or over gRPC{' '}
              <span className="mono">remote source gRPC endpoint must be grpcs://</span>: a hosted Landfall
              refuses a plaintext endpoint. Serve the service over TLS.
            </li>
            <li>
              The transport must match what the service serves. An HTTP service checked over gRPC, or the
              reverse, fails at the health call.
            </li>
            <li>
              <span className="mono">remote source speaks protocol version "…"</span>: Landfall speaks
              protocol major 1.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              A service that declares <span className="mono">metrics</span> must implement both{' '}
              <span className="mono">metrics/list</span> and <span className="mono">metrics/range</span>, and
              the same for <span className="mono">logs</span>. Run the{' '}
              <a href="/reference/source-sdk#conformance">conformance suite</a> against the service; it names
              the call that is missing or malformed.
            </li>
            <li>
              The capabilities listing is read again on each health check. An operation added since the
              last check is not offered until then.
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
                <td>Base URL</td>
                <td>The service's origin, reachable from Landfall, required. <span className="mono">https://</span> for HTTP or <span className="mono">grpcs://</span> for gRPC. Trailing slashes are stripped; Landfall appends <span className="mono">/v1/…</span></td>
              </tr>
              <tr>
                <td>Transport</td>
                <td><span className="mono">http</span> or <span className="mono">grpc</span>, required. Both carry identical operations and fields</td>
              </tr>
              <tr>
                <td>Bearer token (optional)</td>
                <td>Sent as <span className="mono">Authorization: Bearer</span> (HTTP) or as <span className="mono">authorization</span> metadata (gRPC). Stored as a secret, never shown again</td>
              </tr>
              <tr>
                <td>Client certificate and Client key (optional, PEM)</td>
                <td>For mutual TLS, given together; Landfall presents them on every call. Stored as secrets</td>
              </tr>
              <tr>
                <td>Verified at connect</td>
                <td><span className="mono">GET /v1/health</span> then <span className="mono">GET /v1/capabilities</span>; capabilities are stored on the connection and refreshed on every health check</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>Whatever the service advertises, each with a declared kind, plus <span className="mono">metrics/list</span>, <span className="mono">metrics/range</span>, <span className="mono">logs/streams</span> and <span className="mono">logs/range</span> for the kinds it declares</td>
              </tr>
              <tr>
                <td>Catalog source tag</td>
                <td className="mono">remote</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. Landfall only reads from the service</td>
              </tr>
              <tr>
                <td>Multiple services</td>
                <td>One connection per service, each with its own id; the panel saves <span className="mono">default</span>, the API adds more</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>Revoke the token or certificate on your service; Landfall's next read is refused</td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td><span className="mono">POST {API_URL}/triggers</span>; see <a href="/triggering/remote-source">Triggering: remote source</a></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
