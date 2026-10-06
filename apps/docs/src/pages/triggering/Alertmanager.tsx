import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function AlertmanagerTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Alertmanager</div>
        <h1>Opening a war room from an Alertmanager notification</h1>
        <p className="lead">
          When Alertmanager sends Landfall a firing notification, Landfall opens an incident and its
          war room, or attaches the notification to the incident its alert group already opened.
          This setup is shared by every rule engine that delivers through Alertmanager:{' '}
          <a href="/triggering/prometheus">Prometheus</a>, <a href="/triggering/loki">Loki's ruler</a>{' '}
          and <a href="/triggering/grafana">Grafana</a>. Do it once, then follow your engine's page
          for its rules.
        </p>
        <p>
          It is not about reading telemetry; see <a href="/integrations/prometheus">Prometheus</a>,{' '}
          <a href="/integrations/loki">Loki</a> or <a href="/integrations/grafana">Grafana</a>. The
          two are independent.
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Rule engine</div>
            <div className="fn">Prometheus, Loki or Grafana</div>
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
          Alertmanager posts each notification to{' '}
          <span className="mono">POST {API_URL}/triggers/alertmanager</span>. It authenticates with
          a per-organization shared secret in the{' '}
          <span className="mono">X-Landfall-Alertmanager-Secret</span> header, because an
          Alertmanager receiver can send a static header but cannot sign a body the way PagerDuty
          and GitHub webhooks do. The secret alone identifies your organization, so the URL carries
          no organization name. Landfall reads a body as an Alertmanager notification when it has{' '}
          <span className="mono">"version": "4"</span> and an <span className="mono">alerts</span>{' '}
          list. Alertmanager's <span className="mono">groupKey</span> is the attach identity, so
          every notification for one alert group lands on one incident.
        </p>
        <p>
          Prometheus, Loki's ruler and Grafana all reach this endpoint through Alertmanager, with
          the same secret, so every incident opened this way carries an{' '}
          <span className="mono">Alertmanager</span> badge. The rule's own name, labels and summary
          say which condition fired. Grafana can also skip Alertmanager and post to its own
          endpoint; see <a href="/triggering/grafana">Grafana</a>.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An owner or admin on your Landfall organization, to issue the webhook secret.</li>
          <li>
            Alertmanager <strong>v0.28.0 or later</strong>. The receiver below sets its header with{' '}
            <span className="mono">http_config.http_headers</span>, which older versions reject at{' '}
            <span className="mono">amtool check-config</span>.
          </li>
          <li>A network path from wherever Alertmanager runs to Landfall's public API.</li>
        </ul>

        <h2 id="issue-secret">1. Issue the webhook secret</h2>
        <p>
          There is no button for this in the app yet. An owner or admin issues it through the API
          with their own session.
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
          The response is <span className="mono">{'{ "secret": "<64 hex characters>" }'}</span>,
          shown once. Store it now; Landfall keeps only its SHA-256 hash and can never show it
          again. Issuing a new one replaces the hash at once, with no overlap, so the old secret
          stops working immediately. That is also how you rotate it. Each issue is recorded in the
          audit log as <span className="mono">trigger.alertmanager_webhook_secret.issued</span>.
          This secret is separate from your organization's ingest token and Opsgenie secret, so
          rotating one never revokes the others.
        </p>

        <h2 id="configure-alertmanager">2. Point Alertmanager at Landfall</h2>
        <p>
          Add a <span className="mono">webhook_configs</span> receiver to{' '}
          <span className="mono">alertmanager.yml</span> that targets the endpoint and sends the
          secret from step 1 as a header. <span className="mono">http_config.http_headers</span>{' '}
          is the field that sets a custom header; <span className="mono">authorization:</span> only
          ever sets the <span className="mono">Authorization</span> header.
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
          http_headers:
            X-Landfall-Alertmanager-Secret:
              secrets:
                - <the secret from step 1>`}
        </CodeBlock>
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
                <td className="mono">{API_URL}/triggers/alertmanager</td>
              </tr>
              <tr>
                <td>Header</td>
                <td className="mono">X-Landfall-Alertmanager-Secret</td>
              </tr>
              <tr>
                <td>Header value</td>
                <td>The secret from step 1</td>
              </tr>
              <tr>
                <td>Notifications</td>
                <td>
                  <span className="mono">firing</span> opens or attaches.{' '}
                  <span className="mono">resolved</span> is accepted and changes nothing, so{' '}
                  <span className="mono">send_resolved</span> can stay on.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Then confirm the config loaded on Alertmanager's own Status page. Alertmanager shows
          anything under a <span className="mono">secrets:</span> field, and the receiver's{' '}
          <span className="mono">url</span>, as <span className="mono">&lt;secret&gt;</span>.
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
              alt="Alertmanager's Status page Config block, with a route to the landfall receiver and its webhook_configs entry, where the X-Landfall-Alertmanager-Secret header value and the url both read <secret>."
              loading="lazy"
            />
          </div>
          <figcaption>
            The route sends everything to the landfall receiver, grouped by alertname. Alertmanager
            itself prints the header value and the URL as &lt;secret&gt;. The rest of the global
            block is Alertmanager's own defaults.
          </figcaption>
        </figure>

        <h3 id="mapping">What Alertmanager's fields become</h3>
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
                <td className="mono">alertname</td>
                <td>
                  The incident title, read from <span className="mono">commonLabels</span>, then{' '}
                  <span className="mono">groupLabels</span>, then the first alert's labels. Falls back
                  to "Alertmanager alert".
                </td>
              </tr>
              <tr>
                <td className="mono">service, job</td>
                <td>
                  The affected entity, as <span className="mono">service:&lt;name&gt;</span>.{' '}
                  <span className="mono">service</span> wins over <span className="mono">job</span>{' '}
                  when both are present.
                </td>
              </tr>
              <tr>
                <td className="mono">severity</td>
                <td>
                  <span className="mono">critical</span> is SEV1, <span className="mono">page</span>{' '}
                  is SEV2, anything else or none is SEV3.
                </td>
              </tr>
              <tr>
                <td className="mono">alerts[0].startsAt</td>
                <td>When the incident occurred. Falls back to the time Landfall received it.</td>
              </tr>
              <tr>
                <td className="mono">summary, description</td>
                <td>The incident's summary, shown on its row in the Incidents list. <span className="mono">summary</span> is read from the common annotations, then the first alert's; <span className="mono">description</span> is used the same way when there is no summary. Falls back to the alert name.</td>
              </tr>
              <tr>
                <td className="mono">runbook_url, generatorURL</td>
                <td>
                  Links on the incident. A <span className="mono">runbook_url</span> annotation
                  becomes a runbook Beacon reads when its investigation starts; each alert's{' '}
                  <span className="mono">generatorURL</span> becomes a link to the expression that
                  fired.
                </td>
              </tr>
              <tr>
                <td className="mono">groupKey</td>
                <td>The attach identity. See <a href="#repeats">Repeats and recovery</a>.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="test-it">3. Test it</h2>
        <p>
          Post a sample notification shaped like Alertmanager's own, without waiting for a rule to
          fire.
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers/alertmanager \\
  -H "X-Landfall-Alertmanager-Secret: <your secret>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "version": "4",
    "status": "firing",
    "groupKey": "{}:{alertname=\\"CheckoutHighErrorRate\\"}",
    "receiver": "landfall",
    "groupLabels": { "alertname": "CheckoutHighErrorRate" },
    "commonLabels": { "alertname": "CheckoutHighErrorRate", "severity": "page", "service": "checkout" },
    "commonAnnotations": { "summary": "checkout 5xx rate above 2% for 5 minutes" },
    "alerts": [{
      "status": "firing",
      "labels": { "alertname": "CheckoutHighErrorRate", "severity": "page", "service": "checkout" },
      "startsAt": "2026-10-06T09:00:00Z",
      "fingerprint": "abc123"
    }]
  }'`}
        </CodeBlock>
        <p>
          The answer is <span className="mono">202</span> with{' '}
          <span className="mono">"outcome": "opened"</span>, the new incident's id and a link to its
          war room. The incident is titled <span className="mono">CheckoutHighErrorRate</span> at
          SEV2 (from <span className="mono">severity=page</span>), with{' '}
          <span className="mono">service:checkout</span> as its entity. In the Incidents list its
          row shows an <span className="mono">Alertmanager</span> badge, the checkout entity and the
          summary. Post the same body again and the answer is{' '}
          <span className="mono">"outcome": "attached"</span> with the same incident id.
        </p>
        <p>
          Resolve the test incident when you are done. Its group stays tied to it (see below), so
          change the <span className="mono">alertname</span> and the{' '}
          <span className="mono">groupKey</span> for the next test.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <p>
          Alertmanager keeps the same <span className="mono">groupKey</span> for every repeat
          notification of a group that keeps firing, at its{' '}
          <span className="mono">repeat_interval</span>. A repeat attaches to the incident the group
          opened and writes nothing new.
        </p>
        <p>
          The lookup has no time bound and does not check the incident's status. A group that fires
          again after its incident was resolved still attaches to that incident and opens nothing.
          The route above groups by alert name, so give every rule in every engine a distinct name.
          A rule that shares a name with another engine's rule attaches to that rule's incident
          instead of opening its own.
        </p>
        <p>
          A <span className="mono">resolved</span> notification is accepted and changes nothing.
          Landfall never resolves an incident on its own; a person does.
        </p>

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
                  The header is missing, malformed, or does not match this organization's current
                  secret. Issuing a new secret invalidates the previous one at once, so check
                  Alertmanager has the latest value.
                </td>
              </tr>
              <tr>
                <td><span className="mono">amtool check-config</span> fails on <span className="mono">http_headers</span></td>
                <td>Alertmanager is older than v0.28.0. Upgrade it; the older <span className="mono">headers</span> key does not work.</td>
              </tr>
              <tr>
                <td><span className="mono">202</span> with <span className="mono">"outcome": "ignored"</span></td>
                <td>
                  The body's <span className="mono">version</span> is not <span className="mono">"4"</span>,
                  its <span className="mono">status</span> is not <span className="mono">firing</span>,
                  or it has no <span className="mono">groupKey</span>. Landfall accepts it and does nothing.
                </td>
              </tr>
              <tr>
                <td>Alertmanager retries a delivery again and again</td>
                <td>
                  Should not happen for an authenticated delivery. Every authenticated outcome,
                  including one Landfall ignores, is a 2xx, so an odd payload never turns into a
                  retry storm. The only other answers are a 401 for a wrong secret and a 503 for a
                  Landfall-side failure.
                </td>
              </tr>
              <tr>
                <td>An incident opens with no service attached</td>
                <td>Expected when the alert has neither a <span className="mono">service</span> nor a <span className="mono">job</span> label. Landfall does not guess a name.</td>
              </tr>
              <tr>
                <td>A firing group opens nothing new</td>
                <td>Its <span className="mono">groupKey</span> already opened an incident, open or resolved. See <a href="#repeats">Repeats and recovery</a>.</td>
              </tr>
              <tr>
                <td>Two incidents for one alert group</td>
                <td>Should not happen while the <span className="mono">groupKey</span> stays the same. Check Alertmanager's <span className="mono">group_by</span> labels did not change between deliveries, since that changes the <span className="mono">groupKey</span>.</td>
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
                <td>A per-organization shared secret in <span className="mono">x-landfall-alertmanager-secret</span>. The secret picks the organization; there is no organization in the path.</td>
              </tr>
              <tr>
                <th>Issue or rotate</th>
                <td><span className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/alertmanager-secret</span>, owner or admin. Shown once; a new one replaces the old at once.</td>
              </tr>
              <tr>
                <th>Recognized by</th>
                <td><span className="mono">"version": "4"</span> and an <span className="mono">alerts</span> list. Only a <span className="mono">firing</span> notification with a <span className="mono">groupKey</span> opens or attaches.</td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td>Alertmanager's <span className="mono">groupKey</span>, matched against every incident it opened, with no time bound or status check.</td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>
                  <span className="mono">firing</span> with a new groupKey opens an incident (
                  <span className="mono">202 opened</span>). <span className="mono">firing</span> with a
                  known one attaches and writes nothing (<span className="mono">202 attached</span>).{' '}
                  <span className="mono">resolved</span> changes nothing (<span className="mono">202 ignored</span>).
                  An active maintenance window that covers it opens nothing (<span className="mono">202 suppressed</span>).
                </td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>
                  An unrecognized version or a missing groupKey is{' '}
                  <span className="mono">{'202 {"outcome":"ignored"}'}</span>, never a 4xx, so
                  Alertmanager does not retry it. A wrong secret is the one 401. A body over 512 KB
                  is refused. A Landfall-side failure is a 503, which Alertmanager retries.
                </td>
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
