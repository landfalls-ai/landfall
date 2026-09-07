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
        <div className="eyebrow">Reference · Source SDK</div>
        <h1>Source SDK</h1>
        <p className="lead">
          How to write a telemetry source Landfall can read from without a Landfall code change:
          implement the Landfall Source Protocol in any language, host it, run the conformance
          suite against it, and connect it by URL. The same suite is what every bundled source
          passes, so a service that passes it behaves inside the platform exactly as a bundled one
          does. The design is on <a href="/architecture/data-sources">Data sources architecture</a>;
          the admin-facing setup is on <a href="/integrations/remote-source">Remote source</a>.
        </p>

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
            Responses larger than 4 MiB are truncated by Landfall into a partial result with{' '}
            <span className="mono">error: "response too large"</span>; reads follow the same
            timeout budget as bundled sources, so answer within seconds, not minutes.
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
          encode the range parameters:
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

        <h2 id="reference-server">Running the reference server</h2>
        <p>
          The SDK ships a reference implementation over both transports, backed by a
          deterministic fake metrics and logs store. It is the documented example for protocol
          authors, the fixture the conformance suite runs against in the monorepo, and the quickest
          way to see a remote source in the catalog. It accepts the bearer token{' '}
          <span className="mono">dev-token</span>.
        </p>
        <CodeBlock title="Terminal">
          {`node dist/libs/signals/protocol/reference-server.js --http 8787 --grpc 8788

curl -s -H "Authorization: Bearer dev-token" http://localhost:8787/v1/health
curl -s -H "Authorization: Bearer dev-token" http://localhost:8787/v1/capabilities
curl -s -X POST -H "Authorization: Bearer dev-token" -H "Content-Type: application/json" \\
  http://localhost:8787/v1/metrics/range \\
  -d '{"expr":"cpu","window":{"fromMs":1757181600000,"toMs":1757185200000},"tenant":{"ref":"local"}}'`}
        </CodeBlock>
        <p>
          Then connect it from <span className="mono">Settings → Integrations → Remote source</span>{' '}
          with base URL <span className="mono">http://localhost:8787</span>, transport HTTP and
          token <span className="mono">dev-token</span>, following{' '}
          <a href="/integrations/remote-source">Remote source</a>. The source of the reference
          server (<span className="mono">libs/signals/src/protocol/reference-server.ts</span>) is
          the shortest complete example of every endpoint.
        </p>

        <h2 id="conformance">Running the conformance suite against your service</h2>
        <p>
          The suite is the contract. It runs against any source, bundled or remote, and reports a
          named violation rather than a vague failure. It is a Jest helper,{' '}
          <span className="mono">sourceConformance(name, factory, fixtures)</span>, that produces a
          full <span className="mono">describe</span> block; the bundled plugins each run it, and
          the remote plugin runs it against the reference server. To run it against your own
          service, write one spec in a checkout of the monorepo that builds the remote plugin's
          client at your base URL:
        </p>
        <CodeBlock title="libs/signals/test/my-service.conformance.spec.ts">
          {`import { sourceConformance } from '../src/testing/conformance';
import { RemoteSourcePlugin } from '../src/plugins/remote/remote.plugin';

sourceConformance(
  'my-service',
  () => RemoteSourcePlugin.connect({
    baseUrl: process.env.SOURCE_URL ?? 'http://localhost:8787',
    transport: 'http',
    bearerToken: process.env.SOURCE_TOKEN ?? 'dev-token',
  }),
  { metricsExpr: 'cpu', logsQuery: '{app="checkout"}' },
);`}
        </CodeBlock>
        <CodeBlock title="Terminal">
          {`SOURCE_URL=http://localhost:8787 SOURCE_TOKEN=dev-token \\
  pnpm nx test signals --testFile my-service.conformance`}
        </CodeBlock>
        <p>It checks that:</p>
        <ul>
          <li>every advertised operation invokes, or fails with a typed error;</li>
          <li>an operation that is not advertised fails;</li>
          <li>every windowed operation declares an applicable window;</li>
          <li>each declared kind's canonical operations are wired and answer;</li>
          <li>
            <span className="mono">series</span> and <span className="mono">entries</span>, when
            returned, are well ordered and well typed on fixture reads;
          </li>
          <li>the health check fails closed: an empty or wrong credential is refused, never accepted by default.</li>
        </ul>
        <p>
          The integrations wizard runs the same checks at Test connection before marking a remote
          source connected, so passing the suite locally means the connection will verify.
        </p>

        <h2 id="trigger-payload">Opening an incident from your service</h2>
        <p>
          The protocol defines a trigger payload your service posts to the organization's ingest
          door, <span className="mono">POST /triggers</span>, with the organization's ingest token.
          Each remote connection has its own trigger identity, and the same dedup and recovery
          handling as every other automated trigger. The step-by-step guide, field table and
          refusal cases are on{' '}
          <a href="/triggering/remote-source">Triggering Integrations → Remote source</a>.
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
  "kind": "trigger"                      // or "recovery"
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

        <h2 id="marketplace-later">Later: submitting a package to the marketplace</h2>
        <p>
          Hosting a service is the path for anyone outside Landfall today. Some transports cannot
          be hosted sensibly (a vendor SDK that must run in-process); those are built as packages,
          by Landfall now and, later, by screened third parties. The marketplace's data model is
          designed for that path so it can be added without changing what an admin sees:
          submission of a package in the same shape as a bundled source, an isolated build, the
          conformance suite plus a security screen, signing, and a package index bundled into a
          release image. None of that path exists yet, and this section is a design note, not a
          promise of timing. Until it does, write a service.
        </p>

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
              <tr>
                <th>Size and time budget</th>
                <td>4 MiB per response; the bundled-source timeout budget</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
