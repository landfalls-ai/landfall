import React from 'react';
import { CLI_REPO_URL, PAGES, SECTIONS } from '../nav';
import type { DocPage } from '../nav';
import { CodeBlock } from '../components/CodeBlock';
import { OnThisPage } from '../components/OnThisPage';
import beaconMascot from '../assets/sprites/beacon-mascot.svg';

/**
 * What each sidebar section holds, for the "Browse the docs" cards. The card's
 * link and page count come from nav.ts, so a page added to a section is counted
 * and the card keeps pointing at the section's first page.
 */
const SECTION_SUMMARY: Record<DocPage['section'], string> = {
  'Get started':
    'The quickstart, how a war room works, what Landfall does and does not do, Claude Code and Landfall Edge, settings, and sign-in and provisioning through your identity provider.',
  Deploy: 'Push Landfall Edge to responder laptops through Jamf, Kandji, Intune or Munki.',
  Integrations:
    'Cloud and telemetry sources, the Kubernetes and MySQL agents, paging, chat, source control, the voice room and the manager connector, one page each.',
  'Triggering integrations':
    'Every way an incident opens by itself, from an alert sent by CloudWatch, Datadog, PagerDuty, GitHub, Alertmanager and others to Landfall’s own heartbeat and vendor status checks.',
  Architecture:
    'The design behind stakeholder updates, shared context, the chat, the investigation’s context, your terminal, the Company second brain, architecture mapping, integrations and data sources.',
  Reference: 'Canvas widget types, the Source SDK, heartbeats and the landfall CLI.',
  Legal: 'The privacy notice.',
};

export function DocsIndex(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="docs-hero">
          <div className="docs-hero-text">
            <div className="eyebrow">Landfall Docs</div>
            <h1>One shared context for every incident</h1>
            <p className="lead">
              Incidents fragment across Slack, Teams, Zoom, DMs and every responder&apos;s own
              coding agent. Landfall is the one war room where the whole crew works from the same
              live context. People, Beacon (the room&apos;s AI agent) and each responder&apos;s
              coding agent (Landfall calls it their favorite harness) work from one event-sourced
              timeline. A finding or hypothesis a coding agent shares waits there until the room
              admits it. Landfall suggests fixes and never runs one.
            </p>
          </div>
          <img
            src={beaconMascot}
            alt="Beacon, Landfall's pixel lighthouse mascot"
            className="docs-hero-figure"
          />
        </div>

        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · War room · Canvas</div>
            </div>
            <img
              src="/images/widgets/info-panel.png"
              alt="The Acme 42 war room on its Canvas tab: a 5xx rate chart with a deploy marker, a Worst edges by 5xx table and an Investigation status card, with the Info panel of the 5xx rate · eu-west-1 chart open on the right."
              loading="lazy"
            />
          </div>
          <figcaption>
            A war room in the Acme sample organization, mid-investigation. The investigation put
            three cards on the canvas. One charts the 5xx rate in eu-west-1 with the deploy v2.14.0
            marker, one lists the worst edges by 5xx, and one shows the investigation&apos;s
            status. The Info panel on the right shows the CloudWatch query behind the chart and
            that Beacon created it. The chat and voice panel is folded into the strip on the right
            edge. 123456789012 is the placeholder AWS account used in these docs.
          </figcaption>
        </figure>

        <h2 id="the-problem">The problem</h2>
        <p>
          Incident response used to fragment across people. Now it fragments across people{' '}
          <em>and their agents</em>. When something breaks, every responder reaches for their own
          coding agent (Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf) and each
          one investigates in its own private context window. What each person (and each agent) learns gets shared the only way it can be:
          pasted into Slack as a Markdown dump, dropped into Teams as raw text, screenshotted,
          exported as HTML, forwarded in a DM, talked through on a Zoom bridge nobody writes down.
        </p>
        <p>
          The result is that the incident&apos;s real state lives <strong>nowhere</strong>. Two
          engineers chase the same hypothesis without knowing it. An agent reasons from a stale
          graph someone pasted twenty minutes ago. A handoff loses everything that wasn&apos;t
          written down. The postmortem is archaeology across four chat platforms.
        </p>
        <p>
          In the agent era, <strong>context sharing is the coordination problem</strong>. An
          investigation moves as fast as verified context reaches everyone who needs it, human or
          agent.
        </p>

        <div className="flow">
          <div className="flow-node">
            <div className="fl">Before</div>
            <div className="fn">Slack pastes · Teams dumps · a Zoom bridge · private harness sessions</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">With Landfall</div>
            <div className="fn">One live war room, shared by every human and agent</div>
          </div>
        </div>

        <h2 id="who-it-is-for">Who it is for</h2>
        <p>
          Landfall is for the people who get paged. On-call engineers, NOC and SOC teams, plus the
          service owners, managers and stakeholders who get pulled into the incident. An outage or
          a breach, the room is the same.
        </p>
        <p>
          Your AI SRE hands responders the first direction. Landfall is complementary to it. It is
          the room where the humans resolve what comes next, the phase where several people and
          their favorite harnesses have to work from one picture. Beacon, the room&apos;s AI agent,
          narrates and investigates in the open. A finding or hypothesis a responder&apos;s harness
          shares is staged until the room admits it. Landfall never approves or runs a change. Agents
          suggest a fix with blast radius and undo; a human applies it in their own tools and
          records it in the room. Read <a href="/concepts">How a war room works</a> for the whole
          picture.
        </p>

        <h2 id="how-landfall-solves-it">How Landfall solves it</h2>
        <ul>
          <li>
            <strong>One live context.</strong> Every incident opens a war room with an
            event-sourced timeline as the single source of truth. Findings, charts, logs and
            decisions land there once, in realtime, for everyone. What goes out to Slack or Teams
            is a copy of that record.
          </li>
          <li>
            <strong>Your agents join the crew.</strong> The open-source{' '}
            <a href={CLI_REPO_URL} rel="noreferrer">
              <span className="mono">landfall</span> CLI
            </a>{' '}
            connects your coding agent to the room over MCP. Its findings publish to the shared
            timeline, and it pulls what everyone else discovered between tasks.
          </li>
          <li>
            <strong>A coding agent&apos;s findings wait for the room.</strong> A finding or
            hypothesis a responder&apos;s coding agent shares through the{' '}
            <span className="mono">landfall</span> CLI is staged behind the admission gate, and
            other agents receive it only once the room admits it. People vote and flag; on a
            default install a coding agent logs findings and casts no vote. In an incident room a plain observation is admitted automatically once
            Landfall has re-checked it against the source, while a cause, a correlation or a
            directive needs a person. Posting a finding counts as its author&apos;s vote, which never admits it
            alone, and a human override always wins. Context the room later finds wrong is hidden
            from every agent, with the reason on the record, and never deleted.
          </li>
          <li>
            <strong>Humans stay in command.</strong> Agents suggest remediations with blast radius
            and undo; a human applies them outside Landfall. Landfall never approves or runs a
            change.
          </li>
          <li>
            <strong>The postmortem is already drafted.</strong> The timeline <em>is</em> the
            record, and the Postmortem tab folds it into a draft with no model writing it. The root
            cause comes only from findings the room admitted.
          </li>
        </ul>

        <h2 id="start-here">Start here</h2>
        <p>
          Three commands put the coding agent you already use into your team&apos;s war room. The
          CLI is open source and runs on macOS and Linux.
        </p>
        <CodeBlock>
          {'brew tap landfalls-ai/landfall && brew install landfall\n'}
          {'landfall login      # a browser handoff, once per machine\n'}
          {'landfall install    # detects your coding agents and wires each one up'}
        </CodeBlock>
        <div className="card-grid">
          <a className="doc-card" href="/getting-started">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Quickstart</div>
            <div className="dc-desc">
              Install the CLI, sign in, connect your coding agent, join a war room, then bring the
              rest of the crew.
            </div>
          </a>
          <a className="doc-card" href="/concepts">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">How a war room works</div>
            <div className="dc-desc">
              The room and its timeline, who is in it, the admission gate, suggest only and the four
              tabs.
            </div>
          </a>
          <a className="doc-card" href="/limits">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">What Landfall does and does not do</div>
            <div className="dc-desc">
              Where the product stops, stated plainly: changes, staging, channels, paging, your
              agent, managers, memory and your telemetry.
            </div>
          </a>
          <a className="doc-card" href="/edge">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Landfall Edge</div>
            <div className="dc-desc">
              Install the macOS app, attach your coding agent, sign in, and see every incident and
              postmortem without a browser.
            </div>
          </a>
          <a className="doc-card" href="/claude-code">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Using Claude Code</div>
            <div className="dc-desc">
              How the landfall CLI&apos;s MCP Edge Bridge gives every Claude Code session
              incident-scoped tools and a realtime link to the war room.
            </div>
          </a>
          <a className="doc-card" href="/claude-desktop">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Using the Claude desktop app</div>
            <div className="dc-desc">
              The /landfall console in the Code tab, and open incidents, rooms and the canvas as
              cards in Chat.
            </div>
          </a>
          <a className="doc-card" href="/architecture/integrations">
            <div className="dc-cap">Architecture</div>
            <div className="dc-title">Integrations architecture</div>
            <div className="dc-desc">
              Every integration and where it is documented, the connector framework, the trigger
              model, and how agents reach each source with no per-provider code.
            </div>
          </a>
          <a className="doc-card" href="/reference/widgets">
            <div className="dc-cap">Reference</div>
            <div className="dc-title">Canvas widgets</div>
            <div className="dc-desc">
              Every widget type the canvas renders, the time-window control, the status dot, and
              the card menu and info view.
            </div>
          </a>
        </div>

        <h2 id="browse">Browse the docs</h2>
        <div className="card-grid">
          {SECTIONS.map((section) => {
            const pages = PAGES.filter((p) => p.section === section && p.path !== '/');
            const first = pages[0];
            if (!first) return null;
            return (
              <a key={section} className="doc-card" href={first.path}>
                <div className="dc-cap">
                  {pages.length} {pages.length === 1 ? 'page' : 'pages'}
                </div>
                <div className="dc-title">{section}</div>
                <div className="dc-desc">{SECTION_SUMMARY[section]}</div>
              </a>
            );
          })}
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
