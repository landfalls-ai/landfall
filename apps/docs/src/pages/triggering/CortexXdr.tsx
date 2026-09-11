import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function CortexXdrTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Cortex XDR</div>
        <h1>Opening a war room from a Cortex XDR incident</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment Cortex XDR's own
          outbound webhook fires. It is not about reading telemetry; if you want the
          investigation agent to query your Cortex XDR alerts/incidents once an incident already
          exists, see <a href="/integrations/cortex-xdr">Connecting Cortex XDR</a> instead. The
          two are independent, and most teams eventually set up both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Cortex XDR</div>
            <div className="fn">incident notification fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Webhook, signed</div>
            <div className="fn">X-XDR-HMAC-SHA256</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Unlike Datadog, Coralogix, CloudWatch, or Sentry — which all share one endpoint
          authenticated by a single bearer ingest token — Cortex XDR <strong>signs</strong> every
          webhook delivery it sends with an HMAC-SHA256 signature, using a secret configured in
          Cortex XDR's own notification settings. Landfall verifies that signature per
          organization, the same dedicated verification mode PagerDuty and GitHub's webhooks
          already use. This is a deliberate design choice, not an oversight: Cortex XDR's own
          incident objects carry a <span className="mono">tags</span> field, which would collide
          with Datadog's own detector on the shared endpoint if Cortex XDR were placed there —
          using its own signed, per-organization route avoids that collision structurally rather
          than by careful ordering.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin seat on your Landfall organization, to set the Cortex XDR webhook signing secret.</li>
          <li>Admin access to Cortex XDR's own <span className="mono">Settings → Configurations → Integrations → External Applications</span> area.</li>
          <li>A Cortex XDR connection already saved in Landfall (see <a href="/integrations/cortex-xdr">Connecting Cortex XDR</a>) — the same connection panel holds the webhook signing secret field.</li>
        </ul>

        <h2 id="webhook-secret">1. Set a webhook signing secret</h2>
        <p>
          In Landfall, open <span className="mono">Settings → Integrations → Cortex XDR</span> and
          fill in the <strong>Webhook signing secret</strong> field with any secret value you
          choose (Cortex XDR does not generate one for you) — this is the same shared secret
          both sides will use to sign/verify deliveries, matching how PagerDuty's own webhook
          signing secret works.
        </p>

        <h2 id="cortex-xdr-webhook">2. Point Cortex XDR at Landfall</h2>
        <p>
          In Cortex XDR, add a new webhook-forwarding External Application pointed at your
          organization's own trigger URL:
        </p>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Menu path</th>
                <td>Cortex XDR → Settings → Configurations → Integrations → External Applications → Add Application → Webhook</td>
              </tr>
              <tr>
                <th>Webhook URL</th>
                <td className="mono">{API_URL}/triggers/cortex-xdr/&lt;your-org-slug&gt;</td>
              </tr>
              <tr>
                <th>Signing secret</th>
                <td>The same value you pasted into Landfall's connection panel in step 1</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Cortex XDR signs every delivery with <span className="mono">X-XDR-HMAC-SHA256</span> —
          an HMAC-SHA256 of the exact request body, using the secret above. Landfall verifies
          this signature before ever looking at the body's shape; an unsigned or wrongly-signed
          delivery is refused with the same uniform 401 every other signed-webhook source in
          Landfall returns, with no hint about which organization it was addressed to.
        </p>

        <h3 id="mapping">What Cortex XDR's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Cortex XDR field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">incident_id</td>
                <td>The attach identity — a repeat delivery for the same incident attaches rather than opening a duplicate.</td>
              </tr>
              <tr>
                <td className="mono">name / incident_name</td>
                <td>The incident title. Falls back to "Cortex XDR incident &lt;id&gt;" if neither is present.</td>
              </tr>
              <tr>
                <td className="mono">severity</td>
                <td>
                  <span className="mono">critical</span> → sev1, <span className="mono">high</span> → sev2,{' '}
                  <span className="mono">medium</span> → sev3, everything else (
                  <span className="mono">low</span>, <span className="mono">informational</span>, unstated) → sev4.
                </td>
              </tr>
              <tr>
                <td className="mono">creation_time</td>
                <td>The incident's occurrence time (epoch milliseconds).</td>
              </tr>
              <tr>
                <td className="mono">status</td>
                <td>A resolved/closed-family status maps this delivery to a recovery rather than a fresh trigger.</td>
              </tr>
              <tr>
                <td className="mono">alert_sources</td>
                <td>Carried as entity hints for the incident's provenance.</td>
              </tr>
              <tr>
                <td className="mono">xdr_url</td>
                <td>A click-through link back to the incident in Cortex XDR, when present.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Every field besides <span className="mono">incident_id</span> is optional in the
          mapping: a wrong field-presence assumption degrades to "field absent, hint not
          derived" rather than a rejected delivery.
        </p>

        <h2 id="test-it">3. Test it</h2>
        <p>
          Cortex XDR's own webhook-forwarding settings don't offer a built-in test-payload
          button, so the fastest check is signing and posting a realistic body yourself:
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`BODY='{
  "incident_id": "7",
  "creation_time": 1700000000000,
  "severity": "high",
  "status": "new",
  "description": "Suspicious PowerShell execution",
  "alert_count": 3,
  "alert_sources": ["XDR Agent"]
}'
SIGNATURE=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "<your webhook signing secret>" | sed 's/^.* //')

curl -i -X POST ${API_URL}/triggers/cortex-xdr/<your-org-slug> \\
  -H "X-XDR-HMAC-SHA256: $SIGNATURE" \\
  -H "Content-Type: application/json" \\
  -d "$BODY"`}
        </CodeBlock>
        <p>
          Opens an incident titled <span className="mono">Cortex XDR incident 7</span> at{' '}
          <span className="mono">sev2</span> (from <span className="mono">high</span>), category
          suggested <span className="mono">security</span>.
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
                  The signature is missing, malformed, doesn't match the configured secret, or
                  the organization slug in the URL is unrecognized — all return the identical
                  uniform response, by design, so the endpoint cannot be used to enumerate which
                  organizations exist.
                </td>
              </tr>
              <tr>
                <td className="mono">422</td>
                <td>The signature verified, but the body carried neither <span className="mono">incident_id</span> nor <span className="mono">creation_time</span> — not a Cortex XDR incident-notification shape Landfall recognizes.</td>
              </tr>
              <tr>
                <td>Signature always fails</td>
                <td>Confirm the secret pasted into Landfall's connection panel and the one configured in Cortex XDR's webhook settings are byte-for-byte identical, with no trailing whitespace.</td>
              </tr>
              <tr>
                <td>A repeat notification opens a second incident instead of attaching</td>
                <td>Should not happen — the same <span className="mono">incident_id</span> always attaches. If it does, check whether Cortex XDR is sending a different <span className="mono">incident_id</span> for what looks like the same underlying detection.</td>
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
                <td className="mono">POST {API_URL}/triggers/cortex-xdr/&lt;org-slug&gt;</td>
              </tr>
              <tr>
                <th>Auth</th>
                <td>
                  <span className="mono">X-XDR-HMAC-SHA256: &lt;hex digest&gt;</span> — an
                  HMAC-SHA256 of the raw request body, keyed by your organization's Cortex XDR
                  webhook signing secret; not the shared bearer ingest token
                </td>
              </tr>
              <tr>
                <th>Set the secret</th>
                <td>Settings → Integrations → Cortex XDR → Webhook signing secret</td>
              </tr>
              <tr>
                <th>Category</th>
                <td>Every Cortex XDR-sourced incident is auto-suggested <span className="mono">security</span></td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>Attaches to the existing incident for the same <span className="mono">incident_id</span>, or opens a new one</td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422 after a verified signature with no recognizable shape, no incident created; an unsigned or wrongly-signed request is a uniform 401</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
