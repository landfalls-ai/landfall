import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function LokiTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Loki</div>
        <h1>Opening a war room from a Loki ruler alert</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment a log pattern condition
          fires in Loki's own bundled ruler. It is not about reading telemetry. If you want the
          investigator agent to query your logs once an incident already exists, see{' '}
          <a href="/integrations/loki">Loki</a> instead. The two are independent, and most teams
          eventually set up both.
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
            <div className="fn">opens/attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Loki's own bundled ruler evaluates LogQL based alerting rules (a log volume or log pattern
          condition, for example an elevated rate of <span className="mono">level="error"</span>{' '}
          lines) and notifies Alertmanager using the identical Prometheus compatible alerting API
          Prometheus itself uses. It is not a new trigger path into Landfall, only a second caller
          into the same webhook a Prometheus alerting rule already uses. Setting up that webhook and
          issuing the shared secret it authenticates with is common to every rule engine, so it lives
          on its own page: see <a href="/triggering/alertmanager">the shared Alertmanager webhook</a>{' '}
          and come back here once it's done.
        </p>
        <p>
          A log pattern sourced incident carries the exact same <span className="mono">Alertmanager</span>{' '}
          provenance badge as a Prometheus rule sourced one, because Alertmanager is the actual
          delivering system in both cases. The rule's own <span className="mono">service</span> and{' '}
          <span className="mono">summary</span> labels are what distinguish "this came from a log
          pattern" from "this came from a metric threshold," not a separate provenance value.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>The shared Alertmanager webhook already set up, per the page linked above.</li>
          <li>Loki running with its own bundled ruler pointed at that same Alertmanager, including <span className="mono">enable_alertmanager_v2: true</span>. Alertmanager removed its v1 API in v0.27.0; left at the ruler's own default, notifications silently fail to reach a v2-only Alertmanager.</li>
        </ul>

        <h2 id="alerting-rules">Define what should page you</h2>
        <p>
          Loki's ruler config points at Alertmanager directly, no per-rule webhook config needed:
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
          Then a rule group evaluating a LogQL condition, set explicit{' '}
          <span className="mono">service</span> and <span className="mono">severity</span> labels so
          the resulting incident carries a deterministic entity hint rather than one that depends on
          whatever label shape the underlying stream happens to have:
        </p>
        <CodeBlock title="loki-rules.yml, worked example">
          {`groups:
  - name: landfall-log-alerts
    rules:
      - alert: CoreApiElevatedErrorLogRate
        expr: |
          sum(rate({container="landfall-core-api-1"} | json | level="error" [5m])) > 0.5
        for: 5m
        labels:
          severity: critical
          service: core-api
        annotations:
          summary: 'core-api error-level log rate exceeds 0.5/s over 5 minutes'`}
        </CodeBlock>

        <h2 id="live-result">A real result</h2>
        <p>
          This is the real result from Landfall's own dev environment. This exact LogQL rule fired
          for real, and Alertmanager delivered the notification. The incident carries the same{' '}
          <span className="mono">Alertmanager</span> badge as a Prometheus sourced incident. The{' '}
          <span className="mono">core-api</span> entity tag and summary text are what actually say
          "this came from a log rule," not the badge:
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
              alt="Landfall's Incidents list showing a CoreApiElevatedErrorLogRate incident with an Alertmanager provenance badge, the core-api entity tag, and the summary 'core-api error-level log rate exceeds 0.5/s over 5 minutes', opened automatically from a real Loki ruler alert."
            />
          </div>
        </figure>

        <h2>Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Rule source</th>
                <td>Loki's own bundled ruler, config pointed at Alertmanager directly</td>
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
