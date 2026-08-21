import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function OtelPrometheusDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Telemetry</div>
        <h1>OpenTelemetry Collector &amp; Prometheus</h1>
        <p className="lead">
          This page is two things at once, and it says up front which is which. Landfall's own
          dev environment runs a self-hosted OpenTelemetry Collector and Prometheus to observe{' '}
          <em>itself</em> — that pipeline is described below so an operator can reason about where
          the platform's own metrics come from. Separately, <strong>your own</strong> Prometheus
          (self-hosted or otherwise) can be connected as a queryable source the investigator agent
          reads from during an incident, the same way it reads Datadog or Coralogix. The two are
          independent: you do not need to run anything like Landfall's own pipeline to connect
          your Prometheus, and Landfall's own pipeline is not itself "an integration" you configure.
        </p>

        <h2 id="architecture">How Landfall's own pipeline works</h2>
        <p>
          core-api already builds a full OpenTelemetry span tree on every request via the
          OpenTelemetry SDK. Two independent paths turn that (and new metrics) into something
          queryable:
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">core-api</div>
            <div className="fn">OTel SDK</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">OTel Collector</div>
            <div className="fn">OTLP :4318, spanmetrics</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Prometheus</div>
            <div className="fn">scrapes :8889</div>
          </div>
        </div>
        <p>
          The second, independent path: core-api's OpenTelemetry SDK also runs its own{' '}
          <span className="mono">PrometheusExporter</span> directly, on its <strong>own</strong>{' '}
          HTTP server (<span className="mono">:9464</span> by default) — not a route on core-api's
          normal <span className="mono">:3001</span> port, and not behind Caddy. Prometheus scrapes
          this endpoint too, as a second, independent job.
        </p>
        <ul>
          <li>
            <strong>Traces</strong> reach the Collector over OTLP and are consumed by its{' '}
            <span className="mono">spanmetrics</span> connector, which derives RED (Rate/Errors/
            Duration) metrics — <span className="mono">traces_spanmetrics_calls_total</span> and{' '}
            <span className="mono">traces_spanmetrics_duration_milliseconds_*</span>, keyed by
            HTTP method, route, and status code. On this deployment, <strong>that is the only way
            trace data survives</strong>: no trace store (Tempo or otherwise) runs in AWS, so an
            individual span is not queryable there — only the metrics derived from it.
          </li>
          <li>
            <strong>Metrics</strong> reach Prometheus two ways: via the Collector (OTLP push, then
            the Collector's own Prometheus exporter on <span className="mono">:8889</span>), and
            directly from core-api's own exporter on <span className="mono">:9464</span>. Both are
            real, independent scrape jobs — losing one does not mean losing the other.
          </li>
        </ul>
        <p>
          Both the Collector and Prometheus are reachable only from other containers on the same
          host — neither publishes a port, and neither has a Caddy route. The instance's own
          security group happens to allow inbound 80/443 from anywhere, so the ONLY thing standing
          between these two services and the public internet is that absence: no port mapping, no
          reverse-proxy route. Two small, easy-to-miss lines, which is exactly why this page says so
          explicitly.
        </p>

        <h2 id="local-dev">Running it locally</h2>
        <p>
          The whole stack (Collector, Prometheus, Alertmanager, plus Tempo and Grafana for local-
          only trace/dashboard exploration) already exists in{' '}
          <span className="mono">deploy/docker/docker-compose.yml</span>, behind the{' '}
          <span className="mono">observability</span> compose profile. <span className="mono">pnpm dev:up</span>{' '}
          does not start it — five extra containers on every contributor's machine for a stack most
          feature work never touches was not worth making the default. Start it explicitly:
        </p>
        <CodeBlock title="Terminal">
          {`docker compose -f deploy/docker/docker-compose.yml --profile observability up -d
pnpm nx serve core-api  # with OTEL_TRACES_EXPORTER=otlp, OTEL_METRICS_EXPORTER=otlp,prometheus`}
        </CodeBlock>
        <p>
          Confirm the direct exporter with <span className="mono">curl localhost:9464/metrics</span>{' '}
          — not <span className="mono">:3001/metrics</span>. Prometheus's own UI is at{' '}
          <span className="mono">http://localhost:9090</span>; every scrape target (
          <span className="mono">core-api</span>, <span className="mono">otel-collector</span>,{' '}
          <span className="mono">otel-collector-internal</span>, <span className="mono">prometheus</span>
          ) should show <span className="mono">up == 1</span>.
        </p>

        <h2 id="connect">Connecting a Prometheus as a queryable source</h2>
        <p className="lead">
          Whether it's Landfall's own dev-environment Prometheus or your own separately-run
          instance, an organization connects it the same way every other telemetry source is
          connected: through the integrations wizard. Once connected, the investigator agent can
          query it during an incident with <strong>zero source-specific agent code</strong> — the
          same dynamic-discovery mechanism every other source uses (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>).
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Prometheus</div>
            <div className="fn">Base URL (+ optional auth)</div>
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
            A Prometheus server reachable FROM Landfall — a real constraint worth stating plainly.
            For this deployment's own dogfooding, that is the compose-internal{' '}
            <span className="mono">http://prometheus:9090</span>, reachable only because core-api
            runs on the same host. A customer's own Prometheus, running inside their own network,
            is typically <em>not</em> reachable from a hosted Landfall the way a public SaaS API
            (Datadog, Coralogix, Sentry) is — this is a genuine limitation of Prometheus as a
            customer-facing source, not an oversight, and it's why this integration is documented
            here rather than promised as turnkey for every deployment topology.
          </li>
          <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
        </ul>

        <ol className="steps">
          <li>
            <h3>Settings → Integrations → Prometheus</h3>
            <p>
              Enter your Prometheus server's base URL. If it sits behind auth, add either a bearer
              token or a basic-auth username/password — leave both blank for an unauthenticated
              instance (the common case for a self-hosted Prometheus already inside a private
              network).
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Prometheus</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">
                    Landfall's Prometheus integration panel: a Base URL field, optional Bearer
                    token field, optional basic-auth username/password fields, and a Test
                    connection button.
                  </span>
                </div>
              </div>
              <figcaption>Screenshot pending: see this guide's tracked follow-up.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls your Prometheus's own{' '}
              <span className="mono">/api/v1/status/buildinfo</span> endpoint before saving
              anything — a cheap, read-only call that exists purely to answer "is this actually a
              reachable Prometheus." A server that can't be reached, or that rejects the supplied
              credentials, is refused outright rather than stored as "configured but unverified."
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Prometheus</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">
                    Landfall's Prometheus integration panel showing a green connected status and
                    the message "Prometheus reachable at &lt;base URL&gt;".
                  </span>
                </div>
              </div>
              <figcaption>Screenshot pending: see this guide's tracked follow-up.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>Prometheus now shows Configured alongside your organization's other connectors, and appears in the capability listing an incident's investigator (human or Beacon) can query against.</p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">Landfall's Integrations list showing the Prometheus tile with a green Configured status.</span>
                </div>
              </div>
              <figcaption>Screenshot pending: see this guide's tracked follow-up.</figcaption>
            </figure>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Confirm the base URL is reachable FROM wherever core-api runs, not just from your own browser/laptop — the two are frequently on different networks.</li>
            <li>If your Prometheus requires auth, confirm you've set exactly one of bearer token OR basic auth; a bearer token takes precedence when both are present.</li>
            <li>The base URL should be the origin only (e.g. <span className="mono">http://prometheus.internal:9090</span>) — Landfall appends <span className="mono">/api/v1/…</span> itself.</li>
          </ul>
        </div>

        <h2 id="triggering-heading">Alerting → incidents</h2>
        <p>
          Connecting Prometheus (above) lets the investigator agent read your metrics during an
          investigation. Opening an incident automatically the moment a Prometheus alerting rule
          fires is a separate, independent capability — Prometheus's own Alertmanager, not
          Prometheus itself, is what calls Landfall. See{' '}
          <a href="/triggering/alertmanager">Triggering Integrations → Alertmanager</a> for that
          setup. The two are independent; most teams eventually set up both.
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
                <td>Your Prometheus server's origin, reachable from Landfall — required</td>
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
                  <span className="mono">listMetrics</span> (discover what metric names exist —{' '}
                  <span className="mono">/api/v1/label/__name__/values</span>),{' '}
                  <span className="mono">instantQuery</span> (<span className="mono">/api/v1/query</span>),{' '}
                  <span className="mono">rangeQuery</span> (<span className="mono">/api/v1/query_range</span>,
                  for correlating a metric against an incident's time window),{' '}
                  <span className="mono">listAlerts</span> (<span className="mono">/api/v1/alerts</span>)
                </td>
              </tr>
              <tr>
                <td>core-api's own direct metrics endpoint</td>
                <td className="mono">&lt;core-api host&gt;:9464/metrics (not :3001)</td>
              </tr>
              <tr>
                <td>Collector's republished endpoint</td>
                <td className="mono">otel-collector:8889/metrics</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
