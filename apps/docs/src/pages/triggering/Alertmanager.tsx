import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function AlertmanagerTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Alertmanager</div>
        <h1>The shared Alertmanager webhook</h1>
        <p className="lead">
          This page covers the one setup shared by every alerting rule engine that delivers through
          Alertmanager: issuing a secret and pointing Alertmanager's own webhook receiver at
          Landfall. It is not specific to any one rule engine. If you run{' '}
          <a href="/triggering/prometheus">Prometheus</a>, <a href="/triggering/loki">Loki</a>, or{' '}
          <a href="/triggering/grafana">Grafana</a> alerting, do this setup once, then follow that
          engine's own page for its worked example and screenshot.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Rule engine</div>
            <div className="fn">Prometheus, Loki, or Grafana</div>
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
          None of the three rule engines call Landfall directly. <strong>Alertmanager</strong> does,
          in every case. Alertmanager has its own dedicated endpoint,{' '}
          <span className="mono">POST /triggers/alertmanager</span>, authenticated by a
          per-organization shared secret presented in a custom header, the same shape Opsgenie's own
          action webhook uses. See <a href="/architecture/integrations">Integrations architecture</a>{' '}
          for why: Alertmanager's own webhook receiver can set a static header but cannot compute an
          HMAC signature the way PagerDuty's or GitHub's webhooks do, so a shared secret is the
          applicable model, not a signature.
        </p>
        <p>
          Prometheus's own <span className="mono">rule_files:</span>, Loki's own bundled ruler, and
          Grafana's own Unified Alerting all end up calling this exact same endpoint, with the exact
          same secret. The resulting incident always carries an{' '}
          <span className="mono">Alertmanager</span> provenance badge, whichever engine produced the
          alert. Each rule's own <span className="mono">service</span> and{' '}
          <span className="mono">summary</span> labels are what actually say which engine and
          condition fired, not the badge.
        </p>
        <p>
          <strong>Every notification group gets its own attach identity.</strong> Alertmanager's own{' '}
          <span className="mono">groupKey</span> (stable across every repeat notification for a
          still-firing group, per Alertmanager's own{' '}
          <span className="mono">repeat_interval</span>) is what Landfall uses to recognize "this is
          the same alert group, not a new one." A repeat notification attaches to the already-open
          incident and writes nothing new. Because Alertmanager groups by alert name, give every rule
          across every engine a distinct title. A rule sharing a title with a rule in a different
          engine attaches to whichever incident opened first for that name, rather than opening its
          own. The <span className="mono">resolved</span> batch Alertmanager sends when a group stops
          firing opens nothing and changes no incident's status. A resolution signal, if ever
          surfaced, would be a distinct timeline entry; it is not implemented today.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An owner/admin seat on your Landfall organization, to issue the webhook secret below.</li>
          <li>Alertmanager already running, reachable from whichever rule engine you're setting up.</li>
          <li>Network reachability from wherever Alertmanager runs to Landfall's public API, the same reachability any real webhook caller needs.</li>
        </ul>

        <h2 id="issue-secret">1. Issue a webhook secret</h2>
        <p>
          This step doesn't have a button in the app yet. An owner/admin issues it via the API, using
          their normal Landfall session:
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
          shown exactly once. Store it now. You'll paste it into Alertmanager's own config next, and
          Landfall never stores or returns the raw value again, only its SHA-256 hash, to verify
          future deliveries against. Re-issuing overwrites the stored hash immediately, with no
          dual-valid window. The previous secret stops working the moment a new one is issued.
        </p>

        <h2 id="configure-alertmanager">2. Point Alertmanager at Landfall</h2>
        <p>
          Add a <span className="mono">webhook_configs</span> receiver to Alertmanager's own{' '}
          <span className="mono">alertmanager.yml</span>, targeting Landfall's trigger endpoint with
          the secret from step 1 as a custom header. Alertmanager's{' '}
          <span className="mono">http_config.headers</span> field is what lets a receiver attach an
          arbitrary header, distinct from <span className="mono">authorization:</span>, which only
          ever sets the <span className="mono">Authorization</span> header itself:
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
          Confirm it actually loaded on Alertmanager's own <span className="mono">Status</span>{' '}
          page. This is the real config Alertmanager itself reports back, from this deployment's own
          instance. Alertmanager marks anything under a <span className="mono">secrets:</span> field,
          and the receiver's own <span className="mono">url</span>, as{' '}
          <span className="mono">&lt;secret&gt;</span> in its own status output. It never echoes them
          back, to you or to anyone else who can reach this page:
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
        <p>
          Once this is done, go to your rule engine's own page for how to define an alerting rule
          and see a real, live-verified result: <a href="/triggering/prometheus">Prometheus</a>,{' '}
          <a href="/triggering/loki">Loki</a>, or <a href="/triggering/grafana">Grafana</a>.
        </p>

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
                <td>The affected entity, as a <span className="mono">service:&lt;name&gt;</span> hint. <span className="mono">service</span> wins over <span className="mono">job</span> when both are present.</td>
              </tr>
              <tr>
                <td className="mono">commonLabels.severity</td>
                <td>
                  Severity: <span className="mono">critical</span> maps to sev1,{' '}
                  <span className="mono">page</span> to sev2, everything else (including absent) to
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
                <td>The attach/dedup identity, stable across every repeat notification for the same still-firing group.</td>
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
                  secret. Re-issuing a secret invalidates the previous one immediately. Check
                  Alertmanager's config has the latest value.
                </td>
              </tr>
              <tr>
                <td>Alertmanager retries the delivery forever</td>
                <td>
                  Should not happen for an authenticated delivery. Every authenticated outcome
                  (including one Landfall does nothing with) is a 2xx, specifically so an odd payload
                  doesn't turn into a retry storm. A 401 (bad secret) is retried by Alertmanager's own
                  backoff, which is the expected behavior until the secret is fixed.
                </td>
              </tr>
              <tr>
                <td>An incident opens, but with no service attached</td>
                <td>Expected when the alert carries neither a <span className="mono">service</span> nor a <span className="mono">job</span> label. Not a bug to fix; a provenance-only entity is opened rather than guessing a name.</td>
              </tr>
              <tr>
                <td>Two incidents for one alert group</td>
                <td>Should not happen while <span className="mono">groupKey</span> stays the same across notifications. If it does, confirm Alertmanager's own <span className="mono">group_by</span> labels haven't changed between deliveries, since that changes the computed <span className="mono">groupKey</span>.</td>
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
                <td>Per-organization shared secret in <span className="mono">x-landfall-alertmanager-secret</span>. Identifies the organization directly; there is no <span className="mono">:slug</span> path parameter.</td>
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
                <td>202 <span className="mono">{'{outcome:"ignored"}'}</span>, never a 4xx, to avoid a self-inflicted retry storm. A bad secret is the one 401.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
