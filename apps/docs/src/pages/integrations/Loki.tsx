import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function LokiDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Telemetry</div>
        <h1>Loki</h1>
        <p className="lead">
          Like <a href="/integrations/otel-prometheus">OpenTelemetry Collector &amp; Prometheus</a>
          , this page is two things at once. Landfall's own dev environment runs a self-hosted
          Grafana Loki to make core-api's own log lines queryable — that pipeline is described
          below. Separately, <strong>your own</strong> Loki (self-hosted or otherwise) can be
          connected as a source the investigator agent reads from during an incident, the same way
          it reads Datadog, Coralogix, or Prometheus. The two are independent: you do not need to
          run anything like Landfall's own pipeline to connect your Loki.
        </p>

        <h2 id="why">Why logs, not just metrics</h2>
        <p>
          A metric can show <em>that</em> something broke; the log line is frequently what shows{' '}
          <em>why</em> — a stack trace, a specific error message, a request id. core-api's
          structured logs previously reached only CloudWatch, which the investigator agent could
          not reach the same way it reaches every other connected source. Loki closes that gap.
        </p>

        <h2 id="architecture">How Landfall's own pipeline works</h2>
        <p>
          core-api's logging is completely unchanged by this — it still writes to CloudWatch via
          the <span className="mono">awslogs</span> Docker logging driver, exactly as before.
          <strong> Promtail</strong> ships a copy into Loki using Docker's own "dual logging" local
          cache (the same mechanism <span className="mono">docker logs</span> uses), reading via
          Docker Engine API service discovery rather than tailing a log file — there is no log file
          to tail under the <span className="mono">awslogs</span> driver.
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">core-api</div>
            <div className="fn">awslogs driver → CloudWatch</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Promtail</div>
            <div className="fn">Docker Engine API discovery</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Loki</div>
            <div className="fn">24h retention, queryable by label + LogQL</div>
          </div>
        </div>
        <p>
          Both Loki and Promtail are reachable only from other containers on the same host —
          neither publishes a port, and neither has a Caddy route, the identical isolation posture
          already described on the OpenTelemetry Collector &amp; Prometheus page.
        </p>

        <h2 id="local-dev">Running it locally</h2>
        <p>
          Loki and Promtail join the same <span className="mono">observability</span> compose
          profile the Collector/Prometheus/Alertmanager/Tempo/Grafana already run behind:
        </p>
        <CodeBlock title="Terminal">
          {`docker compose -f deploy/docker/docker-compose.yml --profile observability up -d`}
        </CodeBlock>
        <p>
          One real local-dev limitation worth stating plainly rather than discovering later:
          core-api runs on the <strong>host</strong> locally (<span className="mono">pnpm nx serve core-api</span>),
          not as a compose service — Docker service discovery only ever sees containers, and there
          is no logs-equivalent of the <span className="mono">host.docker.internal</span> mapping
          Prometheus's own local scrape job uses for metrics. Promtail will discover every other
          local container's logs, but not core-api's own, locally. This is a real, understood gap:
          the AWS deployment (where core-api <em>is</em> a container) is where this mechanism's
          actual value lives; local dev proves the mechanism runs and ingests real container logs,
          just not core-api's own.
        </p>
        <p>
          Confirm Promtail discovered a container:{' '}
          <span className="mono">curl 'http://localhost:3100/loki/api/v1/label/container/values'</span>.
        </p>

        <h2 id="connect">Connecting a Loki as a queryable source</h2>
        <p className="lead">
          Whether it's Landfall's own dev-environment Loki or your own separately-run instance, an
          organization connects it the same way every other telemetry source is connected: through
          the integrations wizard. Once connected, the investigator agent can query it during an
          incident with <strong>zero source-specific agent code</strong> — the same dynamic-
          discovery mechanism every other source uses (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>).
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Loki</div>
            <div className="fn">Base URL + optional tenant id/auth</div>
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
            A Loki server reachable FROM Landfall — the same genuine limitation already documented
            for Prometheus. For this deployment's own dogfooding, that is the compose-internal{' '}
            <span className="mono">http://loki:3100</span>, reachable only because core-api runs on
            the same host.
          </li>
          <li>
            If your Loki runs multi-tenant (the common case for a customer-run or Grafana Cloud
            Loki — Loki's own default), its <strong>tenant id</strong>, sent as{' '}
            <span className="mono">X-Scope-OrgID</span> on every request. Landfall's own instance
            runs with <span className="mono">auth_enabled: false</span> and needs none.
          </li>
          <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
        </ul>

        <ol className="steps">
          <li>
            <h3>Settings → Integrations → Loki</h3>
            <p>
              Enter your Loki server's base URL. If it's multi-tenant, add the tenant id. If it
              sits behind auth, add either a bearer token or a basic-auth username/password — leave
              all three blank for an unauthenticated, single-tenant instance.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Loki</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">
                    Landfall's Loki integration panel: a Base URL field, optional Tenant ID field,
                    optional Bearer token field, optional basic-auth username/password fields, and
                    a Test connection button.
                  </span>
                </div>
              </div>
              <figcaption>Screenshot pending: captured during the live-AWS execution pass.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls your Loki's own <span className="mono">/loki/api/v1/labels</span>{' '}
              endpoint before saving anything — deliberately <strong>not</strong>{' '}
              <span className="mono">/ready</span>, which answers before Loki checks tenancy or
              auth at all. A Loki that can't be reached, or that rejects the supplied tenant id or
              credentials, is refused outright rather than stored as "configured but unverified."
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Loki</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">
                    Landfall's Loki integration panel showing a green connected status and the
                    message Loki reachable at http://loki:3100.
                  </span>
                </div>
              </div>
              <figcaption>Screenshot pending: captured during the live-AWS execution pass.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>Loki now shows Configured alongside your organization's other connectors, and appears in the capability listing an incident's investigator (human or Beacon) can query against.</p>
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
                  <span className="label">
                    Landfall's Integrations list showing the Loki tile with a green Configured
                    status alongside Prometheus, Datadog, and Coralogix.
                  </span>
                </div>
              </div>
              <figcaption>Screenshot pending: captured during the live-AWS execution pass.</figcaption>
            </figure>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Confirm the base URL is reachable FROM wherever core-api runs, not just from your own browser/laptop — the two are frequently on different networks.</li>
            <li>A 401/403 usually means a missing or wrong tenant id — most self-hosted and every Grafana Cloud Loki run multi-tenant by default.</li>
            <li>If your Loki requires auth, confirm you've set exactly one of bearer token OR basic auth; a bearer token takes precedence when both are present.</li>
            <li>The base URL should be the origin only (e.g. <span className="mono">http://loki.internal:3100</span>) — Landfall appends <span className="mono">/loki/api/v1/…</span> itself.</li>
          </ul>
        </div>

        <h2 id="triggering-heading">Alerting → incidents</h2>
        <p>
          Connecting Loki (above) lets the investigator agent read your logs during an
          investigation. Opening an incident automatically the moment a log-pattern condition fires
          is a separate, independent capability, built on Loki's own bundled <strong>ruler</strong>{' '}
          — which notifies through the exact same, already-running Alertmanager a Prometheus rule
          uses. See{' '}
          <a href="/triggering/alertmanager">Triggering Integrations → Alertmanager</a> for that
          setup, including Loki's own addition to it. The two are independent; most teams
          eventually set up both.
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
                <td>Your Loki server's origin, reachable from Landfall — required</td>
              </tr>
              <tr>
                <td>Tenant ID</td>
                <td>Optional; sent as <span className="mono">X-Scope-OrgID</span>. Required by most multi-tenant/Grafana Cloud Loki deployments.</td>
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
                  <span className="mono">describeLogGroups</span> (discover what log streams exist —{' '}
                  <span className="mono">/loki/api/v1/label/&lt;label&gt;/values</span>, defaults to the{' '}
                  <span className="mono">container</span> label),{' '}
                  <span className="mono">queryRange</span> (<span className="mono">/loki/api/v1/query_range</span>,
                  for correlating log lines against an incident's time window),{' '}
                  <span className="mono">queryInstant</span> (<span className="mono">/loki/api/v1/query</span>),{' '}
                  <span className="mono">listLabels</span> (<span className="mono">/loki/api/v1/labels</span>)
                </td>
              </tr>
              <tr>
                <td>Retention</td>
                <td>24 hours on this deployment's own instance (a self-hosted default, not a Landfall constraint) — a customer's own Loki keeps whatever retention they've configured.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
