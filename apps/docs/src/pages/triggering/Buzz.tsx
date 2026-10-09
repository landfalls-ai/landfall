import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

// Buzz triggering page (feature 20260905-104436-buzz-acp-integration, FR-023). Buzz
// workflows cannot sign requests, so this route uses a per-organization secret header,
// the same model as Opsgenie and Alertmanager.
export function BuzzTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Buzz</div>
        <h1>Opening a war room from a Buzz message</h1>
        <p className="lead">
          A Buzz workflow opens a Landfall war room from a message: a reaction on it, a keyword in
          it, or a workflow someone runs by hand. It is not about the Landfall agent inside Buzz or
          posting updates into a channel; see <a href="/integrations/buzz">Connecting Buzz</a>.
          The two are independent.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Buzz</div>
            <div className="fn">reaction or message trigger</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">call_webhook</div>
            <div className="fn">x-landfall-buzz-secret</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          A Buzz workflow is a small YAML definition attached to a channel. Its{' '}
          <span className="mono">call_webhook</span> step posts to{' '}
          <span className="mono">{API_URL}/triggers/buzz/&lt;org-slug&gt;</span> with the fields
          Buzz exposes for the triggering message. Buzz cannot sign a request, so the credential is
          a per-organization secret sent in the <span className="mono">x-landfall-buzz-secret</span>{' '}
          header. It is separate from your ingest token and from every other provider's secret,
          and the slug in the URL must be the secret's own organization. Landfall reads the body
          as JSON or as a form and needs two fields from it,{' '}
          <span className="mono">channel_id</span> and <span className="mono">message_id</span>.
          The Buzz message id is the attach identity: one message opens one incident.
        </p>
        <p>
          This route never posts back to Buzz. When channel updates are connected, the war-room
          link arrives as a reply in the originating thread through that path.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin on your Landfall organization, with a personal API key from <span className="mono">Your settings → API keys</span>, to issue the trigger secret.</li>
          <li>Owner or admin rights on the Buzz channel: saving a workflow that calls an external URL needs that authority.</li>
          <li>Buzz Desktop or the <span className="mono">buzz</span> CLI to create the workflow.</li>
          <li>Optional: <a href="/integrations/buzz#connect">channel updates</a> connected, for the reply with the room link.</li>
        </ul>

        <h2 id="issue-secret">1. Issue the trigger secret</h2>
        <p>
          The secret has no button in the app yet. An admin issues it through the API:
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST ${API_URL}/o/<your-org>/triggers/buzz-secret \\
  -H "Authorization: Bearer lf_key_…"`}
        </CodeBlock>
        <p>
          The response is <span className="mono">{'{ "secret": "<64 hex characters>" }'}</span>,
          shown exactly once. Landfall keeps only its SHA-256 hash. Issuing again replaces it at
          once, and the previous secret stops working. Each issue is audited. When channel updates
          are connected, the Buzz panel under <span className="mono">Integrations → Chat → Buzz</span>{' '}
          then reads <span className="mono">(issued)</span> in its Trigger from Buzz section, next
          to the webhook path.
        </p>

        <h2 id="workflow">2. Point Buzz at Landfall</h2>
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
                <td className="mono">{API_URL}/triggers/buzz/&lt;org-slug&gt;</td>
              </tr>
              <tr>
                <td>Method</td>
                <td className="mono">POST</td>
              </tr>
              <tr>
                <td>Header</td>
                <td><span className="mono">x-landfall-buzz-secret: &lt;secret from step 1&gt;</span></td>
              </tr>
              <tr>
                <td>Trigger</td>
                <td><span className="mono">reaction_added</span> with an emoji filter, or <span className="mono">message_posted</span> with a text filter</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          The example below opens a war room when someone reacts with 🚨 to a message. Replace the
          slug and the secret, then save it on the channel.
        </p>
        <CodeBlock title="workflow.yaml">
          <span>{`name: "Open a Landfall war room"
trigger:
  on: reaction_added
  filter: "trigger.emoji == '🚨'"
steps:
  - id: open
    action: call_webhook
    url: "${API_URL}/triggers/buzz/<org-slug>"
    method: POST
    headers:
      x-landfall-buzz-secret: "<secret from Landfall>"
      content-type: "application/json"
    body:
      channel_id: "{{trigger.channel_id}}"
      message_id: "{{trigger.message_id}}"
      author_pubkey: "{{trigger.author}}"
      text: "{{trigger.text}}"
      timestamp: "{{trigger.timestamp}}"
      emoji: "{{trigger.emoji}}"
      trigger: "reaction_added"`}</span>
        </CodeBlock>
        <CodeBlock title="Terminal">
          <span>buzz workflows create --channel &lt;channel-id&gt; --yaml "$(cat workflow.yaml)"</span>
        </CodeBlock>
        <p>
          For a keyword trigger use <span className="mono">on: message_posted</span> with a filter
          such as <span className="mono">str_contains(trigger.text, 'P1')</span> and set{' '}
          <span className="mono">trigger: "message_posted"</span> in the body. Only the fields above
          exist on Buzz's trigger; an unknown template variable is sent as literal text.
        </p>

        <h3 id="mapping">What Buzz's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Buzz field</th>
                <th>In Landfall</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">text</td>
                <td>The title, <span className="mono">Buzz: &lt;first line&gt;</span>, cut at 120 characters. The message is kept on the timeline up to 8 KiB.</td>
              </tr>
              <tr>
                <td className="mono">text</td>
                <td>The proposed severity: sev2 when the text contains P1, sev1, outage or down as a word, sev3 otherwise. It is recorded as a proposal, so a person decides.</td>
              </tr>
              <tr>
                <td className="mono">message_id</td>
                <td>The attach identity. Required.</td>
              </tr>
              <tr>
                <td className="mono">channel_id</td>
                <td>Required. Kept on the trigger entry and in its link back to the message.</td>
              </tr>
              <tr>
                <td className="mono">author_pubkey</td>
                <td>Recorded on the trigger entry. <span className="mono">author</span> is read when it is missing.</td>
              </tr>
              <tr>
                <td className="mono">timestamp</td>
                <td>The time on the trigger entry, sent in unix seconds. The delivery time when it is missing.</td>
              </tr>
              <tr>
                <td className="mono">emoji, trigger</td>
                <td>Kept with the raw delivery.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="test-it">3. Test it</h2>
        <p>
          React with 🚨 to a message in the channel, or send the same body from a terminal:
        </p>
        <CodeBlock title="Terminal · Worked example">
          <span>{`curl -sS -X POST "${API_URL}/triggers/buzz/<org-slug>" \\
  -H "x-landfall-buzz-secret: <secret>" \\
  -H "content-type: application/json" \\
  --data '{"channel_id":"<channel-id>","message_id":"<64-hex>","author_pubkey":"<64-hex>","text":"P1: checkout is down","timestamp":1757000000,"emoji":"🚨","trigger":"reaction_added"}'`}</span>
        </CodeBlock>
        <p>
          The response names the outcome, <span className="mono">opened</span> the first time and{' '}
          <span className="mono">attached</span> when you repeat it, with the incident id and the
          war-room URL. In Landfall, a new incident titled{' '}
          <span className="mono">Buzz: P1: checkout is down</span> appears in the Incidents list at a
          proposed sev2, and its first timeline entry is the Buzz message.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <p>
          The attach identity is the Buzz message id. If the workflow fires again for the same
          message while its incident is open, the delivery attaches to that incident and records a
          repeat on its timeline instead of opening another. Once that incident is resolved or
          archived, the same message opens a new one. Buzz sends no recovery, so Landfall never
          resolves an incident from Buzz; a person does.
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
                <td className="mono">401 {'{"error":"unauthorized"}'}</td>
                <td>The secret is missing or wrong, or the slug in the URL is not the secret's organization. The reason goes to the audit log only. Issue a new secret if in doubt.</td>
              </tr>
              <tr>
                <td className="mono">200 {'{"outcome":"ignored"}'}</td>
                <td>The body had no <span className="mono">channel_id</span> or no <span className="mono">message_id</span>. Check the workflow's body map.</td>
              </tr>
              <tr>
                <td className="mono">503 {'{"error":"unavailable"}'}</td>
                <td>Landfall failed while opening or attaching. Buzz retries a failed call; a retry is safe because the message id attaches it.</td>
              </tr>
              <tr>
                <td className="mono">200 {'{"outcome":"suppressed", …}'}</td>
                <td>An active maintenance window covers this delivery, so no room opens. See <a href="/administration#maintenance-windows">Maintenance windows</a>.</td>
              </tr>
              <tr>
                <td>429</td>
                <td>More than 60 calls a minute to this route.</td>
              </tr>
              <tr>
                <td>413</td>
                <td>The body is over 256 KiB.</td>
              </tr>
              <tr>
                <td>The title reads <span className="mono">{'Buzz: {{trigger.text}}'}</span></td>
                <td>The workflow used a variable Buzz does not have, and Buzz sent it as literal text. Use only the fields in the example.</td>
              </tr>
              <tr>
                <td>No reply with the room link in Buzz</td>
                <td>Channel updates are not connected, the templates are not approved, or real egress is off. See <a href="/integrations/buzz#connect">Connecting Buzz</a>.</td>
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
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Endpoint</td>
                <td className="mono">POST {API_URL}/triggers/buzz/&lt;org-slug&gt;</td>
              </tr>
              <tr>
                <td>Auth</td>
                <td>Per-organization shared secret in <span className="mono">x-landfall-buzz-secret</span>. The slug must be the secret's organization.</td>
              </tr>
              <tr>
                <td>Issue or rotate</td>
                <td><span className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/buzz-secret</span>, admin only. Shown once; issuing again replaces it.</td>
              </tr>
              <tr>
                <td>Recognized by</td>
                <td>A body, JSON or form, with <span className="mono">channel_id</span> and <span className="mono">message_id</span>.</td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>The Buzz message id.</td>
              </tr>
              <tr>
                <td>Each delivery</td>
                <td>Opens an incident, or attaches a repeat to the open one for the same message, unless a maintenance window suppresses it. At most 60 a minute and 256 KiB each.</td>
              </tr>
              <tr>
                <td>Rejected payloads</td>
                <td>A missing or wrong secret, or a slug that is not the secret's organization, gets a uniform 401. The reason is recorded in the audit log only. A body without the two ids is accepted and ignored.</td>
              </tr>
              <tr>
                <td>Incident badge</td>
                <td>The source reads <span className="mono">buzz</span>.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          trigger shares one pipeline.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
