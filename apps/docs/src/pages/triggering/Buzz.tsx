import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

// Buzz triggering page (feature 20260905-104436-buzz-acp-integration, FR-023; constitution
// v1.2.0 item 3). Its own dedicated page per the operator directive recorded in nav.ts: each
// integration gets its own triggering doc. Buzz workflows cannot sign requests, so this route
// uses the per-organization secret header, the same model as Opsgenie and Alertmanager.
export function BuzzTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Buzz</div>
        <h1>Opening a war room from a Buzz message</h1>
        <p className="lead">
          This page is about opening an incident automatically from Buzz: a reaction on a message,
          a keyword, or a workflow someone runs by hand. It is not about the Landfall agent inside
          Buzz or posting updates into a channel; for those see{' '}
          <a href="/integrations/buzz">Connecting Buzz</a>. The two are independent, and most
          teams eventually set up both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Buzz workflow</div>
            <div className="fn">reaction or message trigger</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">call_webhook</div>
            <div className="fn">Buzz's trigger fields</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          A Buzz workflow is a small YAML definition attached to a channel. Its{' '}
          <span className="mono">call_webhook</span> action posts to an external URL with the
          fields Buzz exposes for the triggering message: the channel id, the message id, the
          author's public key, the text, the timestamp and, for a reaction trigger, the emoji.
          Landfall has a dedicated route for it,{' '}
          <span className="mono">POST /triggers/buzz/&lt;org-slug&gt;</span>, authenticated by a
          per-organization secret you issue in Landfall and send in a header. Buzz cannot sign
          requests, so the secret is the credential; it is separate from your ingest token and
          from every other provider's secret, and rotating it affects nothing else.
        </p>
        <p>
          Each distinct Buzz message opens exactly one incident. If the workflow fires twice for
          the same message, the second delivery attaches to the incident that already exists
          instead of opening another. Landfall never posts back from this route; when the channel
          updates integration is connected, the war-room link arrives as a reply in the
          originating thread through that path.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin seat on your Landfall organization, to issue the Buzz trigger secret.</li>
          <li>Owner or admin rights on the Buzz channel: saving a workflow that calls an external URL needs that authority.</li>
          <li>Buzz Desktop or the <span className="mono">buzz</span> CLI to create the workflow.</li>
        </ul>

        <h2 id="issue-secret">1. Issue the trigger secret</h2>
        <p>
          In Landfall, open <span className="mono">Settings → Integrations → Buzz</span> and press{' '}
          <strong>Issue trigger secret</strong>. It is shown once; Landfall keeps only a hash.
          Issuing again replaces it immediately.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Settings → Integrations → Buzz</div>
            </div>
            <div className="screenshot-pending">
              <span className="icon">🖼</span>
              <span className="label">The Buzz panel's trigger section showing the webhook URL and a freshly issued secret with a copy button.</span>
            </div>
          </div>
          <figcaption>The trigger section of the Buzz panel, showing the webhook URL and a freshly issued secret with a copy button.</figcaption>
        </figure>

        <h2 id="workflow">2. Create the workflow in Buzz</h2>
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
          <span className="mono">trigger: "message_posted"</span> in the body. Only the fields
          above exist on Buzz's trigger; an unknown template variable is sent as literal text.
        </p>

        <h2 id="what-landfall-does">3. What Landfall does with it</h2>
        <ul>
          <li>Opens an incident titled from the first line of the message, at severity 3 by default, or severity 2 when the text contains P1, sev1, outage or down; a severity proposal is recorded so a human decides.</li>
          <li>Records the message as the incident's first timeline entry with a link back to it in Buzz.</li>
          <li>Rejects any call without the secret, or with a wrong one, with a uniform response and an audit entry that does not reveal why.</li>
        </ul>

        <h2 id="try-it">Try it from a terminal</h2>
        <CodeBlock title="Terminal · Worked example">
          <span>{`curl -sS -X POST "${API_URL}/triggers/buzz/<org-slug>" \\
  -H "x-landfall-buzz-secret: <secret>" \\
  -H "content-type: application/json" \\
  --data '{"channel_id":"<channel-id>","message_id":"<64-hex>","author_pubkey":"<64-hex>","text":"P1: checkout is down","timestamp":1757000000,"emoji":"🚨","trigger":"reaction_added"}'`}</span>
        </CodeBlock>
        <p>
          The response names the outcome (<span className="mono">opened</span> the first time,{' '}
          <span className="mono">attached</span> when you repeat it) and the war-room URL.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
