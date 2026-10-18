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
          A Cortex XDR incident notification can open a Landfall incident, already suggested as a
          security incident, or attach to the one it opened before. It is not about reading
          telemetry; see <a href="/integrations/cortex-xdr">Connecting Cortex XDR</a>. The signing
          secret lives on that same connection, so save the connection first.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Cortex XDR</div>
            <div className="fn">incident notification</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Webhook, signed</div>
            <div className="fn">X-XDR-HMAC-SHA256</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Datadog, Coralogix, CloudWatch and Sentry share one endpoint authenticated by a single
          bearer ingest token. Cortex XDR has its own route,{' '}
          <span className="mono">POST {API_URL}/triggers/cortex-xdr/&lt;your-org-slug&gt;</span>,
          and Landfall expects every delivery to carry an{' '}
          <span className="mono">X-XDR-HMAC-SHA256</span> header: an HMAC-SHA256 of the exact request
          body, as a hex digest, keyed with a signing secret you set on both sides.
        </p>
        <p>
          Landfall checks that header against your organization&apos;s Cortex XDR signing secrets
          before it reads the body. A body is recognized when it has an{' '}
          <span className="mono">incident_id</span> and a numeric{' '}
          <span className="mono">creation_time</span>. The <span className="mono">incident_id</span>{' '}
          is the attach identity: a repeat delivery for the same incident attaches to the open
          incident instead of opening a duplicate.
        </p>
        <div className="callout warn">
          <span className="callout-label">Not yet checked against a live delivery</span>
          <p style={{ margin: 0 }}>
            This route has not been tested against a real Cortex XDR delivery. Landfall expects the
            signature as a bare hex digest with no prefix, and Palo Alto&apos;s webhook documentation does
            not describe this header. The field names in the table below also wait on a real capture.
            Before you rely on this route, check that your tenant&apos;s webhook sends the header. A
            delivery without it is refused with 401.
          </p>
        </div>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>An admin on your Landfall organization, to set the signing secret.</li>
          <li>
            A Cortex XDR connection already saved in Landfall; see{' '}
            <a href="/integrations/cortex-xdr">Connecting Cortex XDR</a>. The same panel holds the
            webhook signing secret field.
          </li>
          <li>
            Admin access in Cortex XDR to{' '}
            <span className="mono">Settings → Configurations → Integrations → External Applications</span>{' '}
            and <span className="mono">Settings → Configurations → General → Notifications</span>.
          </li>
        </ul>

        <h2 id="webhook-secret">1. Set the webhook signing secret</h2>
        <p>
          Choose a long random value. Both sides use this one shared secret to sign and verify
          deliveries.
        </p>
        <CodeBlock title="Terminal">{`openssl rand -hex 32`}</CodeBlock>
        <p>
          In Landfall, open <strong>Integrations → Context sources → Cortex XDR</strong>, paste the
          value into <strong>Webhook signing secret</strong>, and click{' '}
          <strong>Save integration</strong>. Saving replaces the whole connection and checks the key
          again, so enter the API key, API key ID, tenant API base URL and key type again in the same
          save; Landfall never shows stored secrets back.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · Integrations · Cortex XDR</div>
            </div>
            <img
              src="/images/cortex-xdr/connect-panel.jpg"
              alt="Landfall's Cortex XDR panel, Not connected, with the API key and API key ID shown as dots, Tenant API base URL https://api-acme.xdr.us.paloaltonetworks.com, API key type standard, and the Webhook signing secret field below them, still empty."
              loading="lazy"
            />
          </div>
          <figcaption>
            The Webhook signing secret field sits below the API key type. In this picture it is still
            empty and shows its placeholder; the API key and key ID are masked.
          </figcaption>
        </figure>

        <h2 id="cortex-xdr-webhook">2. Point Cortex XDR at Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Settings → Configurations → Integrations → External Applications → Add Application → Webhook</h3>
            <p>
              Enter your organization&apos;s trigger URL, below, and connect the application. Where
              the form offers a signing secret, use the value from step 1.
            </p>
          </li>
          <li>
            <h3>Settings → Configurations → General → Notifications → Add Forwarding Configuration</h3>
            <p>
              Forward cases, narrow the scope with filters if you want only some of them to open a
              war room, turn on <strong>Webhook</strong>, and pick the application you added in the
              previous step.
            </p>
          </li>
        </ol>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Webhook URL</th>
                <td className="mono">{API_URL}/triggers/cortex-xdr/&lt;your-org-slug&gt;</td>
              </tr>
              <tr>
                <th>Signing secret</th>
                <td>The value you saved in Landfall in step 1</td>
              </tr>
              <tr>
                <th>Forwarding</th>
                <td>Cases, with the Webhook option on and your new application selected</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="mapping">What Cortex XDR&apos;s fields become</h3>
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
                <td>The attach identity: a repeat delivery for the same incident attaches instead of opening a duplicate.</td>
              </tr>
              <tr>
                <td className="mono">name / incident_name</td>
                <td>The incident title, or &quot;Cortex XDR incident &lt;id&gt;&quot; when neither is present.</td>
              </tr>
              <tr>
                <td className="mono">severity</td>
                <td>
                  <span className="mono">critical</span> is sev1, <span className="mono">high</span> is
                  sev2, <span className="mono">medium</span> is sev3, and everything else (
                  <span className="mono">low</span>, <span className="mono">informational</span>, or no
                  value) is sev4.
                </td>
              </tr>
              <tr>
                <td className="mono">creation_time</td>
                <td>When the incident says the problem started (epoch milliseconds).</td>
              </tr>
              <tr>
                <td className="mono">status</td>
                <td>A status starting with <span className="mono">resolved</span> or <span className="mono">closed</span> makes the delivery a recovery instead of a new trigger.</td>
              </tr>
              <tr>
                <td className="mono">description</td>
                <td>The incident&apos;s summary line, when present.</td>
              </tr>
              <tr>
                <td className="mono">alert_sources</td>
                <td>Kept as hints about where the incident came from.</td>
              </tr>
              <tr>
                <td className="mono">xdr_url</td>
                <td>A link back to the incident in Cortex XDR, when present.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Only <span className="mono">incident_id</span> and <span className="mono">creation_time</span>{' '}
          are required. Any other missing field is simply left out.
        </p>

        <h2 id="test-it">3. Test it</h2>
        <p>Sign and post a realistic body yourself:</p>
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
          Landfall answers <span className="mono">201</span> with{' '}
          <span className="mono">&quot;outcome&quot;: &quot;opened&quot;</span>, and the Incidents
          list shows <span className="mono">Cortex XDR incident 7</span> at sev2, suggested as{' '}
          <span className="mono">security</span>. Post the same body again and the answer is{' '}
          <span className="mono">200</span> with <span className="mono">&quot;attached&quot;</span>.
          Change <span className="mono">status</span> to <span className="mono">resolved</span>, sign
          it again, and the answer is <span className="mono">200</span> with{' '}
          <span className="mono">&quot;recorded&quot;</span>.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <p>
          While the Landfall incident is open, every delivery with the same{' '}
          <span className="mono">incident_id</span> attaches to it and is added to its timeline as a
          repeat. A delivery whose status starts with <span className="mono">resolved</span> or{' '}
          <span className="mono">closed</span> is recorded on the open incident as a recovery. It never
          closes the incident; resolving it is your call.
        </p>
        <p>
          Once the Landfall incident is resolved, a new delivery for the same{' '}
          <span className="mono">incident_id</span> opens a new incident, and a recovery with no open
          incident is ignored.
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
                  The signature is missing, malformed or does not match a configured secret, or the
                  organization slug in the URL is unknown. All of these get the same uniform response,
                  by design, so the endpoint cannot reveal which organizations exist.
                </td>
              </tr>
              <tr>
                <td className="mono">422</td>
                <td>
                  The signature verified, but the body was missing{' '}
                  <span className="mono">incident_id</span> or a numeric{' '}
                  <span className="mono">creation_time</span>, so it is not a Cortex XDR incident
                  notification Landfall recognizes.
                </td>
              </tr>
              <tr>
                <td>The signature always fails</td>
                <td>
                  Check that the secret in Landfall and the one in Cortex XDR are identical, with no
                  trailing whitespace. A changed secret can take up to a minute to take effect.
                </td>
              </tr>
              <tr>
                <td>A repeat notification opens a second incident instead of attaching</td>
                <td>
                  This happens when the first Landfall incident is already resolved. Otherwise it
                  should not: the same <span className="mono">incident_id</span> always attaches. If
                  it does, check whether Cortex XDR is sending a different{' '}
                  <span className="mono">incident_id</span> for what looks like the same detection.
                </td>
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
                  <span className="mono">X-XDR-HMAC-SHA256: &lt;hex digest&gt;</span>, an HMAC-SHA256 of
                  the raw request body keyed by your organization&apos;s Cortex XDR webhook signing
                  secret (not the shared bearer ingest token)
                </td>
              </tr>
              <tr>
                <th>Issue or rotate</th>
                <td>
                  You choose the secret. Set it in Integrations → Context sources → Cortex XDR →
                  Webhook signing secret and in Cortex XDR. Each saved Cortex XDR connection can hold
                  one, and a delivery matching any of them is accepted.
                </td>
              </tr>
              <tr>
                <th>Recognized by</th>
                <td>
                  The URL path, then <span className="mono">incident_id</span> and a numeric{' '}
                  <span className="mono">creation_time</span> in the body
                </td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td><span className="mono">incident_id</span>, while the Landfall incident is open</td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>
                  Opens a new incident, attaches to the open one for the same{' '}
                  <span className="mono">incident_id</span>, or records a recovery. An active{' '}
                  <a href="/administration#maintenance-windows">maintenance window</a> that covers a
                  new trigger opens nothing. Never closes an incident.
                </td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>
                  422 after a verified signature with no recognizable shape, no incident created; an
                  unsigned or wrongly signed request is a uniform 401
                </td>
              </tr>
              <tr>
                <th>Category</th>
                <td>Every Cortex XDR incident is suggested as <span className="mono">security</span></td>
              </tr>
              <tr>
                <th>Incident badge</th>
                <td>
                  <span className="mono">cortex-xdr</span>, the raw source name, until the Incidents
                  list has a label for it
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Cortex XDR uses the same trigger pipeline as every other source; see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
