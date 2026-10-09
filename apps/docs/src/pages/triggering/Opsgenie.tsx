import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function OpsgenieTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Opsgenie</div>
        <h1>Opening a war room from an Opsgenie alert</h1>
        <p className="lead">
          An Opsgenie Webhook integration posts each alert action to Landfall. A{' '}
          <strong>Create</strong> opens a war room, or attaches to the open one for the same alert;{' '}
          <strong>Acknowledge</strong> and <strong>Close</strong> are recorded on that room. This
          page is not about the API key; see{' '}
          <a href="/integrations/opsgenie">Connecting Opsgenie</a>. The two are independent.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Opsgenie</div>
            <div className="fn">alert action</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Webhook integration</div>
            <div className="fn">secret in a header</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Opsgenie posts to <span className="mono">{API_URL}/triggers/opsgenie</span>, one URL for
          every organization. Each delivery carries your organization's webhook secret in the{' '}
          <span className="mono">x-landfall-opsgenie-secret</span> header. Landfall keeps only the
          secret's SHA-256 hash and finds your organization from it; nothing in the body decides
          the organization.
        </p>
        <p>
          Landfall reads the body's <span className="mono">action</span> and{' '}
          <span className="mono">alert.alertId</span>. It acts on Create, Acknowledge and Close and
          accepts every other action without doing anything. Every follow-up attaches by the
          Opsgenie alert id.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin on your Landfall organization, to issue the secret.</li>
          <li>An Opsgenie account that can add a Webhook integration.</li>
          <li>
            <span className="mono">curl</span> and <span className="mono">jq</span> for step 1.
          </li>
        </ul>

        <h2 id="issue-secret">1. Issue a webhook secret</h2>
        <p>
          There is no button for this yet, so an admin issues it with one API call. The secret is
          shown once; Landfall keeps only its hash. Issuing again replaces it, and the old secret
          stops working at once.
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org-slug>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org-slug>/triggers/opsgenie-secret \\
  -H "Authorization: Bearer $SESSION"`}
        </CodeBlock>
        <p>
          The answer is <span className="mono">{'{"secret":"<64 hex characters>"}'}</span>. Keep it
          for the next step.
        </p>

        <h2 id="opsgenie-webhook">2. Point Opsgenie at Landfall</h2>
        <p>
          In Opsgenie, open <strong>Settings → Integrations → Add integration → Webhook</strong>{' '}
          and point it at Landfall with the secret as a custom header:
        </p>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Webhook URL</th>
                <td className="mono">{API_URL}/triggers/opsgenie</td>
              </tr>
              <tr>
                <th>Header name</th>
                <td className="mono">x-landfall-opsgenie-secret</td>
              </tr>
              <tr>
                <th>Header value</th>
                <td>The secret from step 1</td>
              </tr>
              <tr>
                <th>Actions to forward</th>
                <td>
                  Create, Acknowledge and Close. Landfall ignores any other action it receives.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="actions">What each action does</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Opsgenie action</th>
                <th>In Landfall</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">Create</td>
                <td>
                  Opens a war room when the alert has no room, or its room is no longer open. When
                  its room is still open, attaches to it and writes nothing.
                </td>
              </tr>
              <tr>
                <td className="mono">Acknowledge</td>
                <td>
                  Appends <span className="mono">opsgenie.alert.acknowledged</span> to the alert's
                  room.
                </td>
              </tr>
              <tr>
                <td className="mono">Close</td>
                <td>
                  Appends <span className="mono">opsgenie.alert.closed</span>. It does{' '}
                  <strong>not</strong> close the war room.
                </td>
              </tr>
              <tr>
                <td>Any other action</td>
                <td>Accepted and ignored.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="mapping">What Opsgenie's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Opsgenie field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">alert.alertId</td>
                <td>The attach identity. A delivery without it is accepted and ignored.</td>
              </tr>
              <tr>
                <td className="mono">alert.message</td>
                <td>
                  The incident title. Without one, <span className="mono">Opsgenie alert</span>.
                </td>
              </tr>
              <tr>
                <td className="mono">alert.priority</td>
                <td>
                  Severity: <span className="mono">P1</span> → sev1,{' '}
                  <span className="mono">P2</span> → sev2, anything else or none → sev3.
                </td>
              </tr>
              <tr>
                <td className="mono">alert.tags</td>
                <td>
                  The first non-empty tag names the affected service.{' '}
                  <span className="mono">service:checkout</span> resolves to that service; a bare tag
                  such as <span className="mono">prod</span> does not.
                </td>
              </tr>
              <tr>
                <td className="mono">alert.source</td>
                <td>
                  The service when there are no tags, and part of the summary line{' '}
                  <span className="mono">Opsgenie alert (&lt;source&gt;): &lt;title&gt;</span>.
                </td>
              </tr>
              <tr>
                <td className="mono">alert.updatedAt, alert.createdAt</td>
                <td>
                  When an Acknowledge or Close is recorded as having happened; the time Landfall
                  received it when neither is usable.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="test-it">3. Test it</h2>
        <p>Post a Create the way Opsgenie would:</p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers/opsgenie \\
  -H "x-landfall-opsgenie-secret: <your secret>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "action": "Create",
    "alert": {
      "alertId": "a1b2c3d4-0000-4000-8000-000000000000",
      "message": "Checkout latency above SLO",
      "priority": "P2",
      "source": "acme-monitoring",
      "tags": ["service:checkout"]
    }
  }'`}
        </CodeBlock>
        <p>
          The answer is <span className="mono">202</span> with{' '}
          <span className="mono">{'{"outcome":"opened","incidentId":"<id>"}'}</span>. The room is
          titled <span className="mono">Checkout latency above SLO</span> at sev2 and appears in
          your Incidents list with an <strong>Opsgenie</strong> source badge. Send the same body
          again and the outcome is <span className="mono">attached</span>, with the same incident
          id.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <ul>
          <li>
            <strong>Attach identity</strong>: the Opsgenie alert id. A Create for an alert whose
            room is still open attaches to it and writes nothing.
          </li>
          <li>
            <strong>Fires again later</strong>: a Create for an alert whose room is no longer open
            opens a new room.
          </li>
          <li>
            <strong>Acknowledge</strong>: recorded on the alert's room. One for an alert that never
            opened a room is accepted and recorded in the audit log as{' '}
            <span className="mono">opsgenie.action.ignored</span>.
          </li>
          <li>
            <strong>Maintenance windows</strong>: a Create that matches an active maintenance
            window opens no room.
          </li>
          <li>
            <strong>Recovery</strong>: a Close is recorded as{' '}
            <span className="mono">opsgenie.alert.closed</span> and the room stays open until a
            person closes it.
          </li>
        </ul>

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
                  The header is missing, or its value is not the latest secret. Issuing a secret
                  again replaces the old one, so paste the new value into Opsgenie.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">202</span> with <span className="mono">ignored</span>
                </td>
                <td>
                  An action Landfall does not act on, a body without{' '}
                  <span className="mono">alert.alertId</span>, or an Acknowledge or Close for an
                  alert that never opened a room.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">202</span> with <span className="mono">attached</span>
                </td>
                <td>The alert's room is still open; nothing new was written.</td>
              </tr>
              <tr>
                <td className="mono">400</td>
                <td>The body is not valid JSON. It is refused before the secret is checked.</td>
              </tr>
              <tr>
                <td className="mono">429</td>
                <td>More than 60 deliveries a minute came from one address.</td>
              </tr>
              <tr>
                <td className="mono">503</td>
                <td>
                  Landfall could not open the room or record the action. Opsgenie retries it.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="callout warn">
          <span className="callout-label">Why every delivery gets a 202, even ones Landfall ignores</span>
          <p style={{ margin: 0 }}>
            Opsgenie retries a non-2xx delivery with backoff and eventually disables the webhook.
            Landfall answers <span className="mono">202</span> to every authenticated delivery,
            including an action it does not act on, so an odd payload never turns into an endless
            retry loop. The one exception is <span className="mono">503</span>, where a retry is
            the right answer.
          </p>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Endpoint</td>
                <td className="mono">POST {API_URL}/triggers/opsgenie</td>
              </tr>
              <tr>
                <td>Auth</td>
                <td>
                  A per-organization shared secret in the{' '}
                  <span className="mono">x-landfall-opsgenie-secret</span> header. Landfall stores
                  only its SHA-256 hash.
                </td>
              </tr>
              <tr>
                <td>Issue or rotate</td>
                <td>
                  <span className="mono">POST /o/&lt;your-org-slug&gt;/triggers/opsgenie-secret</span>,
                  admin only. Shown once; issuing again replaces it immediately.
                </td>
              </tr>
              <tr>
                <td>Recognized by</td>
                <td>
                  <span className="mono">action</span> and{' '}
                  <span className="mono">alert.alertId</span>.
                </td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>
                  The Opsgenie alert id (<span className="mono">alert.alertId</span>).
                </td>
              </tr>
              <tr>
                <td>Each delivery</td>
                <td>
                  <span className="mono">202</span> with <span className="mono">outcome</span>{' '}
                  <span className="mono">opened</span>, <span className="mono">attached</span>,{' '}
                  <span className="mono">recorded</span>, <span className="mono">ignored</span> or{' '}
                  <span className="mono">suppressed</span>.
                </td>
              </tr>
              <tr>
                <td>Rejected payloads</td>
                <td>
                  <span className="mono">401</span>, identical for every secret problem;{' '}
                  <span className="mono">400</span> for a body that is not JSON; a body over 512 KB
                  is refused; <span className="mono">429</span> above 60 a minute from one address;{' '}
                  <span className="mono">503</span> for a failure on Landfall's side.
                </td>
              </tr>
              <tr>
                <td>Incident badge</td>
                <td>Opsgenie</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          trigger source shares one pipeline.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
