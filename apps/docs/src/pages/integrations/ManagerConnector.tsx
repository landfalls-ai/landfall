// The hosted manager connector (feature 042, org-agnostic address feature 086, brain tools
// specs/20261002-second-brain-vault): a read-only remote MCP server an assistant connects to.
//
// 2026-10-06 (docs structure pass): Integration page template, feature variant. The #incident-memory
// id is linked from /architecture/org-memory and the web app and must stay; the empty
// #second-brain span keeps links made before the 2026-10-20 rename working. Only the two
// incident memory pictures exist; the assistant-side screens stay text until they are captured.
//
// 2026-10-06 (landing review, D12): the page names Claude only. No ChatGPT read of a brief is on
// record (specs/042-manager-incident-companion/tasks.md T064 is open, and MCP_CHATGPT_COMPAT is off
// in production), and neither is a phone (T062). Name another host here only once its live check
// is recorded.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function ManagerConnectorDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · AI assistants</div>
        <h1>The manager connector (remote MCP)</h1>
        <p className="lead">
          Point Claude at your Landfall organization and ask, in plain language, what is burning
          now, what happened before and what is waiting on a
          decision. It is a <strong>read-only lens</strong>: nothing you ask can approve, run or
          page anything, and its one optional write changes no incident state.
        </p>
        <ul>
          <li>
            <strong>As a source</strong>: your assistant reads incidents, briefs, open decisions,
            and incident memory. It takes one connection you
            sign in to and approve in Landfall.
          </li>
          <li>
            <strong>Writes (optional)</strong>: one acknowledgement ("leadership has seen this")
            that changes no incident state, only if you tick it when you approve.
          </li>
          <li>
            <strong>As a trigger</strong>: not applicable. The connector cannot open an incident.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your assistant</div>
            <div className="fn">Claude</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Connector address</div>
            <div className="fn">sign in and approve in Landfall</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Landfall</div>
            <div className="fn">read-only answers for one organization</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          The connector is a remote MCP server, and Landfall is its own OAuth authorization server
          for it. Your assistant registers itself, sends you to Landfall's ordinary sign-in for
          your organization, and after you approve, holds a credential for that one organization
          (or one incident). Every request re-reads the grant and your membership, so a revoked
          connection or a departed member loses access at once.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A Landfall account that is a member of the organization. The connector signs you in
            with whatever method your organization already uses.
          </li>
          <li>An AI assistant that supports remote MCP connectors, such as Claude.</li>
        </ul>

        <h2 id="add">1. Add it in your assistant</h2>
        <ol className="steps">
          <li>
            <h3>Copy your organization's connector address</h3>
            <p>
              It is your API base URL plus your organization's slug:{' '}
              <span className="mono">{API_URL}/o/&lt;your-org&gt;/mcp</span>. Landfall shows it,
              with a <strong>Copy</strong> button, under{' '}
              <strong>Your settings → Connected assistants</strong>.
            </p>
          </li>
          <li>
            <h3>Add it in your assistant's connector settings</h3>
            <p>
              In Claude: <span className="mono">Settings → Connectors → Add custom connector</span>.
              Paste the address; registration and discovery are automatic. These steps are written
              for Claude; another assistant that supports remote MCP connectors takes the same
              address.
            </p>
          </li>
          <li>
            <h3>Sign in and approve</h3>
            <p>
              Your browser opens Landfall's sign-in for that organization, then a page titled{' '}
              <strong>Connect an assistant to &lt;your organization&gt;</strong>. It says what the
              connection would cover (every incident in the organization, or one incident), what
              it may read, and where your access would be delivered. Landfall cannot verify the
              app's own name, so decline if you do not recognize that destination. If the
              assistant asks for the acknowledgement permission, it is a separate checkbox,
              unchecked by default. Click <strong>Approve</strong>.
            </p>
          </li>
          <li>
            <h3>Or use the org-agnostic address</h3>
            <p>
              <span className="mono">{API_URL}/mcp</span> works for any Landfall organization, with
              no slug to look up. Add it the same way. After you sign in, the approval page asks{' '}
              <strong>Which organization?</strong> if you belong to more than one, and skips the
              question if you belong to only one. It is the same connector underneath, with the
              same read-only guarantees.
            </p>
          </li>
          <li>
            <h3>Pin a connection to one incident</h3>
            <p>
              A connection can also cover a <em>single incident</em>:{' '}
              <span className="mono">{API_URL}/o/&lt;your-org&gt;/i/&lt;number&gt;/mcp</span>. Use
              it to share exactly one investigation with someone who should see nothing else. A
              pinned connection sees that incident only, and the organization-wide memory
              reads are refused for it.
            </p>
          </li>
        </ol>

        <h2 id="ask">2. Ask it</h2>
        <ul>
          <li>
            <strong>Now:</strong> &ldquo;What incidents are ongoing?&rdquo; · &ldquo;How bad is the
            checkout incident, and who&apos;s on it?&rdquo; · &ldquo;What&apos;s waiting on a
            decision?&rdquo; Served by the live incident list, the manager brief and the open
            decisions view. The brief includes a paragraph written to be forwarded to stakeholders
            as it is.
          </li>
          <li>
            <strong>The past:</strong> &ldquo;What incidents did we have last month?&rdquo; ·
            &ldquo;How was the CDN outage closed out?&rdquo; Closed and resolved investigations
            are listed newest first, over a time window you name (90 days by default), and a closed
            incident&apos;s brief leads with the outcome: when it closed, and how.
          </li>
          <li>
            <strong>The organization&apos;s memory:</strong> &ldquo;Have we had payments problems
            before?&rdquo; · &ldquo;What do we know about our CDN vendor?&rdquo; Answered from the
            memory built out of past incidents. Every entry carries a confidence label, and a
            working theory is never presented as an established fact.
          </li>
        </ul>

        <span id="second-brain" />
        <h2 id="incident-memory">3. Read incident memory</h2>
        <p>
          The same connector lets an assistant or a coding agent read{' '}
          <a href="/architecture/org-memory#vault">incident memory</a>: what your organization
          has learned from its incidents, as pages that link to each other and quote the findings
          they rest on. Incident memory learns by itself after every resolved incident. A manager asks an
          assistant what the company knows about a service; an investigator&apos;s coding agent
          reads the lessons about the code it is about to change. Both read the same pages a
          person reads in the Wiki view and in a downloaded vault.
        </p>
        <ol className="steps">
          <li>
            <h3>Incident memory → Connect</h3>
            <p>
              In the left menu, open <strong>Incident memory</strong>, open{' '}
              <strong>Use elsewhere</strong> and choose <strong>Connect</strong>. The dialog shows your organization's connector address and
              the steps for an assistant and for a coding agent.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Incident memory · Connect</div>
                </div>
                <img
                  src="/images/second-brain/connect-dialog.jpg"
                  alt="The Connect to incident memory dialog in the Acme sample organization: a line saying the connection reads incident memory and cannot change it, the connector address https://api.landfalls.ai/o/acme/mcp with a Copy button, and the tabs Claude app, Claude Code and Other, with the three steps for the Claude app showing."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Connect dialog in the Acme sample organization, opened from{' '}
                <strong>Use elsewhere</strong>. The address already carries the organization&apos;s
                slug and has its own <strong>Copy</strong> button, and the Claude Code tab holds the
                command.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>In your coding agent</h3>
            <p>In Claude Code, run this command with your organization&apos;s address:</p>
            <CodeBlock title="Terminal">{`claude mcp add --transport http landfall ${API_URL}/o/<your-org>/mcp`}</CodeBlock>
            <p>
              Sign in to Landfall and approve the connection when the agent asks. Other agents that
              support remote MCP servers take the same address.
            </p>
          </li>
          <li>
            <h3>Read what it reads</h3>
            <p>
              Incident memory tools return the same pages the <strong>Wiki</strong> tab shows: each page's
              properties, its text, and what links to it and from it.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Incident memory · Wiki</div>
                </div>
                <img
                  src="/images/second-brain/wiki-lesson.jpg"
                  alt="The Wiki tab of incident memory in the Acme sample organization, open on the lesson A connection pool of zero crash-loops checkout-api, with its properties table, the page tree on the left and the Linked from, Links to and Local graph panels on the right."
                  loading="lazy"
                />
              </div>
              <figcaption>
                One lesson page in the Acme sample organization. <span className="mono">brain_read</span>{' '}
                returns this page as Markdown: the properties table, the text, the findings it
                quotes and the Linked from and Links to lists.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h3>What the four incident memory tools do</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tool</th>
                <th>What it returns</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">brain_index</span>
                </td>
                <td>
                  The place to start. An overview of incident memory: its top-level pages, and for each
                  folder how many pages it holds and the first few, each with a one-line summary.
                  Asked for one folder, it lists that folder a part at a time.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">brain_search</span>
                </td>
                <td>The pages that match a question, each with the passage that matched.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">brain_read</span>
                </td>
                <td>
                  One page as Markdown: its properties, its text, the findings it quotes, what it
                  links to and what links to it. A long page comes in parts, each naming where the
                  next one starts. A path that does not exist answers with the nearest matches.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">brain_recent_changes</span>
                </td>
                <td>What was learned, refined or retired lately, newest first.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          All four are read-only, and a page path is the only handle: no result carries an internal
          identifier. A client that supports prompts is also offered three of incident memory&apos;s
          skills as prompts (<span className="mono">brain-query</span>,{' '}
          <span className="mono">brain-health</span>, <span className="mono">brain-review</span>),
          which tell it to start at the index, cite the page and the quoted finding, and say when
          incident memory does not know. Incident memory tools need an organization-wide connection.
        </p>

        <h2 id="result">What it looks like</h2>
        <p>
          Your assistant answers in its own chat, naming incidents by their human-readable id
          (like <span className="mono">Acme 42</span>). Raw identifiers never appear.
        </p>
        <p>
          In an assistant that shows interactive answers (Claude, and other hosts that support
          MCP Apps), three answers arrive as Landfall cards inside the conversation instead of
          text. Each card is read only and draws from the answer it came with; its buttons only
          ask the connector again or open Landfall in your browser.
        </p>
        <ul>
          <li>
            <strong>Open incidents</strong> (<span className="mono">list_incidents</span>): one
            card per ongoing incident with its severity, status, how long it has been open and how
            many people have worked in it. <strong>Show the room</strong> opens that incident&apos;s
            room card in place.
          </li>
          <li>
            <strong>The room</strong> (<span className="mono">get_room</span>): how the incident
            stands, what is established and what is still open, who is in the room with each
            person&apos;s latest contribution to the shared context and where it stands, and the
            last few things that happened. <strong>Refresh</strong> asks again.
          </li>
          <li>
            <strong>The canvas</strong> (<span className="mono">get_incident_status</span>): the
            incident&apos;s widgets, drawn as the war room draws them, with a{' '}
            <strong>Refresh</strong> that reads them again for you.
          </li>
        </ul>
        <figure>
          <img
            src="/images/manager-connector/app-incidents-light.png"
            alt="The Open incidents card: four incidents, each with a severity stripe, its id and title, status, how long it has been open and how many people worked in it, with Show the room and Open in Landfall buttons"
            width="640"
            height="900"
            loading="lazy"
          />
          <figcaption>Ask what is burning now, and the answer is a card per incident.</figcaption>
        </figure>
        <figure>
          <img
            src="/images/manager-connector/app-room-light.png"
            alt="The room card for one incident: severity and status, focus, what is established and what is open, who is in the room with each person's latest contribution marked admitted or staged, and the latest timeline rows, with Refresh and Open in Landfall"
            width="640"
            height="900"
            loading="lazy"
          />
          <figcaption>
            The room card: what the room has established, what is still open, and what each
            person last added.
          </figcaption>
        </figure>
        <p>
          <a href="/claude-desktop#chat">Using the Claude desktop app with Landfall</a> shows all
          three cards, light and dark, next to the Code tab&apos;s{' '}
          <span className="mono">/landfall</span> console.
        </p>

        <h2 id="what-assistant-reads">What a connected assistant can read</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tool</th>
                <th>What comes back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">list_incidents</span>
                </td>
                <td>The ongoing incidents you may see, by their human-readable ids</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">get_incident_status</span>
                </td>
                <td>One incident's lifecycle, severity, phase and elapsed time</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">get_room</span>
                </td>
                <td>
                  One incident's room: status, focus, what is established and open, who is in it
                  with their latest contribution, and the last few timeline rows
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">get_manager_brief</span>
                </td>
                <td>
                  What is affected, how bad, how long, whether it is contained, who is on it, what
                  is waiting on a decision, what is still unknown, and a paragraph safe to send to
                  stakeholders
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">list_open_decisions</span>
                </td>
                <td>What is waiting on a human decision; each is actionable only in the war room</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">get_investigation_summary</span>,{' '}
                  <span className="mono">read_shared_context</span>
                </td>
                <td>
                  For engineers: the phase, findings, leading hypothesis, recent timeline and
                  suggested fixes. Content the room judged wrong is left out
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">list_closed_incidents</span>
                </td>
                <td>Past incidents, newest first, within a time window</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">get_org_history</span>
                </td>
                <td>Memory related to one incident's subject, and in which past incident it came up</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">query_org_memory</span>,{' '}
                  <span className="mono">get_org_memory_summary</span>
                </td>
                <td>What the organization's memory says about a topic, and an overview of what it holds</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">get_business_status</span>
                </td>
                <td>
                  Which parts of the business open incidents affect right now, worst first, with how
                  badly and which incidents. Shown only when business impact is switched on, and only
                  to organization-wide connections.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">brain_index</span>, <span className="mono">brain_search</span>,{' '}
                  <span className="mono">brain_read</span>,{' '}
                  <span className="mono">brain_recent_changes</span>
                </td>
                <td>Incident memory's pages (see section 3)</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">get_signal_catalog</span>,{' '}
                  <span className="mono">query_signals</span>
                </td>
                <td>
                  The telemetry sources connected for the incident's organization, and one read
                  from one of them through Landfall's credential proxy
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">describe_widget_types</span>
                </td>
                <td>What each canvas widget type is for and the data it renders</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span> answer only on a connection pinned to one
          incident; they read the same catalog Beacon and every joined agent use (see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>). The memory and
          Incident memory reads answer only on an organization-wide connection.
        </p>

        <h2 id="trigger">Opening incidents from the manager connector</h2>
        <p>
          Not applicable. The connector is a read-only lens: it cannot open an incident, page
          anyone or change severity. Declare an incident in Landfall, or connect a{' '}
          <a href="/architecture/integrations#incident-triggering">triggering integration</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Can't finish connecting?</span>
          <ul style={{ margin: 0 }}>
            <li>
              On the org-agnostic address, <strong>Approve</strong> stays disabled until you pick
              an organization under <strong>Which organization?</strong>.
            </li>
            <li>
              The page says you don&apos;t belong to an organization yet: the account you signed in
              with is not a member of any organization.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but a question is refused?</span>
          <ul style={{ margin: 0 }}>
            <li>
              <span className="mono">not permitted: this connection is scoped to one incident</span>:
              incident memory questions need the organization address.
            </li>
            <li>
              <span className="mono">not permitted: incident-scoped session required</span>:
              telemetry questions need a connection pinned to one incident.
            </li>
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
                <td>Organization address</td>
                <td>
                  <span className="mono">{API_URL}/o/&lt;your-org&gt;/mcp</span>
                </td>
              </tr>
              <tr>
                <td>Org-agnostic address</td>
                <td>
                  <span className="mono">{API_URL}/mcp</span>; the organization is chosen when you
                  approve
                </td>
              </tr>
              <tr>
                <td>Incident-pinned address</td>
                <td>
                  <span className="mono">{API_URL}/o/&lt;your-org&gt;/i/&lt;number&gt;/mcp</span>
                </td>
              </tr>
              <tr>
                <td>Sign-in</td>
                <td>Your organization's ordinary sign-in, then the approval page</td>
              </tr>
              <tr>
                <td>Credential</td>
                <td>
                  Short-lived, pinned to one organization (or one incident), and revocable at any
                  time
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Read-only. The one optional write is an acknowledgement that changes no incident
                  state, granted only when you tick it
                </td>
              </tr>
              <tr>
                <td>Never</td>
                <td>
                  Approves a fix, runs anything, changes a severity, pages anyone, posts in the war
                  room or messages a stakeholder. A suggested fix is applied by a person outside
                  Landfall and recorded in the room
                </td>
              </tr>
              <tr>
                <td>Identifiers</td>
                <td>
                  Incidents by human-readable id only; no result carries a raw identifier
                </td>
              </tr>
              <tr>
                <td>Incident memory tools</td>
                <td>
                  <span className="mono">brain_index</span>, <span className="mono">brain_search</span>,{' '}
                  <span className="mono">brain_read</span>,{' '}
                  <span className="mono">brain_recent_changes</span>; organization-wide connections
                  only
                </td>
              </tr>
              <tr>
                <td>Prompts</td>
                <td>
                  <span className="mono">brain-query</span>, <span className="mono">brain-health</span>,{' '}
                  <span className="mono">brain-review</span>, for clients that support prompts
                </td>
              </tr>
              <tr>
                <td>Membership</td>
                <td>Re-checked on every request; a departed member loses access immediately</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  <strong>Your settings → Connected assistants</strong>, then{' '}
                  <strong>Revoke</strong> on the connection
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
