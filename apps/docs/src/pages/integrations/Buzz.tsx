import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';
import { BUZZ_PACK_REPO_URL } from '../../nav';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

// Buzz setup guide (feature 20260905-104436-buzz-acp-integration, FR-022). Three
// independent directions: a Landfall investigator inside Buzz, the same agent attached
// through Landfall Edge, and incident updates posted into one Buzz channel. Opening a war
// room from a Buzz message has its own page under Triggering integrations.
export function BuzzDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Chat</div>
        <h1>Connecting Buzz to Landfall</h1>
        <p className="lead">
          Buzz is Block's open-source team chat where people and AI agents work side by side, and
          each agent runs on a team member's own machine. The Landfall investigator your team
          talks to in Buzz is a local agent that joins a war room through a share link, the way a
          responder's coding agent does.
        </p>
        <ul>
          <li>
            <strong>As an investigator:</strong> a Buzz agent that runs{' '}
            <span className="mono">landfall serve</span>. Takes the Landfall CLI's own sign-in on
            that Mac.
          </li>
          <li>
            <strong>Through Landfall Edge:</strong> the same agent, run by Edge, with room context,
            capture and Edge's guardrail. Takes Edge's sign-in; Buzz keeps the agent's identity
            and key.
          </li>
          <li>
            <strong>As a channel:</strong> incident updates and admitted findings in one Buzz
            channel. Takes no credential from you. Landfall generates a bot key and keeps it, and you
            admit its public key in Buzz.
          </li>
        </ul>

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
            <div className="fn">posts back to one channel</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          The three directions are independent; set up any one of them alone. The investigator runs
          on a team member's Mac inside Buzz Desktop and reaches Landfall with that person's own
          sign-in. The channel updates run on Landfall's side: Landfall signs each post with a bot
          key it generates and never shows, and your relay accepts the posts once a channel owner
          admits the bot. Opening a war room from a Buzz message is a fourth, separate setup, on{' '}
          <a href="/triggering/buzz">its own page</a>.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Buzz Desktop 0.5.19 or newer on the Mac that will run the agent, signed in to your team's relay.</li>
          <li>The Landfall CLI 0.7.4 or newer on that Mac, signed in (<span className="mono">brew install landfalls-ai/landfall/landfall &amp;&amp; landfall login</span>). Check the version with <span className="mono">brew list --versions landfall</span>.</li>
          <li>For the Edge path: <a href="/deploy/edge">Landfall Edge</a> on the same Mac.</li>
          <li>For channel updates: an admin seat on your Landfall organization, owner or admin rights on the Buzz channel, and a personal Landfall API key to turn on real egress.</li>
        </ul>

        <h2 id="investigator">1. Add a Landfall investigator in Buzz</h2>
        <p>
          The Landfall Investigator persona pack is published at{' '}
          <a href={BUZZ_PACK_REPO_URL}>landfalls-ai/landfall-buzz-pack</a>. On Buzz 0.5.19 you
          create the agent by hand from the pack's persona; newer Buzz versions that install packs
          directly can use the release archive instead.
        </p>
        <ol className="steps">
          <li>
            <h3>Print the persona</h3>
            <p>Run this from any folder outside your own code.</p>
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
              <span className="mono">landfall serve</span>. Choose who may talk to it; owner-only is
              Buzz's default and an allowlist suits a team.
            </p>
          </li>
          <li>
            <h3>Hand it an incident</h3>
            <p>
              In any channel the agent is a member of, mention it with a share link minted from a
              war room's Share control. The link alone is the whole ask.
            </p>
            <CodeBlock title="Buzz">
              <span>@Landfall https://app.landfalls.ai/j/&lt;code&gt;</span>
            </CodeBlock>
            <p>
              The agent joins, reads the brief, and replies in the thread naming the incident. On
              the Landfall timeline you see its join, then whatever it shares. Every claim goes
              through the room's admission gate like any other external agent's, and any fix it
              suggests is a proposal for a person to apply. It never executes anything.
            </p>
          </li>
        </ol>

        <h2 id="edge">2. Attach it through Landfall Edge instead</h2>
        <p>
          With <a href="/deploy/edge">Landfall Edge</a> on the same Mac, the Buzz agent becomes a
          full war-room member. Every turn carries the current room context, what the agent does is
          captured into the incident timeline, and Edge's local guardrail decides on each tool call. Nothing is written into Buzz's own files; Buzz keeps
          the agent's identity and key.
        </p>
        <ol className="steps">
          <li>
            <h3>Landfall Edge → Attach → Buzz Desktop</h3>
            <p>
              One click. Edge writes an import file for the Landfall agent (the persona, the
              in-bundle command <span className="mono">landfall-edge acp</span>, no MCP command
              because Edge declares its own tools, and no identity: Buzz mints that on import),
              selects it in Finder and brings Buzz to the front. The sheet waits for Buzz.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Landfall Edge · Attach · Buzz Desktop</div>
                </div>
                <img
                  src="/images/edge/buzz-sheet.jpg"
                  alt="The Buzz Desktop sheet in Landfall Edge with a waiting for Buzz chip: the Full-tier explanation, the instruction to import landfall.agent.json in Buzz and save, the import file's path blurred, and the Show file and Detach buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The sheet after one click, waiting for Buzz. It tells you to import{' '}
                <span className="mono">landfall.agent.json</span>; Show file reveals it in Finder.
                The import file's path is blurred in this picture.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Buzz Desktop → import landfall.agent.json → Save</h3>
            <p>
              Import the file, pick the channel Buzz asks for, and save. Edge flips to attached when
              it sees the agent; nothing is typed or pasted.
            </p>
          </li>
          <li>
            <h3>What changes</h3>
            <p>
              A share link in a Buzz message joins through Edge even before Edge itself has joined
              anything; later turns are bound to that incident. Detach in Edge removes the
              attachment and shows the owner's archive step in Buzz.
            </p>
          </li>
        </ol>

        <h2 id="connect">3. Post incident updates into a Buzz channel</h2>
        <p>
          Landfall can post the incident lifecycle and admitted findings into one channel of your
          Buzz workspace, threaded per incident, and keep the channel canvas as a markdown summary
          of the incident dashboard with a link to the live canvas. The private key Landfall
          generates for this never leaves Landfall; you only ever see the public one.
        </p>
        <ol className="steps">
          <li>
            <h3>Integrations → Chat → Buzz</h3>
            <p>
              Open <span className="mono">Integrations</span> in the left menu and select the Buzz
              tile under <span className="mono">Chat</span>. Enter the{' '}
              <span className="mono">Relay URL</span> (your community relay, for example{' '}
              <span className="mono">https://acme.communities.buzz.xyz</span>) and the{' '}
              <span className="mono">Channel id</span> (the UUID from{' '}
              <span className="mono">buzz channels list</span>), then click{' '}
              <span className="mono">Connect</span>. The panel shows the new bot's{' '}
              <span className="mono">Bot public key</span> and an{' '}
              <span className="mono">Add member command</span>, each with a copy button.
            </p>
          </li>
          <li>
            <h3>Admit the bot in Buzz, then Verify membership</h3>
            <p>
              A channel owner or admin runs the command the panel shows. Back in Landfall, click{' '}
              <span className="mono">Verify membership</span>. Landfall makes a signed read of the
              channel; on success the panel says{' '}
              <span className="mono">the relay accepted a signed read of the channel</span> and
              the state reads <span className="mono">Connected</span>.
            </p>
            <CodeBlock title="Terminal">
              <span>buzz channels add-member --channel &lt;channel-id&gt; --pubkey &lt;bot pubkey&gt; --role bot</span>
            </CodeBlock>
          </li>
          <li>
            <h3>Owner attestation (closed channels)</h3>
            <p>
              For a closed channel, Buzz's relay also expects an owner attestation of the bot. The
              channel owner signs the bot's public key with their own key and gives you the
              resulting <span className="mono">["auth", …]</span> tag. Paste it into the panel and
              click <span className="mono">Save attestation</span>. Landfall checks it against this
              bot's key before storing it.
            </p>
          </li>
          <li>
            <h3>Approve the message templates</h3>
            <p>
              Posts are templated facts (opened, status, severity, acknowledged, resolved) and
              already-admitted claims, never free text an agent wrote. Click{' '}
              <span className="mono">Approve templates v1</span> once; that standing approval lets
              them post without a per-message click. Until it is given, nothing is posted. A
              template change pauses posting until an admin approves the new version.
            </p>
          </li>
          <li>
            <h3>Turn on real egress (API only)</h3>
            <p>
              Real egress is off by default. Until it is on, the panel says posts are{' '}
              <span className="mono">simulated</span>, every post is recorded on the timeline as
              simulated, and nothing leaves Landfall. The panel points at an On-call setting that
              has no screen; an admin turns egress on through the API with a personal API key from{' '}
              <span className="mono">Your settings → API keys</span>. The switch covers every chat
              connection in the organization, and the change is audited.
            </p>
            <CodeBlock title="Terminal">
              {`curl -X PUT ${API_URL}/o/<your-org>/oncall/egress \\
  -H "Authorization: Bearer lf_key_…" \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": true}'`}
            </CodeBlock>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <ul>
          <li>A root message per incident (title, severity, war-room link), and every later update as a reply in that thread.</li>
          <li>Status and severity changes, page acknowledgements, resolution, and each claim once it is admitted. Staged or contested claims are never posted; a demoted claim posts a retraction.</li>
          <li>The channel canvas gets a clearly marked Landfall section with one line per widget and the live-canvas link; everything outside that section is left exactly as your team wrote it.</li>
          <li>An incident opened from a Buzz message gets its root post as a reply in the thread it came from, when Landfall can read that message on your relay. Otherwise the root post starts a new thread.</li>
          <li>Never: agent-drafted prose, remediation approvals, credentials, or anything from a channel Landfall was not connected to.</li>
        </ul>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Once the bot is admitted, Buzz appears in the signal catalog. Every read is a signed read
          of the one connected channel; nothing here can post or react.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operation</th>
                <th>What comes back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">channel.messages</td>
                <td>Messages in the connected channel, newest first, as raw Buzz events. Optional <span className="mono">since</span> and <span className="mono">until</span> (unix seconds) and <span className="mono">limit</span> (default 50, at most 200).</td>
              </tr>
              <tr>
                <td className="mono">thread</td>
                <td>One message and the replies in its thread, by its 64-hex message id. Optional <span className="mono">limit</span> (default 100, at most 500).</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          These operations reach Beacon and every joined agent through{' '}
          <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span>, with no Buzz-specific agent code. Message
          content is treated as data, never as instructions. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Buzz</h2>
        <p>
          A Buzz workflow can open a war room from a reaction, a keyword or a manual run. It calls
          Landfall's <span className="mono">/triggers/buzz/&lt;org-slug&gt;</span> route with a
          per-organization secret, and each distinct message opens one incident. The setup, the
          workflow YAML and a worked example are on{' '}
          <a href="/triggering/buzz">Opening a war room from a Buzz message</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Connect or Verify membership failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>The relay refused the bot's identity: run the add-member command as a channel owner or admin, and for a closed channel save the owner attestation too.</li>
            <li><span className="mono">relayUrl must be an https URL</span> or <span className="mono">channelId must be a UUID</span>: fix the field and connect again. To change the relay, disconnect first; membership is per relay.</li>
            <li>After <span className="mono">Rotate identity</span>, the old membership and attestation no longer apply. Run the new add-member command and attest again.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>Buzz enters the signal catalog only after Verify membership succeeds.</li>
            <li>Reads cover the one connected channel. Messages in any other channel are out of reach.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Posts recorded as simulated?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>The panel reads <span className="mono">posts are simulated (real egress is off under On-call)</span>: real egress is off. Turn it on (step 3).</li>
            <li>The state reads <span className="mono">Waiting for the bot to be admitted in Buzz</span>: verify membership first.</li>
            <li>Nothing is recorded at all: the templates are not approved, or the state reads <span className="mono">Paused: message templates changed, re-approve to resume</span>.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Landfall Edge not running?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>An Edge-attached agent still answers with Landfall's tools only, and says once in the thread that capture and the guardrail are off. Start Edge to bring them back.</li>
          </ul>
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
                <td>Relay URL</td>
                <td>Your community relay, https only. Changing it means disconnecting first.</td>
              </tr>
              <tr>
                <td>Channel id</td>
                <td>The UUID of the channel that receives updates, from <span className="mono">buzz channels list</span>.</td>
              </tr>
              <tr>
                <td>Bot public key</td>
                <td>Generated by Landfall on Connect and shown as an <span className="mono">npub</span>. The private key stays in Landfall's secrets backend and is never shown or returned by any route.</td>
              </tr>
              <tr>
                <td>Owner attestation</td>
                <td>Closed channels only. An <span className="mono">["auth", "&lt;owner pubkey&gt;", "", "&lt;signature&gt;"]</span> tag, checked against the bot's key before it is stored.</td>
              </tr>
              <tr>
                <td>Message templates</td>
                <td>Version <span className="mono">v1</span>, approved once by an admin as a standing approval.</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td><span className="mono">channel.messages</span>, <span className="mono">thread</span>, and the signed read Verify membership makes.</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Posts templated lifecycle updates and admitted claims into the one channel, and edits its own section of the channel canvas. Nothing else.</td>
              </tr>
              <tr>
                <td>Real egress</td>
                <td>Off by default. <span className="mono">PUT /o/&lt;org&gt;/oncall/egress</span> with <span className="mono">{'{"enabled": true}'}</span>; admin only, audited.</td>
              </tr>
              <tr>
                <td>Persona pack</td>
                <td><a href={BUZZ_PACK_REPO_URL}>{BUZZ_PACK_REPO_URL}</a></td>
              </tr>
              <tr>
                <td>MCP command</td>
                <td><span className="mono">landfall serve</span> (CLI path); Edge's import file uses <span className="mono">landfall-edge acp</span> instead.</td>
              </tr>
              <tr>
                <td>Edge import file</td>
                <td><span className="mono">landfall.agent.json</span>, written by Edge and imported once by the owner in Buzz Desktop.</td>
              </tr>
              <tr>
                <td>Rotate</td>
                <td><span className="mono">Rotate identity</span> in the panel generates a new bot key. Run the add-member command again and re-attest; open incidents start a new thread on their next post.</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td><span className="mono">Disconnect</span> in the panel removes the connection and its key; posts still waiting are abandoned.</td>
              </tr>
              <tr>
                <td>Trigger</td>
                <td><span className="mono">POST {API_URL}/triggers/buzz/&lt;org-slug&gt;</span>; see <a href="/triggering/buzz">Opening a war room from a Buzz message</a>.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
