import React from 'react';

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
