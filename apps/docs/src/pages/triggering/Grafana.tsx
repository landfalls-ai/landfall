import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function GrafanaTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Grafana</div>
        <h1>Opening a war room from a Grafana alert rule</h1>
        <p className="lead">
          When a Grafana alert rule fires, Landfall can open an incident and its war room without
          anyone declaring it. It is not about reading telemetry; see{' '}
          <a href="/integrations/grafana">Connecting Grafana to Landfall</a>. The two are
          independent.
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Grafana</div>
            <div className="fn">alert rule fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Contact point</div>
            <div className="fn">Alertmanager, or a webhook to Landfall</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          A Grafana alert rule can watch any datasource Grafana has, not only Prometheus or Loki.
          Its contact point decides how the alert reaches Landfall, and there are two ways in.
        </p>
        <ul>
          <li>
            <strong>Option A, through Alertmanager.</strong> Grafana's{' '}
            <span className="mono">prometheus-alertmanager</span> contact point type, called
            Alertmanager in Grafana's UI, pushes fired alerts into Alertmanager's own{' '}
            <span className="mono">POST /api/v2/alerts</span>, the same entry point Prometheus and
            Loki's ruler use. Alertmanager then posts to Landfall with your organization's webhook
            secret, as set up on{' '}
            <a href="/triggering/alertmanager">the shared Alertmanager page</a>. The incident carries
            an <span className="mono">Alertmanager</span> badge, and Alertmanager's{' '}
            <span className="mono">groupKey</span> is its attach identity.
          </li>
          <li>
            <strong>Option B, straight to Landfall.</strong> A webhook contact point posts Grafana's
            own alert body to <span className="mono">POST {API_URL}/triggers/grafana</span>, with
            your organization's ingest token in the{' '}
            <span className="mono">x-landfall-grafana-secret</span> header. Landfall recognizes the
            body by its <span className="mono">alerts</span> list and Grafana's own fields (
            <span className="mono">orgId</span>, or <span className="mono">title</span> and{' '}
            <span className="mono">state</span>). The incident carries a{' '}
            <span className="mono">Grafana</span> badge, and Grafana's{' '}
            <span className="mono">groupKey</span>, or the rule name and service when there is none,
            is its attach identity. Repeats and recoveries are recorded on the open incident.
          </li>
        </ul>
        <p>
          Option A needs nothing from Landfall beyond the shared Alertmanager setup. Option B skips
          Alertmanager and keeps a record of repeats and recoveries, but it shares the ingest token
          with your organization's other ingest-token senders.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Grafana with alerting turned on, and permission to add contact points, notification policies and alert rules.</li>
          <li>
            For Option A, the shared Alertmanager webhook set up, per{' '}
            <a href="/triggering/alertmanager">its page</a>, with that Alertmanager reachable from
            Grafana.
          </li>
          <li>
            For Option B, an owner or admin on your Landfall organization to issue the ingest token,
            and a Grafana webhook contact point that can send an extra HTTP header. If yours cannot,
            use Option A.
          </li>
        </ul>
        <p>For Option A, Alertmanager's Status page shows the landfall receiver once the shared setup is done.</p>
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
        <p>Set up one contact point, a notification policy that uses it, and the rule.</p>

        <h3>Option A: an Alertmanager contact point</h3>
        <p>Point a contact point of type <span className="mono">prometheus-alertmanager</span> at the Alertmanager from the shared setup.</p>
        <CodeBlock title="Grafana provisioning · contact point">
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

        <h3>Option B: a webhook contact point</h3>
        <p>
          Issue your organization's ingest token first. There is no button for this in the app yet;
          an owner or admin issues it through the API with their own session.
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer $SESSION"`}
        </CodeBlock>
        <p>
          The response is <span className="mono">{'{ "token": "<64 hex characters>" }'}</span>,
          shown once. <span className="mono">$SESSION</span> is your session token, as in step 1 of{' '}
          <a href="/triggering/alertmanager#issue-secret">the Alertmanager page</a>. Issuing a new
          token replaces the old one at once for every sender that uses it, so if your organization
          already uses an ingest token elsewhere, use that same value. Then add a Webhook
          contact point with these settings.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Setting</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>URL</td>
                <td className="mono">{API_URL}/triggers/grafana</td>
              </tr>
              <tr>
                <td>Method</td>
                <td className="mono">POST</td>
              </tr>
              <tr>
                <td>Extra header</td>
                <td><span className="mono">x-landfall-grafana-secret</span>, set to the ingest token</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3>Notification policy</h3>
        <p>
          Route alerts to the contact point you chose. Grafana's own default root policy groups by{' '}
          <span className="mono">grafana_folder</span> and <span className="mono">alertname</span>.
          A provisioned policy replaces that default for the org, so keep both unless you have a
          reason to narrow them. For Option B, set <span className="mono">receiver</span> to your
          webhook contact point's name.
        </p>
        <CodeBlock title="Grafana provisioning · policy">
          {`apiVersion: 1
policies:
  - orgId: 1
    receiver: landfall-alertmanager
    group_by: ['grafana_folder', 'alertname']`}
        </CodeBlock>

        <h3>Alert rule</h3>
        <p>
          Set <span className="mono">service</span> and <span className="mono">severity</span>{' '}
          labels yourself, and give the rule a title no Prometheus or Loki rule uses.
        </p>
        <CodeBlock title="Grafana provisioning · Worked example rule">
          {`apiVersion: 1
groups:
  - orgId: 1
    name: landfall-application
    folder: Landfall
    interval: 1m
    rules:
      - title: GrafanaCoreApiElevatedErrorRate
        condition: C
        # data: a query against a Grafana datasource, reduced to one value,
        # then compared against a threshold
        for: 5m
        labels:
          service: core-api
          severity: critical
        annotations:
          summary: 'core-api log pattern rate exceeded threshold over 5 minutes (via Grafana Unified Alerting)'`}
        </CodeBlock>
        <p>
          The two options read <span className="mono">severity</span> differently. Through
          Alertmanager, <span className="mono">critical</span> is SEV1,{' '}
          <span className="mono">page</span> is SEV2 and anything else is SEV3. Straight to
          Landfall, a value starting <span className="mono">crit</span> is SEV1, one starting{' '}
          <span className="mono">warn</span> is SEV2 and anything else is SEV3. A{' '}
          <span className="mono">runbook_url</span> annotation becomes a runbook Beacon reads when
          its investigation starts, either way.
        </p>
        <div className="callout warn">
          <span className="callout-label">Titles must be unique across engines</span>
          <p style={{ margin: 0 }}>
            Through Alertmanager (Option A), the shared route groups notifications by alert name,
            and Landfall attaches every later notification for a group to the incident that group
            first opened, with no time bound. A Grafana rule that shares a title with a Prometheus
            or Loki rule never opens its own incident. It attaches to the other engine's incident
            on every firing.
          </p>
        </div>

        <h2 id="test-it">2. Test it</h2>
        <p>
          <strong>Option A.</strong> Make the rule fire, then check each leg. Alertmanager's{' '}
          <span className="mono">/api/v2/alerts</span> should show the alert as active, routed to
          the landfall receiver, and the Incidents list should show a new incident titled after the
          rule, with an <span className="mono">Alertmanager</span> badge. To test only the Landfall
          leg, post the sample notification from{' '}
          <a href="/triggering/alertmanager#test-it">the Alertmanager page</a>.
        </p>
        <p>
          <strong>Option B.</strong> Post a sample body shaped like Grafana's own webhook.
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers/grafana \\
  -H "x-landfall-grafana-secret: <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "receiver": "landfall-webhook",
    "status": "firing",
    "orgId": 1,
    "groupKey": "{}:{alertname=\\"GrafanaCoreApiElevatedErrorRate\\"}",
    "groupLabels": { "alertname": "GrafanaCoreApiElevatedErrorRate" },
    "commonLabels": { "alertname": "GrafanaCoreApiElevatedErrorRate", "service": "core-api", "severity": "critical" },
    "commonAnnotations": { "summary": "core-api log pattern rate exceeded threshold over 5 minutes (via Grafana Unified Alerting)" },
    "alerts": [{
      "status": "firing",
      "labels": { "alertname": "GrafanaCoreApiElevatedErrorRate", "service": "core-api", "severity": "critical" },
      "startsAt": "2026-10-06T09:00:00Z",
      "fingerprint": "abc123"
    }]
  }'`}
        </CodeBlock>
        <p>
          The answer is <span className="mono">201</span> with{' '}
          <span className="mono">"outcome": "opened"</span>. The incident is titled{' '}
          <span className="mono">GrafanaCoreApiElevatedErrorRate</span> at SEV1, with{' '}
          <span className="mono">service:core-api</span> as its entity, and its row in the Incidents
          list shows a <span className="mono">Grafana</span> badge. Post it again and the answer is{' '}
          <span className="mono">200</span> with <span className="mono">"outcome": "attached"</span>;
          the repeat is recorded on the incident. Change <span className="mono">status</span> to{' '}
          <span className="mono">resolved</span> and the answer is{' '}
          <span className="mono">"outcome": "recorded"</span>: the recovery is noted on the incident,
          which stays open until a person resolves it.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <p>
          For Option A's webhook (401s, ignored deliveries, a group that opens nothing new) see{' '}
          <a href="/triggering/alertmanager#troubleshooting">the Alertmanager troubleshooting table</a>.
          These rows are specific to Grafana.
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
                <td>Provisioned contact points, policies or rules never appear in Grafana</td>
                <td>Grafana is not reading the alerting provisioning directory. Check the files are mounted under Grafana's <span className="mono">provisioning/alerting</span> path. Files Grafana cannot see there are never read, and nothing reports it.</td>
              </tr>
              <tr>
                <td>Option A: the first firing attaches to an older incident</td>
                <td>The rule's title matches a Prometheus or Loki rule name. Give it a distinct title.</td>
              </tr>
              <tr>
                <td>Option B: <span className="mono">401</span></td>
                <td>The <span className="mono">x-landfall-grafana-secret</span> header is missing or does not match your organization's current ingest token. A newly issued token invalidates the old one at once.</td>
              </tr>
              <tr>
                <td>Option B: <span className="mono">422</span></td>
                <td>The body was not recognized as a Grafana webhook: no <span className="mono">alerts</span> list, neither <span className="mono">orgId</span> nor <span className="mono">title</span> and <span className="mono">state</span>, or <span className="mono">"version": "4"</span>, which marks an Alertmanager body. No incident is created.</td>
              </tr>
              <tr>
                <td>Option B: <span className="mono">"outcome": "ignored"</span> on a resolved alert</td>
                <td>No open incident carries that alert's identity, so there is nothing to record the recovery on.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Option A, through Alertmanager</th>
                <th>Option B, straight to Landfall</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Contact point type</th>
                <td><span className="mono">prometheus-alertmanager</span> (Alertmanager in Grafana's UI)</td>
                <td>Webhook</td>
              </tr>
              <tr>
                <th>Endpoint</th>
                <td><span className="mono">POST {API_URL}/triggers/alertmanager</span>, called by Alertmanager</td>
                <td className="mono">POST {API_URL}/triggers/grafana</td>
              </tr>
              <tr>
                <th>Auth</th>
                <td>Alertmanager webhook secret. See <a href="/triggering/alertmanager">the shared page</a>.</td>
                <td>Ingest token in <span className="mono">x-landfall-grafana-secret</span></td>
              </tr>
              <tr>
                <th>Issue or rotate</th>
                <td className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/alertmanager-secret</td>
                <td className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/ingest-token</td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td>Alertmanager's <span className="mono">groupKey</span>, with no time bound or status check</td>
                <td>Grafana's <span className="mono">groupKey</span>, or the rule name and service when there is none, matched only against incidents that are still open</td>
              </tr>
              <tr>
                <th>Repeat</th>
                <td>Attaches and writes nothing</td>
                <td>Attaches and is recorded on the incident</td>
              </tr>
              <tr>
                <th>Recovery</th>
                <td>Changes nothing</td>
                <td>Recorded on the open incident; its status does not change</td>
              </tr>
              <tr>
                <th>Severity</th>
                <td><span className="mono">critical</span> SEV1, <span className="mono">page</span> SEV2, else SEV3</td>
                <td>Starts with <span className="mono">crit</span> SEV1, starts with <span className="mono">warn</span> SEV2, else SEV3</td>
              </tr>
              <tr>
                <th>Incident badge</th>
                <td className="mono">Alertmanager</td>
                <td className="mono">Grafana</td>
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
