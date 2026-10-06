import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function LokiTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Loki</div>
        <h1>Opening a war room from a Loki ruler alert</h1>
        <p className="lead">
          When a LogQL rule in Loki's bundled ruler fires, Alertmanager can open a Landfall incident
          and its war room without anyone declaring it. It is not about reading telemetry; see{' '}
          <a href="/integrations/loki">Connecting Loki to Landfall</a>. The two are independent.
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Loki ruler</div>
            <div className="fn">LogQL rule fires</div>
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
          Loki's ruler evaluates LogQL alerting rules, for example a rising rate of error lines, and
          notifies Alertmanager through the same Prometheus-compatible alerting API Prometheus uses.
          Alertmanager then posts to <span className="mono">POST {API_URL}/triggers/alertmanager</span>{' '}
          with your organization's webhook secret, the same path a Prometheus rule takes. That
          receiver has its own page,{' '}
          <a href="/triggering/alertmanager">Opening a war room from an Alertmanager notification</a>.
          Alertmanager's <span className="mono">groupKey</span> is the attach identity, so repeats of
          one firing group land on one incident.
        </p>
        <p>
          Because Alertmanager delivers it, a log rule's incident carries the same{' '}
          <span className="mono">Alertmanager</span> badge as a Prometheus rule's. The rule's own name
          and summary are what say it came from a log pattern.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            The shared Alertmanager webhook set up, per{' '}
            <a href="/triggering/alertmanager">its page</a>, on Alertmanager v0.28.0 or later.
          </li>
          <li>
            Loki running with its bundled ruler, and permission to edit its config and rules files.
          </li>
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
          Point the ruler at your Alertmanager in Loki's config. No per-rule webhook config is
          needed.
        </p>
        <CodeBlock title="loki-config.yaml">
          {`ruler:
  alertmanager_url: http://alertmanager:9093
  enable_alertmanager_v2: true
  storage:
    type: local
    local:
      directory: /etc/loki/rules
  rule_path: /tmp/loki-rules-wal
  enable_api: true`}
        </CodeBlock>
        <p>
          Keep <span className="mono">enable_alertmanager_v2: true</span>. The ruler's default
          posts to Alertmanager's v1 API, which Alertmanager removed in v0.27.0, so the rule fires
          and the notification is lost without an error you would notice. The ruler reads rule
          files per tenant, from <span className="mono">&lt;directory&gt;/&lt;tenant&gt;/</span>.
          A Loki running with <span className="mono">auth_enabled: false</span> uses the tenant{' '}
          <span className="mono">fake</span>, so the file goes in{' '}
          <span className="mono">/etc/loki/rules/fake/rules.yml</span>.
        </p>
        <p>
          Then write a rule group with a LogQL condition. Set <span className="mono">service</span>{' '}
          and <span className="mono">severity</span> labels yourself, so the incident gets a known
          entity whatever labels the stream happens to carry.
        </p>
        <CodeBlock title="rules.yml · Worked example">
          {`groups:
  - name: checkout-log-alerts
    rules:
      - alert: CheckoutElevatedErrorLogRate
        expr: |
          sum(rate({app="checkout"} | json | level="error" [5m])) > 0.5
        for: 5m
        labels:
          severity: critical
          service: checkout
        annotations:
          summary: 'checkout error-level log rate exceeds 0.5/s over 5 minutes'`}
        </CodeBlock>
        <p>
          <span className="mono">critical</span> is SEV1, <span className="mono">page</span> is
          SEV2, anything else or none is SEV3. Give the rule a name no Prometheus or Grafana rule
          uses; Alertmanager groups by alert name, and a shared name attaches to the other rule's
          incident.
        </p>

        <h2 id="test-it">2. Test it</h2>
        <p>
          Check each leg in turn, so a failure shows where it is. First check that the ruler
          loaded the group. On a multi-tenant Loki, add{' '}
          <span className="mono">-H "X-Scope-OrgID: &lt;tenant&gt;"</span>.
        </p>
        <CodeBlock title="Terminal">
          {`curl -s https://loki.example.com/loki/api/v1/rules`}
        </CodeBlock>
        <p>
          The answer should list <span className="mono">checkout-log-alerts</span> and its rule.
          Once the condition has held for the rule's <span className="mono">for:</span> time,
          Alertmanager should show the alert as active, routed to the landfall receiver.
        </p>
        <CodeBlock title="Terminal">
          {`curl -s https://alertmanager.example.com/api/v2/alerts`}
        </CodeBlock>
        <p>
          Then the Incidents list shows the new incident, titled{' '}
          <span className="mono">CheckoutElevatedErrorLogRate</span>, with an{' '}
          <span className="mono">Alertmanager</span> badge, the checkout entity and the rule's
          summary. To test only the Landfall leg, post the sample notification from{' '}
          <a href="/triggering/alertmanager#test-it">the Alertmanager page</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <p>
          For the webhook itself (401s, ignored deliveries, a group that opens nothing new) see{' '}
          <a href="/triggering/alertmanager#troubleshooting">the Alertmanager troubleshooting table</a>.
          These rows are specific to Loki.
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
                <td>The ruler reports the rule firing, but Alertmanager never shows it</td>
                <td>
                  <span className="mono">enable_alertmanager_v2</span> is missing or false. At the
                  default the ruler posts to Alertmanager's removed v1 API and the notification
                  fails silently.
                </td>
              </tr>
              <tr>
                <td><span className="mono">/loki/api/v1/rules</span> does not list the group</td>
                <td>
                  The rules file is not under its tenant's directory. With{' '}
                  <span className="mono">auth_enabled: false</span> that is{' '}
                  <span className="mono">&lt;directory&gt;/fake/</span>. A file at the directory
                  root loads no rule groups and logs nothing alarming.
                </td>
              </tr>
              <tr>
                <td>The first firing answers <span className="mono">attached</span>, not <span className="mono">opened</span></td>
                <td>A rule with the same alert name in another engine already opened an incident. Give the Loki rule a distinct name.</td>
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
                <td>Loki's bundled ruler, pointed at Alertmanager in its own config</td>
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
