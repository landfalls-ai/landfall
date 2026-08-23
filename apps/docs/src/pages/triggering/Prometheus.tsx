import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function PrometheusTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Prometheus</div>
        <h1>Opening a war room from a Prometheus alerting rule</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment a Prometheus alerting rule
          fires. It is not about reading telemetry. If you want the investigator agent to query
          Prometheus metrics once an incident already exists, see{' '}
          <a href="/integrations/prometheus">Prometheus</a> instead. The two are independent, and
          most teams eventually set up both.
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
          Prometheus itself never calls Landfall. <strong>Alertmanager</strong> does, Prometheus's
          own alerting companion, through a webhook receiver pointed at Landfall's own trigger
          endpoint. Setting up that receiver and issuing the shared secret it authenticates with is
          common to every rule engine that delivers through Alertmanager, so it lives on its own
          page: see <a href="/triggering/alertmanager">the shared Alertmanager webhook</a> and come
          back here once it's done.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>The shared Alertmanager webhook already set up, per the page linked above.</li>
          <li>Prometheus and Alertmanager already running, with at least one alerting rule defined and loaded via <span className="mono">rule_files:</span>.</li>
        </ul>

        <h2 id="alerting-rules">Define what should page you</h2>
        <p>
          Landfall's own endpoint only ever reacts to what Alertmanager sends it. The alerting rules
          themselves live in Prometheus's own <span className="mono">rule_files:</span>. At minimum,
          a pipeline health rule (so a failing collector or scrape target is itself visible) and a
          representative application level rule (elevated error rate or latency) are worth having
          from day one:
        </p>
        <CodeBlock title="prometheus rules, worked example">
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
          incident's proposed severity. <span className="mono">critical</span> maps to sev1,{' '}
          <span className="mono">page</span> to sev2, and anything else (including no label) to
          sev3.
        </p>

        <h2 id="test-it">Test it</h2>
        <p>
          The fastest check is posting a realistic Alertmanager notification body directly, without
          waiting for a real rule to fire. This is close to what Alertmanager itself sends:
        </p>
        <CodeBlock title="Terminal, worked example">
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
          <strong>attaches</strong> to the same incident rather than opening a second one. The same{' '}
          <span className="mono">groupKey</span> is the attach identity.
        </p>
        <p>
          This is the real result from Landfall's own dev environment. This exact rule fired for
          real, the collector was deliberately stopped to test the path end to end, and Alertmanager
          delivered the notification above. The incidents list shows it with an{' '}
          <span className="mono">Alertmanager</span> provenance badge, the{' '}
          <span className="mono">otel-collector</span> entity, and the rule's own summary text.
          Nothing here is a mock-up:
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
              alt="Landfall's Incidents list showing an OtelCollectorDown incident with an Alertmanager provenance badge, the otel-collector entity tag, and the summary 'OpenTelemetry Collector is not being scraped successfully', opened automatically from the real Alertmanager webhook."
            />
          </div>
        </figure>

        <h2>Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Rule source</th>
                <td className="mono">Prometheus rule_files:</td>
              </tr>
              <tr>
                <th>Delivering system</th>
                <td>Alertmanager. See <a href="/triggering/alertmanager">the shared webhook page</a> for the endpoint, secret, and field mapping.</td>
              </tr>
              <tr>
                <th>Incident provenance</th>
                <td className="mono">Alertmanager</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
