import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function GrafanaTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Grafana</div>
        <h1>Opening a war room from a Grafana alert rule</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment a Grafana Unified Alerting
          rule fires. It is not about reading telemetry. If you want the investigator agent to query
          through Grafana once an incident already exists, see{' '}
          <a href="/integrations/grafana">Grafana</a> instead. The two are independent, and most
          teams eventually set up both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Grafana</div>
            <div className="fn">Unified Alerting rule fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Alertmanager</div>
            <div className="fn">alert ingestion API</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens/attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Grafana's own Unified Alerting has a contact point type it labels "Alertmanager." Despite
          the name and despite Grafana's UI grouping it alongside webhook shaped integrations, the
          real wire behavior is that Grafana pushes fired alerts directly into Alertmanager's own
          alert ingestion API (<span className="mono">POST /api/v2/alerts</span>), the identical
          entry point Prometheus and Loki's ruler already use. It is not a webhook call to a URL
          Landfall controls, and it is not a new trigger path into Landfall. Setting up that
          Alertmanager and issuing the shared secret its own webhook uses toward Landfall is common
          to every rule engine, so it lives on its own page: see{' '}
          <a href="/triggering/alertmanager">the shared Alertmanager webhook</a>. What's specific to
          Grafana is the contact point below, which points at that same Alertmanager, not at
          Landfall directly.
        </p>
        <p>
          Because Grafana pushes into Alertmanager rather than calling Landfall, a Grafana sourced
          incident carries the exact same <span className="mono">Alertmanager</span> provenance
          badge as a Prometheus or Loki sourced one. The rule's own{' '}
          <span className="mono">service</span> and <span className="mono">summary</span> labels are
          what distinguish "this came from Grafana" from the other two engines, not a separate
          provenance value.
        </p>
        <p>
          This also means a Grafana alert rule can watch any datasource Grafana has configured, not
          only Prometheus or Loki, and still open a Landfall incident through this same unchanged
          pipeline.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>The shared Alertmanager webhook already set up, per the page linked above.</li>
          <li>Grafana's Unified Alerting enabled, with at least one alert rule.</li>
        </ul>

        <div className="callout warn">
          <span className="callout-label">Titles must be unique across engines</span>
          <p style={{ margin: 0 }}>
            Alertmanager groups notifications by alert name, and Landfall attaches a repeat
            notification for the same group to whichever incident that group first opened, with no
            time bound. Give a Grafana rule a title distinct from every existing Prometheus or Loki
            rule name. A shared title does not open its own incident. It permanently attaches to the
            other engine's incident instead, on every future firing.
          </p>
        </div>

        <h2 id="alerting-rules">Configure the contact point and a rule</h2>
        <p>
          Add a contact point of Grafana's own <span className="mono">prometheus-alertmanager</span>{' '}
          type, pointed at the same Alertmanager the shared setup page configured:
        </p>
        <CodeBlock title="Grafana provisioning, contact point">
          {`apiVersion: 1
contactPoints:
  - orgId: 1
    name: landfall-alertmanager
    receivers:
      - uid: landfall-alertmanager-1
        type: prometheus-alertmanager
        settings:
          url: http://alertmanager:9093`}
        </CodeBlock>
        <p>
          Grafana's own default root notification policy groups by{' '}
          <span className="mono">grafana_folder</span> and <span className="mono">alertname</span>.
          A provisioned policy replaces that default for the org, so keep both unless you have a
          stated reason to narrow them:
        </p>
        <CodeBlock title="Grafana provisioning, policy">
          {`apiVersion: 1
policies:
  - orgId: 1
    receiver: landfall-alertmanager
    group_by: ['grafana_folder', 'alertname']`}
        </CodeBlock>
        <p>
          Then an alert rule, with <span className="mono">service</span> and{' '}
          <span className="mono">severity</span> labels set explicitly and a title distinct from any
          existing Prometheus or Loki rule:
        </p>
        <CodeBlock title="Grafana provisioning, worked example rule">
          {`apiVersion: 1
groups:
  - orgId: 1
    name: landfall-application
    folder: Landfall
    interval: 1m
    rules:
      - title: GrafanaCoreApiElevatedErrorRate
        condition: C
        # data: a query against a Grafana datasource, reduced to a single value,
        # then compared against a threshold
        for: 5m
        labels:
          service: core-api
          severity: critical
        annotations:
          summary: 'core-api condition exceeded threshold over 5 minutes (via Grafana Unified Alerting)'`}
        </CodeBlock>

        <h2 id="live-result">A real result</h2>
        <p>
          This is the real result from Landfall's own dev environment. A Grafana Unified Alerting
          rule watching a log pattern condition fired for real, and Alertmanager delivered the
          notification exactly as it does for Prometheus and Loki:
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
              alt="Landfall's Incidents list showing a GrafanaCoreApiElevatedErrorRate incident with an Alertmanager provenance badge, the core-api entity tag, and a summary referencing Grafana Unified Alerting, opened automatically from a real Grafana alert."
            />
          </div>
        </figure>
        <p>
          Re-firing the same rule attached to the already open incident rather than opening a
          duplicate, the same attach behavior every other rule engine gets from the shared{' '}
          <span className="mono">groupKey</span> mechanism.
        </p>

        <h2>Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Rule source</th>
                <td>Grafana's own Unified Alerting, contact point type <span className="mono">prometheus-alertmanager</span></td>
              </tr>
              <tr>
                <th>Delivering system</th>
                <td>Alertmanager. See <a href="/triggering/alertmanager">the shared webhook page</a> for the endpoint, secret, and field mapping.</td>
              </tr>
              <tr>
                <th>Incident provenance</th>
                <td className="mono">Alertmanager</td>
              </tr>
              <tr>
                <th>Rule title</th>
                <td>Must be distinct from every existing Prometheus/Loki rule name</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
