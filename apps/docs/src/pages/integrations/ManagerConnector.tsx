import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function ManagerConnectorDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · AI assistants</div>
      <h1>The manager connector: your incidents, from your phone</h1>
      <p className="lead">
        Point Claude (mobile or desktop) or ChatGPT at your Landfall organization and ask, in
        plain language, what an engineer would otherwise have to summarize for you: what&apos;s
        burning right now, what happened last month, whether we&apos;ve seen this before, and
        what&apos;s waiting on a decision. It is a <strong>read-only lens</strong>: nothing you
        ask can approve, execute, page, or change anything.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Your assistant</div>
          <div className="fn">Claude mobile · Claude desktop · ChatGPT</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Your organization&apos;s connector address</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>
          A Landfall account that is a member of the organization: the connector signs you in
          with whatever method your organization already uses, and a departed member loses access
          immediately.
        </li>
        <li>An AI assistant that supports remote MCP connectors (Claude and ChatGPT both do).</li>
      </ul>

      <h2>1. Add the connector</h2>
      <ol className="steps">
        <li>
          <h3>Copy your organization&apos;s connector address</h3>
          <p>
            It is your API base URL plus your organization&apos;s slug:{' '}
            <span className="mono">{API_URL}/o/&lt;your-org&gt;/mcp</span>
          </p>
        </li>
        <li>
          <h3>Add it in your assistant&apos;s connector settings</h3>
          <p>
            In Claude: <span className="mono">Settings → Connectors → Add custom connector</span>.
            In ChatGPT: <span className="mono">Settings → Connectors</span>. Paste the address:
            registration and discovery are automatic.
          </p>
        </li>
        <li>
          <h3>Sign in and consent</h3>
          <p>
            Your browser opens Landfall&apos;s ordinary sign-in for that organization, then a
            consent screen listing exactly what the connector may read. The credential it mints is
            short-lived, pinned to that one organization, and revocable at any time.
          </p>
        </li>
      </ol>

      <h2>Don&apos;t know your organization&apos;s slug? Use the single, org-agnostic address</h2>
      <p>
        <span className="mono">{API_URL}/mcp</span> works for any Landfall organization: no slug
        to look up or paste. Add it exactly the same way; after you sign in, Landfall asks which
        organization to connect to (skipped automatically if you belong to only one). It is the
        same connector underneath, with the same read-only guarantees, just reached without
        already knowing your organization&apos;s address. This is also the address a
        directory-style, one-click install would eventually use.
      </p>

      <h2>2. What you can ask</h2>
      <ul>
        <li>
          <strong>Now:</strong> &ldquo;What incidents are ongoing?&rdquo; · &ldquo;How bad is the
          checkout incident, and who&apos;s on it?&rdquo; · &ldquo;What&apos;s waiting on a
          decision?&rdquo; Served by the live incident list, the manager brief, and the open
          decisions view. The brief includes a paragraph written to be forwarded to stakeholders
          as-is.
        </li>
        <li>
          <strong>The past:</strong> &ldquo;What incidents did we have last month?&rdquo; ·
          &ldquo;How was the CDN outage closed out?&rdquo; Closed and resolved investigations
          are listed newest first, over any time window, and a closed incident&apos;s brief leads
          with the outcome: when it closed, and how.
        </li>
        <li>
          <strong>The organization&apos;s memory:</strong> &ldquo;Have we had payments problems
          before?&rdquo; · &ldquo;What do we know about our CDN vendor?&rdquo; Answered from
          organizational memory built out of past incidents&apos; corroborated facts. Every entry
          carries a confidence label, and anything the team later judged wrong is excluded.
        </li>
      </ul>

      <h2 id="second-brain">Connect to the Company second brain</h2>
      <p>
        The same connector lets an assistant or a coding agent read the{' '}
        <a href="/architecture/org-memory#vault">Company second brain</a>: what your organization
        has learned from its incidents, as pages that link to each other and quote the findings
        they rest on. A manager asks an assistant what the company knows about a service. An
        investigator&apos;s coding agent reads the lessons about the code it is about to change.
        Both read the pages a person reads in the Wiki view and in a downloaded vault.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Company second brain: Connect</div>
          </div>
          <img
            src="/images/second-brain/connect-dialog.jpg"
            alt="The Connect dialog on the Company second brain page: what a connected client can do, the connector address with a Copy button, three steps for an assistant, and the Claude Code command for a coding agent."
          />
        </div>
        <figcaption>
          Company second brain, then <strong>Connect</strong>: the address for your organization
          and the steps, ready to copy.
        </figcaption>
      </figure>

      <h3>What the four brain tools do</h3>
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
                The place to start. An overview of the brain: its top-level pages, and for each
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
        identifier. A client that supports prompts is also offered three of the brain&apos;s
        skills as prompts (<span className="mono">brain-query</span>,{' '}
        <span className="mono">brain-health</span>, <span className="mono">brain-review</span>),
        which tell it to start at the index, cite the page and the quoted finding, and say when the
        brain does not know. The brain tools need an organization-wide connection. A connection
        pinned to one incident is refused, like the other organization-wide reads.
      </p>

      <h3>In your assistant (Claude, ChatGPT)</h3>
      <ol>
        <li>Open the assistant&apos;s connector settings and add a custom connector.</li>
        <li>
          Paste your organization&apos;s connector address:{' '}
          <span className="mono">{API_URL}/o/&lt;your-org&gt;/mcp</span>. The Connect dialog shows
          it with your organization filled in.
        </li>
        <li>Sign in to Landfall and approve the connection.</li>
      </ol>

      <h3>In your coding agent</h3>
      <ol>
        <li>In Claude Code, run this command with your organization&apos;s address:</li>
      </ol>
      <CodeBlock>{`claude mcp add --transport http landfall ${API_URL}/o/<your-org>/mcp`}</CodeBlock>
      <ol start={2}>
        <li>Sign in to Landfall and approve the connection when the agent asks.</li>
      </ol>
      <p>
        Other agents that support remote MCP servers take the same address. Every connection is
        listed under <strong>Your settings</strong>, <strong>Connected assistants</strong>, where
        you can revoke it at any time.
      </p>

      <h2>What it can never do</h2>
      <p>
        The connector advertises no write capability beyond a single optional
        acknowledgement (&ldquo;leadership has seen this&rdquo;) that changes no incident state.
        It cannot page anyone, change severity, or post into the war room; those live in the war
        room itself. Nothing approves or runs a remediation, in the connector or anywhere in
        Landfall: a suggested fix is applied by a human outside Landfall and recorded in the room.
        Every answer names incidents by their human-readable id (like{' '}
        <span className="mono">Acme 42</span>); raw identifiers never appear.
      </p>

      <h2>Scoped sharing</h2>
      <p>
        A connection can also be pinned to a <em>single incident</em> (
        <span className="mono">{API_URL}/o/&lt;your-org&gt;/i/&lt;number&gt;/mcp</span>), useful
        for sharing exactly one investigation with someone who should see nothing else. A pinned
        connection sees that incident only, and the organization-wide history and memory reads are
        refused for it.
      </p>
    </div>
  );
}
