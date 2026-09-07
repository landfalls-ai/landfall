// 20260906-204144-data-source-sdk (FR-014, US4): the setup guide for a developer-hosted
// remote source. Screenshots under apps/docs/public/images/remote-source/ are captured in the
// deployed walkthrough (quickstart step 7); the figures below reference them by path.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function RemoteSourceDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Telemetry</div>
        <h1>Remote source</h1>
        <p className="lead">
          Connect a telemetry service you host yourself, in any language, as a source Beacon, the
          diagnosis agent, reads from during an incident. The service speaks the Landfall Source
          Protocol over HTTP or gRPC; Landfall connects to it by base URL, the same way it connects
          to Prometheus or Loki, and from then on treats it like every other source.
        </p>

        <h2 id="what-it-is">What a remote source is</h2>
        <p>
          Every bundled source (Datadog, CloudWatch, Prometheus, Loki, and the rest) is a package
          Landfall ships. A remote source is the same contract turned inside out: instead of
          Landfall holding the vendor client, <strong>you</strong> run a small service that answers
          seven calls, and Landfall asks it what it can do. Landfall never needs a code change to
          reach a system it has never heard of; the service's own capabilities listing is what the
          investigator reads.
        </p>
        <p>
          The protocol is deliberately small: a capabilities listing, a health check, a raw invoke
          for any operation the service advertises, and canonical list-and-range calls for metrics
          and for logs. The full wire contract, the reference server, and the conformance suite are
          on the <a href="/reference/source-sdk">Source SDK reference</a>; the design behind it is
          on <a href="/architecture/data-sources">Data sources architecture</a>.
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your service</div>
            <div className="fn">HTTP or gRPC, any language</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Settings → Integrations → Remote source</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Beacon and joining agents</div>
            <div className="fn">discover, query, chart</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A service implementing the Source Protocol, reachable <em>from</em> Landfall. A service
            inside your private network is typically not reachable from a hosted Landfall the way a
            public API is, the same limitation documented for Prometheus and Loki.
          </li>
          <li>
            Either a <strong>bearer token</strong> the service will accept, or, for mutual TLS, a
            client certificate and key the service trusts. One credential per connection.
          </li>
          <li>
            An admin on your Landfall organization, to save the connection under{' '}
            <span className="mono">Settings → Integrations</span>.
          </li>
        </ul>
        <p>
          Nothing to try yet? Start with the reference server that ships with the SDK. It serves a
          fake metrics and logs store over both transports and accepts the token{' '}
          <span className="mono">dev-token</span>:
        </p>
        <CodeBlock title="Terminal">
          {`node dist/libs/signals/protocol/reference-server.js --http 8787 --grpc 8788`}
        </CodeBlock>
        <p>
          Confirm it answers before connecting Landfall to it. A working service returns its
          capabilities listing, the same document Landfall will read on Test connection:
        </p>
        <CodeBlock title="Terminal">
          {`curl -s -H "Authorization: Bearer dev-token" http://localhost:8787/v1/capabilities`}
        </CodeBlock>

        <h2 id="connect">Connecting a remote source</h2>
        <ol className="steps">
          <li>
            <h3>Settings → Integrations → Remote source</h3>
            <p>
              Enter the service's base URL (the origin only; Landfall appends{' '}
              <span className="mono">/v1/…</span> itself), choose the transport the service speaks
              (HTTP or gRPC), and supply the credential: a bearer token, or a client certificate
              and key for mutual TLS. Give the connection a label if you plan to connect more than
              one service; the label is what the investigator sees.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Remote source</div>
                </div>
                <img
                  src="/images/remote-source/connect-panel.jpg"
                  alt="Landfall's Remote source integration panel: a Base URL field, a Transport selector with HTTP and gRPC, a Bearer token field, optional Client certificate and Client key fields for mutual TLS, a Label field, and a Test connection button."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls the service's <span className="mono">/v1/health</span> and then{' '}
              <span className="mono">/v1/capabilities</span> with the credential you supplied,
              before saving anything. A service that cannot be reached, rejects the credential,
              reports <span className="mono">ok: false</span>, or announces a protocol version
              Landfall does not speak is refused outright rather than stored as "configured but
              unverified." On success the panel shows what the service declared: its name, its
              kinds (metrics, logs, or both) and every operation it advertises.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Remote source</div>
                </div>
                <img
                  src="/images/remote-source/test-connection-ok.jpg"
                  alt="Landfall's Remote source integration panel showing a green connected status and the captured capabilities: the service name, the kinds metrics and logs, and a list of advertised operations with their kinds."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              The connection now shows Configured alongside your organization's other connectors.
              The capabilities captured at verification are stored with the connection and
              refreshed on every later health check, so a service that gains an operation is
              picked up the next time the connection is checked, and a query against an operation
              the service no longer lists is refused before any network call.
            </p>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Confirm the base URL is reachable FROM wherever Landfall runs, not only from your own laptop.</li>
            <li>A 401 or 403 (HTTP) or UNAUTHENTICATED / PERMISSION_DENIED (gRPC) means the service rejected the credential. Landfall reports it as "credentials rejected".</li>
            <li>The transport must match what the service actually serves. An HTTP service answered over gRPC, or the reverse, fails at the health call.</li>
            <li>A service that declares <span className="mono">kinds: ['metrics']</span> must implement both <span className="mono">metrics/list</span> and <span className="mono">metrics/range</span>; the conformance check at verification names the missing one.</li>
            <li>Run the <a href="/reference/source-sdk#conformance">conformance suite</a> against the service yourself; it reports the same violations the wizard does, with more detail.</li>
          </ul>
        </div>

        <h2 id="what-beacon-sees">What Beacon sees once it is connected</h2>
        <p>
          A connected remote source appears in the signal catalog under the source tag{' '}
          <span className="mono">remote</span>, with your connection's label, its kinds, and its
          own operations, each tagged with the kind of data it reads. The investigator's discovery
          tools reach it through the canonical calls (list what metrics exist, read a metric over
          the incident's window, list log streams, read log entries), so there is{' '}
          <strong>zero source-specific agent code</strong>: the same dynamic-discovery mechanism
          every bundled source uses (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>).
        </p>
        <p>
          Every read passes through the same guardrails as a bundled source: the incident-scoped
          grant, tenant scoping, connection resolution, the audit trail and the timeout budget. The
          provider's raw payload is returned verbatim in the standard result envelope; if the
          service also returns a shaped <span className="mono">series</span> or{' '}
          <span className="mono">entries</span> field, canvas widgets use that shape directly, and
          fall back to the raw payload when it is absent. A service that is unreachable or errors
          produces a partial result with the reason, never a silent empty.
        </p>
        <p>
          Agents that join the war room from a terminal or from the hosted manager connector see
          the same catalog through <span className="mono">get_signal_catalog</span> and read from
          it through <span className="mono">query_signals</span>, under their own grant.
        </p>

        <h2 id="triggering-heading">Opening an incident from your service</h2>
        <p>
          Connecting a remote source (above) lets the investigator read from it. Opening an
          incident automatically from the service's own alerting is a separate, independent
          capability with its own guide: see{' '}
          <a href="/triggering/remote-source">Triggering Integrations → Remote source</a>. The
          two are independent; most teams eventually set up both.
        </p>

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
                <td>The service's origin, reachable from Landfall, required. Trailing slashes are stripped; Landfall appends <span className="mono">/v1/…</span>.</td>
              </tr>
              <tr>
                <td>Transport</td>
                <td><span className="mono">http</span> or <span className="mono">grpc</span>, required. Both carry identical operations and fields.</td>
              </tr>
              <tr>
                <td>Bearer token</td>
                <td>Sent as <span className="mono">Authorization: Bearer</span> (HTTP) or as <span className="mono">authorization</span> metadata (gRPC). Stored through Landfall's secrets backend, never echoed.</td>
              </tr>
              <tr>
                <td>Client certificate and key</td>
                <td>Optional, for mutual TLS; presented by Landfall on every call. Stored as secrets.</td>
              </tr>
              <tr>
                <td>Label</td>
                <td>Optional; shown in the catalog next to the source tag <span className="mono">remote</span>. The service's self-reported name is used when blank.</td>
              </tr>
              <tr>
                <td>Verified at connect</td>
                <td><span className="mono">GET /v1/health</span> then <span className="mono">GET /v1/capabilities</span>; capabilities are stored on the connection and refreshed on every health check</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>Whatever the service advertises, each with a declared kind; plus the canonical <span className="mono">metrics/list</span>, <span className="mono">metrics/range</span>, <span className="mono">logs/streams</span>, <span className="mono">logs/range</span> for the kinds it declares</td>
              </tr>
              <tr>
                <td>Multiple services</td>
                <td>One connection per service; each connection stores its own capabilities and is listed separately in the catalog</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
