// 20260906-204144-data-source-sdk (FR-014, R10): the developer guide for protocol authors.
// The Zod schema in libs/signals/src/protocol/schema.ts is authoritative; this page is the
// human summary, kept in step with specs/20260906-204144-data-source-sdk/contracts/source-protocol.md.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function SourceSdkDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Reference</div>
        <h1>Source SDK</h1>
        <p className="lead">
          How to write a telemetry source Landfall can read from without a Landfall code change:
          implement the Landfall Source Protocol in any language, host it where Landfall can reach
          it, and connect it by URL. Most bundled sources are tested with the same conformance suite,
          so a service that passes it behaves inside the platform the way they do. The
          design is on <a href="/architecture/data-sources">Data sources architecture</a>; the
          admin-facing setup is on <a href="/integrations/remote-source">Remote source</a>.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>A service, in any language, that answers HTTP with JSON. gRPC is optional.</li>
          <li>
            An <span className="mono">https://</span> address Landfall can reach. The hosted app
            refuses a plain <span className="mono">http://</span> base URL by default.
          </li>
          <li>An admin on your Landfall organization, to connect the service under Integrations.</li>
          <li>
            Your organization&apos;s trigger ingest token, only if your service will open incidents
            (see <a href="#trigger-payload">Opening an incident from your service</a>).
          </li>
        </ul>

        <h2 id="protocol">Implementing the protocol</h2>
        <p>
          The protocol is version 1, defined once as a schema and rendered as an OpenAPI document
          for HTTP and a protobuf contract for gRPC. The two carry identical operations and fields.
          HTTP is the transport a service must implement; gRPC is offered from the same schema and
          the conformance suite covers both. This guide leads with HTTP.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>HTTP</th>
                <th>gRPC rpc</th>
                <th>Request</th>
                <th>Response</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">GET /v1/capabilities</td>
                <td className="mono">Capabilities</td>
                <td></td>
                <td><span className="mono">{'{ protocolVersion: "1", source, kinds[], operations: OperationDescriptor[] }'}</span></td>
              </tr>
              <tr>
                <td className="mono">GET /v1/health</td>
                <td className="mono">Health</td>
                <td></td>
                <td><span className="mono">{'{ ok: boolean, detail?: string }'}</span></td>
              </tr>
              <tr>
                <td className="mono">POST /v1/invoke</td>
                <td className="mono">Invoke</td>
                <td><span className="mono">{'{ operation, params, tenant }'}</span></td>
                <td><span className="mono">RawResult</span></td>
              </tr>
              <tr>
                <td className="mono">POST /v1/metrics/list</td>
                <td className="mono">MetricsList</td>
                <td><span className="mono">{'{ namespace?, match?, tenant }'}</span></td>
                <td><span className="mono">RawResult</span></td>
              </tr>
              <tr>
                <td className="mono">POST /v1/metrics/range</td>
                <td className="mono">MetricsRange</td>
                <td><span className="mono">{'{ expr, window, step?, tenant }'}</span></td>
                <td><span className="mono">RawResult</span> plus optional <span className="mono">series</span></td>
              </tr>
              <tr>
                <td className="mono">POST /v1/logs/streams</td>
                <td className="mono">LogsStreams</td>
                <td><span className="mono">{'{ prefix?, label?, tenant }'}</span></td>
                <td><span className="mono">RawResult</span></td>
              </tr>
              <tr>
                <td className="mono">POST /v1/logs/range</td>
                <td className="mono">LogsRange</td>
                <td><span className="mono">{'{ query, window, limit?, tenant }'}</span></td>
                <td><span className="mono">RawResult</span> plus optional <span className="mono">entries</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>Rules the suite enforces:</p>
        <ul>
          <li>
            <span className="mono">capabilities.operations</span> must list every operation{' '}
            <span className="mono">invoke</span> accepts. An unknown operation is{' '}
            <span className="mono">404</span> (HTTP) or <span className="mono">NOT_FOUND</span>{' '}
            (gRPC), which Landfall records as a partial result.
          </li>
          <li>
            A service that declares <span className="mono">kinds: ["metrics"]</span> must implement{' '}
            <span className="mono">metrics/list</span> and <span className="mono">metrics/range</span>;
            the same for <span className="mono">logs</span> with <span className="mono">logs/streams</span>{' '}
            and <span className="mono">logs/range</span>. A service may declare both kinds, or
            neither (invoke only).
          </li>
          <li>
            A response larger than 4 MiB comes back to Landfall as a partial result with{' '}
            <span className="mono">error: "response too large"</span>. Each call has 30 seconds,
            so answer within seconds, not minutes.
          </li>
          <li>
            <span className="mono">tenant</span> is an opaque per-connection reference Landfall
            sends on every call (<span className="mono">{'{ ref: string }'}</span>). It is never an
            organization id; use it to key any per-connection state you keep.
          </li>
        </ul>

        <h3 id="auth">Authentication</h3>
        <p>
          Every call carries the credential the admin supplied at connection time. On HTTP it is{' '}
          <span className="mono">Authorization: Bearer &lt;token&gt;</span>; on gRPC the same token
          arrives as <span className="mono">authorization</span> metadata. For mutual TLS, Landfall
          presents the client certificate stored on the connection and your service verifies it
          against the CA it trusts. A service must answer <span className="mono">401</span> or{' '}
          <span className="mono">403</span> (HTTP) or <span className="mono">UNAUTHENTICATED</span> /{' '}
          <span className="mono">PERMISSION_DENIED</span> (gRPC) for a bad credential; Landfall maps
          both to a partial result with <span className="mono">error: "credentials rejected"</span>{' '}
          and the connection shows failed until the credential is updated.
        </p>

        <h3 id="envelope">The response envelope</h3>
        <p>
          Every read returns one shape. The <span className="mono">raw</span> field is your
          provider's payload, verbatim; on gRPC it is a JSON string, because{' '}
          <span className="mono">google.protobuf.Struct</span> is lossy.
        </p>
        <CodeBlock title="RawResult">
          {`{
  "source": "acme-metrics",              // your own tag, echoed
  "operation": "metrics/range",
  "params": { "expr": "cpu", "window": { "fromMs": 1757181600000, "toMs": 1757185200000 } },
  "fetchedAt": "2026-09-06T18:00:00Z",   // RFC 3339
  "raw": { ... },                        // verbatim provider payload
  "partial": false,                      // true when the read is incomplete
  "error": null,                         // the reason, when partial
  "series": [ ... ],                     // optional shaped form, metrics
  "entries": [ ... ]                     // optional shaped form, logs
}`}
        </CodeBlock>
        <p>
          Two supporting shapes describe what you advertise. Every operation declares one kind and,
          when it takes a time range, a window declaration that tells Landfall how you name and
          encode the range parameters.
        </p>
        <CodeBlock title="OperationDescriptor and WindowSpec">
          {`OperationDescriptor: {
  operation: string,                 // your own name for it
  description: string,
  params: { [name]: string },        // parameter hints, for the agent
  kind: "metrics" | "logs" | "changes" | "chat",
  canonical?: "list" | "range" | "streams",   // which canonical call this backs
  window?: WindowSpec
}
WindowSpec: {
  start: string, end: string, step?: string,  // your parameter names
  format: "date" | "iso" | "epoch-s" | "epoch-ms" | "epoch-ns" | "grafana",
  stepFormat?: string, minStepSeconds?: number
}
WindowBounds: { fromMs: integer, toMs: integer }   // what Landfall sends on canonical calls`}
        </CodeBlock>

        <h3 id="shapes">Optional series and entries</h3>
        <p>
          A canvas chart, the incident watcher and the live-metrics poller need series; a log
          widget needs entries. If your service can produce them cheaply, return them beside the
          raw payload and Landfall uses them directly. If you leave them out, or return an empty
          array, Landfall falls back to the raw payload and the read is not an error. Points and
          entries must be sorted ascending by time, times are ISO 8601, and values are finite
          numbers; the suite checks this on fixtures.
        </p>
        <CodeBlock title="RawSeries and LogEntry">
          {`RawSeries: { label: string, unit?: string, points: [{ t: string, v: number }] }
LogEntry:  { t: string, line: string, labels?: { [name]: string }, stream?: string }`}
        </CodeBlock>

        <h2 id="connect">Connecting your service</h2>
        <p>
          An admin opens <span className="mono">Integrations</span> in the left menu and picks{' '}
          <span className="mono">Remote source</span> under Context sources. Enter the{' '}
          <span className="mono">Base URL</span>, choose the <span className="mono">Transport</span>{' '}
          and paste the <span className="mono">Bearer token</span>. For mutual TLS, also paste the{' '}
          <span className="mono">Client certificate</span> and <span className="mono">Client key</span>{' '}
          as PEM. The full steps are on <a href="/integrations/remote-source">Remote source</a>.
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
            A service at https://signals.example.com over HTTP with a bearer token. The token in
            this picture is masked. The certificate fields stay empty unless the service uses mutual
            TLS.
          </figcaption>
        </figure>
        <p>
          <span className="mono">Test connection</span> calls <span className="mono">/v1/health</span>,
          then <span className="mono">/v1/capabilities</span>, over the transport you chose, and
          refuses a protocol major version other than 1. It does not run the conformance suite. On
          success it reports the source name, the transport, the kinds and the number of operations.{' '}
          <span className="mono">Save integration</span> stores the connection.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Local Landfall · Integrations · Remote source</div>
            </div>
            <img
              src="/images/remote-source/test-connection-ok.jpg"
              alt="The Remote source panel after Test connection: Base URL http://127.0.0.1:8797, Transport http, a masked Bearer token, empty Client certificate and Client key fields, a green connected mark, and the line acme-signals reachable over http (metrics, logs, 4 operations)."
              loading="lazy"
            />
          </div>
          <figcaption>
            A passing Test connection: acme-signals is reachable over http, with metrics and logs
            and 4 operations. This was a local test setup. The Landfall stack and the service ran on
            the same machine, which is why the base URL is http://127.0.0.1:8797 rather than an
            https:// address.
          </figcaption>
        </figure>

        <h2 id="reference-server">Running the reference server</h2>
        <p>
          This section and the next need a checkout of the Landfall monorepo, which is private. They
          are how Landfall&apos;s own team runs the reference server and the suite. If you are
          building a service outside Landfall, read them as the definition of what the suite checks.
        </p>
        <p>
          The SDK ships a reference implementation over both transports, backed by a
          deterministic fake metrics and logs store. It is the documented example for protocol
          authors and the fixture the conformance suite runs against. It listens on{' '}
          <span className="mono">127.0.0.1</span>, takes its ports from{' '}
          <span className="mono">HTTP_PORT</span> and <span className="mono">GRPC_PORT</span>, and
          accepts the bearer token <span className="mono">dev-token</span> unless{' '}
          <span className="mono">SOURCE_TOKEN</span> sets another.
        </p>
        <CodeBlock title="Terminal">
          {`HTTP_PORT=8787 GRPC_PORT=8788 pnpm exec ts-node --project libs/signals/tsconfig.spec.json \\
  --transpile-only libs/signals/src/protocol/reference-server.ts

curl -s -H "Authorization: Bearer dev-token" http://127.0.0.1:8787/v1/health
curl -s -H "Authorization: Bearer dev-token" http://127.0.0.1:8787/v1/capabilities
curl -s -X POST -H "Authorization: Bearer dev-token" -H "Content-Type: application/json" \\
  http://127.0.0.1:8787/v1/metrics/range \\
  -d '{"expr":"cpu","window":{"fromMs":1757181600000,"toMs":1757185200000},"tenant":{"ref":"local"}}'`}
        </CodeBlock>
        <p>
          The server prints the address of each transport when it is up, and{' '}
          <span className="mono">/v1/health</span> answers{' '}
          <span className="mono">{'{"ok":true,"detail":"fake reference server"}'}</span>. On a local
          Landfall stack, connect it from <span className="mono">Integrations · Remote source</span>{' '}
          with base URL <span className="mono">http://127.0.0.1:8787</span>, transport{' '}
          <span className="mono">http</span> and token <span className="mono">dev-token</span>. The
          source of the reference server (
          <span className="mono">libs/signals/src/protocol/reference-server.ts</span>) is the
          shortest complete example of every endpoint.
        </p>

        <h2 id="conformance">Running the conformance suite against your service</h2>
        <p>
          The suite is the contract. It runs against any source, bundled or remote, and reports a
          named violation rather than a vague failure. It is a Jest helper,{' '}
          <span className="mono">sourceConformance(name, factory, fixtures)</span>, that produces a
          full <span className="mono">describe</span> block; most bundled plugins run it, and the
          remote plugin runs it against the reference server. To run it against a service, add
          one spec under <span className="mono">libs/signals/test/</span> that reads the
          service&apos;s capabilities and builds the remote plugin from them:
        </p>
        <CodeBlock title="libs/signals/test/my-service.conformance.spec.ts">
          {`import { sourceConformance } from '../src/testing/conformance';
import { RemoteSourcePlugin, probeRemoteSource } from '../src/plugins/remote/remote.plugin';

const connection = {
  baseUrl: process.env.SOURCE_URL ?? 'http://127.0.0.1:8787',
  transport: 'http' as const,
  bearerToken: process.env.SOURCE_TOKEN ?? 'dev-token',
  insecure: true, // allows a plain http:// address; drop it for https://
};

sourceConformance(
  'my-service',
  async () => {
    const { capabilities } = await probeRemoteSource(connection);
    return new RemoteSourcePlugin({ ...connection, capabilities });
  },
  { invoke: {} },
);`}
        </CodeBlock>
        <CodeBlock title="Terminal">
          {`SOURCE_URL=http://127.0.0.1:8787 SOURCE_TOKEN=dev-token \\
  pnpm exec jest --config libs/signals/jest.config.ts my-service.conformance`}
        </CodeBlock>
        <p>
          The last argument is a fixtures object. With <span className="mono">{'{ invoke: {} }'}</span>{' '}
          every operation is called with empty parameters. Add a recorded call per operation under{' '}
          <span className="mono">invoke</span>, recorded payloads as{' '}
          <span className="mono">metricsRaw</span> and <span className="mono">logsRaw</span>, and an{' '}
          <span className="mono">adapter</span> to switch on the checks that need them. The suite
          checks that:
        </p>
        <ul>
          <li>the service advertises at least one operation, each with a unique name and a valid kind;</li>
          <li>a canonical marker appears only on a kind the service implements;</li>
          <li>every windowed operation names its window parameters;</li>
          <li>
            every advertised operation with a fixture answers it with an envelope that echoes the
            call; one without a fixture is called with empty parameters and may fail, but only with
            an error;
          </li>
          <li>an unknown operation fails with an error, never a healthy-looking result;</li>
          <li>
            each declared kind is wired, and with a recorded payload its{' '}
            <span className="mono">series</span> or <span className="mono">entries</span> have ISO
            8601 times in ascending order;
          </li>
          <li>with an adapter, an empty configuration is refused.</li>
        </ul>

        <h2 id="trigger-payload">Opening an incident from your service</h2>
        <p>
          The protocol defines a trigger payload your service posts to the organization's ingest
          door, <span className="mono">POST /triggers</span>, with the organization's ingest token.
          Each remote connection has its own trigger identity, and the same dedup and recovery
          handling as every other automated trigger. The step-by-step guide, field table and
          refusal cases are on{' '}
          <a href="/triggering/remote-source">Triggering integrations · Remote source</a>.
        </p>
        <CodeBlock title="SourceTriggerPayload">
          {`{
  "landfallSource": "remote",            // required; how Landfall recognizes the shape
  "connectionId": "acme-metrics",        // required; the remote connection this alert belongs to
  "title": "checkout p99 > 2s",          // required
  "severity": "sev2",                    // required: sev1 | sev2 | sev3 | sev4
  "occurredAt": "2026-09-06T18:00:00Z",
  "entityHints": ["service:checkout"],
  "dedupKey": "checkout-p99-2026-09-06", // stable per alert; a recovery reuses it
  "summary": "...",
  "url": "https://...",
  "kind": "trigger",                     // or "recovery"
  "links": [{ "label": "...", "url": "https://...", "kind": "link" }] // optional, up to 10; kind: runbook | dashboard | alert | link
}`}
        </CodeBlock>

        <h2 id="versioning">Versioning</h2>
        <p>
          <span className="mono">protocolVersion</span> is a string your capabilities listing
          reports. Version 1 is additive-only: fields and operations may be added, never removed
          or renamed, so a service written against today's contract keeps working. A service
          reporting a major version Landfall does not speak is refused at Test connection with a
          clear message rather than connected and broken. The OpenAPI document and the protobuf
          contract are generated from the one schema and checked into the monorepo (
          <span className="mono">libs/signals/protocol/source-protocol.openapi.yaml</span> and{' '}
          <span className="mono">libs/signals/proto/source.proto</span>); a test fails the build
          if either drifts from the schema.
        </p>

        <h2 id="not-here-yet">What is not here yet</h2>
        <ul>
          <li>
            The OpenAPI document, the protobuf contract, the reference server and the conformance
            suite live in the private monorepo. None of them is published for outside developers
            yet, so this page is the public description of the protocol.
          </li>
          <li>
            Submitting a package to the marketplace. Some transports cannot be hosted sensibly (a
            vendor SDK that must run in-process); those are built as packages, by Landfall now and,
            later, by screened third parties. The marketplace&apos;s data model is designed for that
            path so it can be added without changing what an admin sees: submission of a package in
            the same shape as a bundled source, an isolated build, the conformance suite plus a
            security screen, signing, and a package index bundled into a release image. None of that
            path exists yet, and this is a design note, not a promise of timing. Until it does,
            write a service.
          </li>
        </ul>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Protocol version</th>
                <td className="mono">1</td>
              </tr>
              <tr>
                <th>Transports</th>
                <td>HTTP (required, JSON) and gRPC (optional, same schema, <span className="mono">raw</span> as a JSON string)</td>
              </tr>
              <tr>
                <th>Auth</th>
                <td>Bearer token, or mutual TLS with a client certificate Landfall presents</td>
              </tr>
              <tr>
                <th>Connect from</th>
                <td>Integrations · Context sources · Remote source (admin)</td>
              </tr>
              <tr>
                <th>Test connection</th>
                <td>
                  <span className="mono">/v1/health</span>, then <span className="mono">/v1/capabilities</span>; protocol major 1 only
                </td>
              </tr>
              <tr>
                <th>Size and time budget</th>
                <td>4 MiB per response; 30 seconds per call</td>
              </tr>
              <tr>
                <th>Schema</th>
                <td className="mono">libs/signals/src/protocol/schema.ts</td>
              </tr>
              <tr>
                <th>OpenAPI</th>
                <td className="mono">libs/signals/protocol/source-protocol.openapi.yaml</td>
              </tr>
              <tr>
                <th>Protobuf</th>
                <td className="mono">libs/signals/proto/source.proto</td>
              </tr>
              <tr>
                <th>Reference server</th>
                <td className="mono">libs/signals/src/protocol/reference-server.ts</td>
              </tr>
              <tr>
                <th>Conformance suite</th>
                <td className="mono">libs/signals/src/testing/conformance.ts</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
