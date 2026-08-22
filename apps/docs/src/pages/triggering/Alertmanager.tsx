import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function AlertmanagerTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Alertmanager</div>
        <h1>Opening a war room from an Alertmanager alert</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment an alerting rule fires and
          Alertmanager notifies — the shared webhook configuration every alerting rule engine that
          delivers through Alertmanager uses, Prometheus's own rules included. It is not about
          reading telemetry; if you want the investigator agent to query Prometheus metrics once an
          incident already exists, see <a href="/integrations/prometheus">Prometheus</a> instead.
          The two are independent, and most teams eventually set up both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Prometheus</div>
            <div className="fn">alerting rule fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Alertmanager</div>
            <div className="fn">webhook_configs receiver</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens/attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Prometheus itself never calls Landfall — <strong>Alertmanager</strong> does, Prometheus's
          own alerting companion. Alertmanager has its own dedicated endpoint,{' '}
          <span className="mono">POST /triggers/alertmanager</span>, authenticated by a
          per-organization shared secret presented in a custom header — the same shape Opsgenie's
          own action webhook uses (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a> for why: Alertmanager's
          own webhook receiver can set a static header but cannot compute an HMAC signature the way
          PagerDuty's or GitHub's webhooks do, so a shared secret is the applicable model, not a
          signature).
        </p>
        <p>
          <strong><a href="/integrations/loki">Loki</a>'s own bundled ruler is a second caller into
          this exact same webhook</strong> — not a new trigger path. Loki's ruler evaluates LogQL-
          based alerting rules (a log-volume or log-pattern condition, e.g. an elevated rate of
          <span className="mono"> level="error"</span> lines) and notifies Alertmanager using the
          identical Prometheus-compatible alerting API Prometheus itself uses. Everything below —
          the endpoint, the secret, the groupKey attach/dedup behavior — is unchanged and shared: a
          log-pattern-sourced incident still shows an <span className="mono">Alertmanager</span>{' '}
          provenance badge, exactly like a Prometheus-rule-sourced one, because Alertmanager is the
          actual delivering system in both cases. The rule's own <span className="mono">service</span>/
          <span className="mono">summary</span> labels are what distinguish "this came from a log
          pattern" from "this came from a metric threshold" — not a separate provenance value.
        </p>
        <p>
          This is the real result from Landfall's own dev environment — a LogQL rule
          (<span className="mono">core-api error-level log rate exceeds 0.5/s over 5 minutes</span>)
          fired for real, and Alertmanager delivered the notification. Note the incident carries
          the exact same <span className="mono">Alertmanager</span> badge as the Prometheus-sourced
          incident above it — the <span className="mono">core-api</span> entity tag and summary text
          are what actually say "this came from a log rule", not the badge:
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Incidents</div>
            </div>
            <img
              src="/images/alertmanager/incidents-list-loki-sourced.jpg"
              alt="Landfall's Incidents list showing a CoreApiElevatedErrorLogRate incident with an Alertmanager provenance badge, the core-api entity tag, and the summary 'core-api error-level log rate exceeds 0.5/s over 5 minutes' — opened automatically from a real Loki ruler alert delivered through the same Alertmanager webhook as the Prometheus-sourced incident shown earlier on this page."
            />
          </div>
        </figure>
        <p>
          <strong><a href="/integrations/grafana">Grafana</a>'s own Unified Alerting is a third
          caller into this exact same webhook</strong> — again, not a new trigger path. Despite
          Grafana's UI grouping its "Alertmanager" contact point alongside webhook-shaped
          integrations, the real wire behavior is that Grafana pushes fired alerts{' '}
          <em>directly into Alertmanager's own alert-ingestion API</em> — the identical entry point
          Prometheus and Loki's ruler already use. This means a Grafana alert rule can watch{' '}
          <em>any</em> datasource Grafana has configured (not just Prometheus or Loki) and still
          open a Landfall incident through this same unchanged pipeline, with the same{' '}
          <span className="mono">Alertmanager</span> provenance badge. Because Alertmanager groups
          notifications by alert name, give a Grafana rule a title distinct from any existing
          Prometheus or Loki rule — a shared name attaches to whichever incident opened first for
          that name, exactly like the repeat-notification behavior described below, rather than
          opening its own.
        </p>
        <p>
          This is the real result from Landfall's own dev environment — a Grafana Unified Alerting
          rule watching a Loki-datasource log-pattern condition fired for real, and Alertmanager
          delivered the notification exactly as it does for the other two engines:
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Incidents</div>
            </div>
            <img
              src="/images/alertmanager/incidents-list-grafana-sourced.jpg"
              alt="Landfall's Incidents list showing a GrafanaCoreApiElevatedErrorRate incident with an Alertmanager provenance badge, the core-api entity tag, and a summary referencing Grafana Unified Alerting — opened automatically from a real Grafana alert delivered through the same Alertmanager webhook as the Prometheus- and Loki-sourced incidents above it."
            />
          </div>
        </figure>
        <p>
          <strong>Every notification group gets its own attach identity.</strong> Alertmanager's own{' '}
          <span className="mono">groupKey</span> — stable across every repeat notification for a
          still-firing group (Alertmanager's <span className="mono">repeat_interval</span>) — is
          what Landfall uses to recognize "this is the same alert group, not a new one." A repeat
          notification attaches to the already-open incident and writes nothing new; the{' '}
          <span className="mono">resolved</span> batch Alertmanager sends when a group stops
          firing opens nothing and changes no incident's status (a resolution signal, if ever
          surfaced, would be a distinct timeline entry — not implemented today).
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An owner/admin seat on your Landfall organization, to issue the webhook secret below.</li>
          <li>Prometheus and Alertmanager already running, with at least one alerting rule defined and loaded via <span className="mono">rule_files:</span>.</li>
          <li>Network reachability from wherever Alertmanager runs to Landfall's public API — the same reachability any real webhook caller needs.</li>
        </ul>

        <h2 id="issue-secret">1. Issue a webhook secret</h2>
        <p>
          This step doesn't have a button in the app yet: an owner/admin issues it via the API,
          using their normal Landfall session:
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org>/triggers/alertmanager-secret \\
  -H "Authorization: Bearer $SESSION"`}
        </CodeBlock>
        <p>
          The response is <span className="mono">{'{ "secret": "<64 hex characters>" }'}</span> —
          shown exactly once. Store it now: you'll paste it into Alertmanager's own config next,
          and Landfall never stores or returns the raw value again (only its SHA-256 hash, to
          verify future deliveries against). Re-issuing overwrites the stored hash immediately,
          with no dual-valid window — the previous secret stops working the moment a new one is
          issued.
        </p>

        <h2 id="configure-alertmanager">2. Point Alertmanager at Landfall</h2>
        <p>
          Add a <span className="mono">webhook_configs</span> receiver to Alertmanager's own{' '}
          <span className="mono">alertmanager.yml</span>, targeting Landfall's trigger endpoint
          with the secret from step 1 as a custom header. Alertmanager's{' '}
          <span className="mono">http_config.headers</span> field is what lets a receiver attach
          an arbitrary header (distinct from <span className="mono">authorization:</span>, which
          only ever sets the <span className="mono">Authorization</span> header itself):
        </p>
        <CodeBlock title="alertmanager.yml">
          {`route:
  receiver: landfall
  group_by: ['alertname']
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h

receivers:
  - name: landfall
    webhook_configs:
      - url: ${API_URL}/triggers/alertmanager
        send_resolved: true
        http_config:
          headers:
            X-Landfall-Alertmanager-Secret:
              secrets:
                - <the secret from step 1>`}
        </CodeBlock>
        <p>
          Confirm it actually loaded on Alertmanager's own{' '}
          <span className="mono">Status</span> page — this is the real config Alertmanager itself
          reports back, from this deployment's own instance. Alertmanager marks anything under a{' '}
          <span className="mono">secrets:</span> field, and the receiver's own{' '}
          <span className="mono">url</span>, as <span className="mono">&lt;secret&gt;</span> in
          its own status output — it never echoes them back, to you or to anyone else who can
          reach this page:
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Alertmanager · Status</div>
            </div>
            <img
              src="/images/alertmanager/alertmanager-status-config.jpg"
              alt="Alertmanager's own Status page showing its real loaded config: the landfall receiver's webhook_configs block with the X-Landfall-Alertmanager-Secret header and the receiver URL both correctly masked as <secret> by Alertmanager itself, never displaying the real values."
            />
          </div>
        </figure>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <td>Webhook URL</td>
                <td className="mono">{API_URL}/triggers/alertmanager</td>
              </tr>
              <tr>
                <td>Header name</td>
                <td className="mono">x-landfall-alertmanager-secret</td>
              </tr>
              <tr>
                <td>Header value</td>
                <td>The secret from step 1</td>
              </tr>
              <tr>
                <td>No <span className="mono">:slug</span> path segment</td>
                <td>Unlike PagerDuty's per-tenant path, the secret itself resolves the organization</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="alerting-rules">3. Define what should page you</h2>
        <p>
          This endpoint only ever reacts to what Alertmanager sends it — the alerting rules
          themselves live in Prometheus's own <span className="mono">rule_files:</span>. At
          minimum, a pipeline-health rule (so a failing Collector/Prometheus is itself visible) and
          a representative application-level rule (elevated error rate or latency) are worth
          having from day one:
        </p>
        <CodeBlock title="prometheus rules — worked example">
          {`groups:
  - name: landfall-observability-pipeline
    rules:
      - alert: OtelCollectorDown
        expr: up{job="otel-collector"} == 0
        for: 2m
        labels: { severity: critical }
        annotations:
          summary: 'OpenTelemetry Collector is not being scraped successfully'

  - name: landfall-application
    rules:
      - alert: CoreApiElevatedErrorRate
        expr: |
          (
            sum(rate(traces_spanmetrics_calls_total{http_response_status_code=~"5.."}[5m]))
            / sum(rate(traces_spanmetrics_calls_total[5m]))
          ) > 0.05
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: 'core-api 5xx rate exceeds 5% over 5 minutes'`}
        </CodeBlock>
        <p>
          The <span className="mono">severity</span> label you set on a rule maps directly to the
          incident's proposed severity: <span className="mono">critical → sev1</span>,{' '}
          <span className="mono">page → sev2</span>, anything else (including no label) →{' '}
          <span className="mono">sev3</span>.
        </p>

        <h2 id="test-it">4. Test it</h2>
        <p>
          The fastest check is posting a realistic Alertmanager notification body directly,
          without waiting for a real rule to fire — this is close to what Alertmanager itself sends:
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers/alertmanager \\
  -H "X-Landfall-Alertmanager-Secret: <your secret>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "version": "4",
    "status": "firing",
    "groupKey": "{}:{alertname=\\"OtelCollectorDown\\"}",
    "receiver": "landfall",
    "groupLabels": { "alertname": "OtelCollectorDown" },
    "commonLabels": { "alertname": "OtelCollectorDown", "severity": "critical", "job": "otel-collector" },
    "commonAnnotations": { "summary": "OpenTelemetry Collector is not being scraped successfully" },
    "externalURL": "http://prometheus:9090",
    "alerts": [{
      "status": "firing",
      "labels": { "alertname": "OtelCollectorDown", "severity": "critical" },
      "annotations": { "summary": "OpenTelemetry Collector is not being scraped successfully" },
      "startsAt": "2026-08-24T00:00:00Z",
      "fingerprint": "abc123"
    }]
  }'`}
        </CodeBlock>
        <p>
          Opens an incident titled <span className="mono">OtelCollectorDown</span> at{' '}
          <span className="mono">sev1</span> (from <span className="mono">severity=critical</span>),
          with <span className="mono">service:otel-collector</span> as its entity (from the{' '}
          <span className="mono">job</span> label). POST it again unchanged and it{' '}
          <strong>attaches</strong> to the same incident rather than opening a second one — the
          same <span className="mono">groupKey</span> is the attach identity.
        </p>
        <p>
          This is the real result from Landfall's own dev environment — this exact rule fired for
          real (the Collector was deliberately stopped to test the path end to end), and Alertmanager
          delivered the notification above. The incidents list shows it with an{' '}
          <span className="mono">Alertmanager</span> provenance badge, the <span className="mono">otel-collector</span>{' '}
          entity, and the rule's own summary text — nothing here is a mock-up:
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Incidents</div>
            </div>
            <img
              src="/images/alertmanager/incidents-list-triggered.jpg"
              alt="Landfall's Incidents list showing an OtelCollectorDown incident with an Alertmanager provenance badge, the otel-collector entity tag, and the summary 'OpenTelemetry Collector is not being scraped successfully' — opened automatically from the real Alertmanager webhook."
            />
          </div>
        </figure>

        <h2 id="mapping">What Alertmanager's fields become</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Alertmanager field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">commonLabels.alertname / groupLabels.alertname</td>
                <td>The incident title, in that order of preference. Falls back to "Alertmanager alert" if neither is present.</td>
              </tr>
              <tr>
                <td className="mono">commonLabels.service / .job</td>
                <td>The affected entity, as a <span className="mono">service:&lt;name&gt;</span> hint — <span className="mono">service</span> wins over <span className="mono">job</span> when both are present.</td>
              </tr>
              <tr>
                <td className="mono">commonLabels.severity</td>
                <td>
                  Severity: <span className="mono">critical</span> → sev1,{' '}
                  <span className="mono">page</span> → sev2, everything else (including absent) →
                  sev3.
                </td>
              </tr>
              <tr>
                <td className="mono">alerts[0].startsAt</td>
                <td>The incident's occurrence time. Falls back to receipt time when absent or unparseable.</td>
              </tr>
              <tr>
                <td className="mono">commonAnnotations.summary / .description</td>
                <td>Appended to the incident's summary line.</td>
              </tr>
              <tr>
                <td className="mono">groupKey</td>
                <td>The attach/dedup identity — stable across every repeat notification for the same still-firing group.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>What you see</th>
                <th>What it means</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">401</td>
                <td>
                  The header is missing, malformed, or doesn't match this organization's current
                  secret. Re-issuing a secret invalidates the previous one immediately — check
                  Alertmanager's config has the latest value.
                </td>
              </tr>
              <tr>
                <td>Alertmanager retries the delivery forever</td>
                <td>
                  Should not happen for an authenticated delivery — every authenticated outcome
                  (including one Landfall does nothing with) is a 2xx, specifically so an odd
                  payload doesn't turn into a retry storm. A 401 (bad secret) IS retried by
                  Alertmanager's own backoff, which is the expected behavior until the secret is
                  fixed.
                </td>
              </tr>
              <tr>
                <td>An incident opens, but with no service attached</td>
                <td>Expected when the alert carries neither a <span className="mono">service</span> nor a <span className="mono">job</span> label. Not a bug to fix; a provenance-only entity is opened rather than guessing a name.</td>
              </tr>
              <tr>
                <td>Two incidents for one alert group</td>
                <td>Should not happen while <span className="mono">groupKey</span> stays the same across notifications — if it does, confirm Alertmanager's own <span className="mono">group_by</span> labels haven't changed between deliveries, which changes the computed <span className="mono">groupKey</span>.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Endpoint</th>
                <td className="mono">POST {API_URL}/triggers/alertmanager</td>
              </tr>
              <tr>
                <th>Auth</th>
                <td>Per-organization shared secret in <span className="mono">x-landfall-alertmanager-secret</span> — identifies the organization directly; there is no <span className="mono">:slug</span> path parameter</td>
              </tr>
              <tr>
                <th>Issue/rotate a secret</th>
                <td className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/alertmanager-secret</td>
              </tr>
              <tr>
                <th><span className="mono">firing</span> + new groupKey</th>
                <td>Opens a new incident</td>
              </tr>
              <tr>
                <th><span className="mono">firing</span> + existing groupKey</th>
                <td>Attaches to the open incident; writes nothing new</td>
              </tr>
              <tr>
                <th><span className="mono">resolved</span></th>
                <td>Opens nothing, changes no incident's status</td>
              </tr>
              <tr>
                <th>Rejected/unusable payloads</th>
                <td>202 <span className="mono">{'{outcome:"ignored"}'}</span> — never a 4xx, to avoid a self-inflicted retry storm; a bad secret is the one 401</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
