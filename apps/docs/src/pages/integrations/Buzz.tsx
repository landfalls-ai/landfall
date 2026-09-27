import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';
import { BUZZ_PACK_REPO_URL } from '../../nav';

// Buzz setup guide (feature 20260905-104436-buzz-acp-integration, FR-022; constitution v1.2.0
// item 1). Three independent directions, each its own section: a Landfall investigator agent
// inside Buzz (the persona pack, or Landfall Edge fronting it), incident updates posted into a
// Buzz channel, and, on its own page under Triggering integrations, a Buzz workflow opening a
// war room. Screenshots are captured in the deployed walkthrough and replace the pending
// placeholders below (T073).
export function BuzzDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Chat</div>
        <h1>Connecting Buzz to Landfall</h1>
        <p className="lead">
          Buzz is Block's open-source team chat where humans and AI agents work side by side, and
          each agent runs on a team member's own machine. That fits Landfall well: the investigator
          your team talks to in Buzz is a local agent that joins a Landfall war room through a share
          link, exactly like a responder's coding agent does. This guide covers three independent
          things: putting a Landfall investigator in a Buzz channel, attaching it through Landfall
          Edge for room context and capture, and posting incident updates into a channel. Opening a
          war room from a Buzz message has its own page under{' '}
          <a href="/triggering/buzz">Triggering integrations → Buzz</a>.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Buzz Desktop</div>
            <div className="fn">runs the agent locally</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall CLI or Edge</div>
            <div className="fn">joins the war room</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">timeline, findings, proposals</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Buzz Desktop 0.5.19 or newer on the Mac that will run the agent, signed in to your team's relay.</li>
          <li>The Landfall CLI 0.7.4 or newer on that Mac, signed in (<span className="mono">brew install landfalls-ai/landfall/landfall &amp;&amp; landfall login</span>). Check the version with <span className="mono">brew list --versions landfall</span>.</li>
          <li>For the channel updates section: an admin seat on your Landfall organization, and owner or admin rights on the Buzz channel you want updates in.</li>
        </ul>

        <h2 id="investigator">1. A Landfall investigator in a Buzz channel</h2>
        <p className="lead">
          The Landfall Investigator persona pack is published at{' '}
          <a href={BUZZ_PACK_REPO_URL}>landfalls-ai/landfall-buzz-pack</a>. On Buzz 0.5.19 you
          create the agent by hand from the pack's persona; newer Buzz versions that install
          packs directly can use the release archive instead.
        </p>
        <ol className="steps">
          <li>
            <h3>Print the persona</h3>
            <CodeBlock title="Terminal">
              <span>git clone {BUZZ_PACK_REPO_URL}.git</span>
              {'\n'}
              <span>/Applications/Buzz.app/Contents/MacOS/buzz pack inspect ./landfall-buzz-pack</span>
            </CodeBlock>
          </li>
          <li>
            <h3>Buzz Desktop → Agents → New agent</h3>
            <p>
              Name it <strong>Landfall</strong>, paste the persona body (everything after the
              frontmatter in <span className="mono">agents/landfall-investigator.persona.md</span>)
              as its instructions, and set the <strong>MCP command</strong> to{' '}
              <span className="mono">landfall serve</span>. Choose who may talk to it; owner-only
              is Buzz's default and an allowlist suits a team.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Buzz Desktop → Agents → New agent</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">Buzz Desktop's create-agent form with the name Landfall, the persona pasted as instructions, and the MCP command set to landfall serve.</span>
                </div>
              </div>
              <figcaption>Buzz Desktop's create-agent form with the name Landfall, the persona pasted as instructions, and the MCP command set to landfall serve.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Hand it an incident</h3>
            <p>
              In any channel the agent is a member of, mention it with a share link minted from a
              war room's Share control. The link alone is the whole ask.
            </p>
            <CodeBlock title="Buzz">
              <span>@Landfall https://app.landfalls.ai/j/abc123</span>
            </CodeBlock>
            <p>
              The agent joins, reads the brief, and replies in the thread naming the incident. On
              the Landfall timeline you see its join, then whatever it shares; every claim goes
              through the room's admission gate like any other external agent's, and any fix it
              suggests is a proposal for a human to apply. It never executes anything.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Buzz channel thread</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">A Buzz thread where a member posted a share link and the Landfall agent replied with the incident name and the first line of the brief.</span>
                </div>
              </div>
              <figcaption>A Buzz thread where a member posted a share link and the Landfall agent replied with the incident name and the first line of the brief.</figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="edge">2. Attach through Landfall Edge instead</h2>
        <p className="lead">
          With <a href="/deploy/edge">Landfall Edge</a> on the same Mac, the Buzz agent becomes a
          full war-room member rather than a chatbot with tools: every turn carries the current
          room context, what the agent does is captured into the incident timeline, and Edge's
          local guardrail decides on each tool call. Nothing is written into Buzz's own files;
          Buzz keeps the agent's identity and key.
        </p>
        <ol className="steps">
          <li>
            <h3>Landfall Edge → Attach → Buzz Desktop</h3>
            <p>
              One click. Edge writes an import file for the Landfall agent (the persona, the
              in-bundle command <span className="mono">landfall-edge acp</span>, no MCP command
              because Edge declares its own tools, and no identity: Buzz mints that on import),
              selects it in Finder and brings Buzz to the front. In Buzz, import{' '}
              <span className="mono">landfall.agent.json</span>, pick the channel Buzz asks for,
              Save. Edge flips to attached when it sees the agent; nothing is typed or pasted.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Landfall Edge → Attach → Buzz Desktop</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">Edge's Attach page with the Buzz Desktop sheet open: one sentence, the import file's path, a Show file button.</span>
                </div>
              </div>
              <figcaption>The Attach page in Landfall Edge with the Buzz Desktop sheet open: one sentence, the import file's path and a Show file button.</figcaption>
            </figure>
          </li>
          <li>
            <h3>What changes</h3>
            <p>
              A share link in a Buzz message joins through Edge even before Edge itself has
              joined anything; later turns are bound to that incident. If Edge is not running,
              the agent still answers with Landfall's tools only and says once, in the thread,
              that capture and the guardrail are off. Detach from Edge removes the attachment
              and shows the owner's archive step in Buzz.
            </p>
          </li>
        </ol>

        <h2 id="channel-updates">3. Incident updates in a Buzz channel</h2>
        <p className="lead">
          Landfall can post the incident lifecycle (opened, status changes, acknowledgement,
          resolution) and admitted findings into one channel of your Buzz workspace, threaded per
          incident, and keep the channel canvas as a markdown summary of the incident dashboard
          with a link to the live canvas. Landfall generates its own Buzz identity for this; the
          private key never leaves Landfall and you only ever see the public one.
        </p>
        <ol className="steps">
          <li>
            <h3>Settings → Integrations → Chat → Buzz</h3>
            <p>
              Enter the relay address and the channel id (from{' '}
              <span className="mono">buzz channels list</span>), then Connect. Landfall shows the
              new bot identity as an <span className="mono">npub</span>.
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
                  <span className="label">Landfall's Buzz connection panel after Connect: the generated npub with a copy button, the add-member command, the attestation field, and the standing-approval checkbox.</span>
                </div>
              </div>
              <figcaption>Landfall's Buzz connection panel after Connect: the generated npub with a copy button, the add-member command, the attestation field and the standing-approval checkbox.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Admit the bot in Buzz</h3>
            <p>
              A channel owner or admin adds the identity as a bot member (the panel shows the
              exact command with a copy button). For a closed channel, Buzz's relay also expects an
              owner attestation of the bot identity; produce it with your owner identity and paste
              the resulting <span className="mono">auth</span> tag into the panel's attestation
              field. Then press Verify: Landfall confirms it can see the channel.
            </p>
            <CodeBlock title="Terminal">
              <span>buzz channels add-member --channel &lt;channel-id&gt; --pubkey &lt;bot pubkey&gt; --role bot</span>
            </CodeBlock>
          </li>
          <li>
            <h3>Approve the message templates, then turn on real egress</h3>
            <p>
              Posts are templated facts and already-admitted claims, never free text an agent
              wrote, so you approve the templates once as a standing approval; a template change
              pauses posting until an admin approves the new version. Real egress is off by
              default: until you switch it on under On-call → Real egress, every post is recorded
              on the timeline as simulated and nothing leaves Landfall.
            </p>
          </li>
        </ol>

        <h2 id="what-appears">What appears in the channel, and what does not</h2>
        <ul>
          <li>A root message per incident (title, severity, war-room link), and every later update as a reply in that thread.</li>
          <li>Status and severity changes, page acknowledgements, resolution, and each claim once it is admitted. Staged or contested claims are never posted; a demoted claim posts a retraction.</li>
          <li>The channel canvas gets a clearly delimited Landfall section with one line per widget and the live-canvas link; everything outside that section is left exactly as your team wrote it.</li>
          <li>Never: agent-drafted prose, remediation approvals, credentials, or anything from a channel Landfall was not connected to.</li>
        </ul>

        <h2 id="agent-reads">What the investigation agent can read</h2>
        <p>
          Once connected, Buzz appears in the investigator's signal catalog like any other source:
          the agent can read the messages around a triggering message and its thread through the
          same credential proxy every provider uses, with no Buzz-specific agent code. See the{' '}
          <a href="/architecture/integrations">Integrations architecture</a> page for how that
          discovery works.
        </p>

        <h2 id="reference">Reference</h2>
        <ul>
          <li>Persona pack: <a href={BUZZ_PACK_REPO_URL}>{BUZZ_PACK_REPO_URL}</a></li>
          <li>Opening a war room from Buzz: <a href="/triggering/buzz">Triggering integrations → Buzz</a></li>
          <li>Landfall Edge: <a href="/deploy/edge">Deploy Landfall Edge</a></li>
          <li>Rotate the bot identity any time from the same panel; open incidents start a new thread on their next post.</li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
