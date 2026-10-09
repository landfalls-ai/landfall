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
          When a Prometheus alerting rule fires, Alertmanager can open a Landfall incident and its
          war room without anyone declaring it. It is not about reading telemetry; see{' '}
          <a href="/integrations/prometheus">Connecting Prometheus to Landfall</a>. The two are
          independent.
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
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Prometheus never calls Landfall. It hands firing alerts to Alertmanager, and Alertmanager
          posts them to <span className="mono">POST {API_URL}/triggers/alertmanager</span> with your
          organization's webhook secret in a header. That receiver is shared by every rule engine,
          so it has its own page,{' '}
          <a href="/triggering/alertmanager">Opening a war room from an Alertmanager notification</a>.
          Alertmanager's <span className="mono">groupKey</span> is the attach identity, so repeats of
          one firing group land on one incident.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            The shared Alertmanager webhook set up, per{' '}
            <a href="/triggering/alertmanager">its page</a>, on Alertmanager v0.28.0 or later.
          </li>
          <li>Prometheus running, with permission to edit its config and rules files.</li>
        </ul>
        <p>When the shared setup is done, Alertmanager's Status page shows the landfall receiver.</p>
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
              alt="Alertmanager's Status page Config block, with a route to the landfall receiver and its webhook_configs entry, where the X-Landfall-Alertmanager-Secret header value and the url both read <secret>."
              loading="lazy"
            />
          </div>
          <figcaption>
            The route sends everything to the landfall receiver. Alertmanager itself prints the
            secret header value and the URL as &lt;secret&gt;.
          </figcaption>
        </figure>

        <h2 id="alerting-rules">1. Define what should page you</h2>
        <p>
          Landfall reacts only to what Alertmanager sends it; the rules live in Prometheus. Point
          Prometheus at your Alertmanager and load a rules file.
        </p>
        <CodeBlock title="prometheus.yml">
          {`rule_files:
  - /etc/prometheus/rules.yml

alerting:
  alertmanagers:
    - static_configs:
        - targets: ['alertmanager:9093']`}
        </CodeBlock>
        <p>
          Then write the rules. A pipeline health rule, so a failing scrape target is itself
          visible, and an application rule such as an elevated error rate are a good start.
        </p>
        <CodeBlock title="rules.yml · Worked example">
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
          A rule's <span className="mono">severity</span> label sets the incident's severity:{' '}
          <span className="mono">critical</span> is SEV1, <span className="mono">page</span> is
          SEV2, anything else or none is SEV3. A <span className="mono">service</span> label, or the
          scrape target's <span className="mono">job</span>, becomes the incident's entity. Add a{' '}
          <span className="mono">runbook_url</span> annotation and Beacon reads that runbook when
          its investigation starts.
        </p>
        <p>Prometheus's Alerts page should now list the groups.</p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Prometheus · Alerts</div>
            </div>
            <img
              src="/images/prometheus/prometheus-alerting-rules.jpg"
              alt="Prometheus Alerts page with two rule groups loaded from /etc/prometheus/rules.yml, landfall-application with two rules and landfall-observability-pipeline with five, all inactive."
              loading="lazy"
            />
          </div>
          <figcaption>
            Both groups from the worked example, with the other rules the same file defines.
            Inactive means loaded and not firing.
          </figcaption>
        </figure>

        <h2 id="test-it">2. Test it</h2>
        <p>
          Make a rule fire for real, for example by stopping a scrape target for longer than the
          rule's <span className="mono">for:</span> time. Or post a sample notification straight to
          Landfall, close to what Alertmanager sends for the rule above.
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
    "externalURL": "https://prometheus.example.com",
    "alerts": [{
      "status": "firing",
      "labels": { "alertname": "OtelCollectorDown", "severity": "critical", "job": "otel-collector" },
      "annotations": { "summary": "OpenTelemetry Collector is not being scraped successfully" },
      "startsAt": "2026-10-06T09:00:00Z",
      "fingerprint": "abc123"
    }]
  }'`}
        </CodeBlock>
        <p>
          The answer is <span className="mono">202</span> with{' '}
          <span className="mono">"outcome": "opened"</span>. The incident is titled{' '}
          <span className="mono">OtelCollectorDown</span> at SEV1 (from{' '}
          <span className="mono">severity=critical</span>), with{' '}
          <span className="mono">service:otel-collector</span> as its entity (from the{' '}
          <span className="mono">job</span> label). In the Incidents list its row shows an{' '}
          <span className="mono">Alertmanager</span> badge, the otel-collector entity and the rule's
          summary. Post the same body again and it attaches to the same incident.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <p>
          For the webhook itself (401s, ignored deliveries, a group that opens nothing new) see{' '}
          <a href="/triggering/alertmanager#troubleshooting">the Alertmanager troubleshooting table</a>.
          These rows are specific to Prometheus.
        </p>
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
                <td>The rule is missing from Prometheus's Alerts page</td>
                <td>Prometheus did not load the file. Check the <span className="mono">rule_files:</span> path, then reload Prometheus.</td>
              </tr>
              <tr>
                <td>The rule is firing in Prometheus, but no incident opens</td>
                <td>Check whether Alertmanager's own Alerts page lists the alert. If it does not, Prometheus is not reaching Alertmanager; check <span className="mono">alerting.alertmanagers</span> in prometheus.yml. If it does, follow the Alertmanager troubleshooting table.</td>
              </tr>
              <tr>
                <td>The first firing answers <span className="mono">attached</span>, not <span className="mono">opened</span></td>
                <td>A rule with the same alert name, in Prometheus or another engine, already opened an incident. The shared route groups by alert name, so give the rule a distinct name.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Rule source</th>
                <td>Prometheus <span className="mono">rule_files:</span></td>
              </tr>
              <tr>
                <th>Delivering system</th>
                <td>Alertmanager. See <a href="/triggering/alertmanager">the shared webhook page</a> for the secret and the field mapping.</td>
              </tr>
              <tr>
                <th>Endpoint</th>
                <td className="mono">POST {API_URL}/triggers/alertmanager</td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td>Alertmanager's <span className="mono">groupKey</span></td>
              </tr>
              <tr>
                <th>Severity</th>
                <td>The rule's <span className="mono">severity</span> label: <span className="mono">critical</span> SEV1, <span className="mono">page</span> SEV2, else SEV3</td>
              </tr>
              <tr>
                <th>Incident badge</th>
                <td className="mono">Alertmanager</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          How every trigger source fits together is on{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
