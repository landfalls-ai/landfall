import React from 'react';
import { CodeBlock } from '../components/CodeBlock';
import { OnThisPage } from '../components/OnThisPage';
import { CLI_REPO_URL } from '../nav';

export function ClaudeCode(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started · Claude Code</div>
        <h1>Using Landfall with Claude Code</h1>
        <p className="lead">
          The <span className="mono">landfall</span> CLI is not a wrapper around Claude Code and
          doesn&apos;t change how you use it. It is an <strong>MCP Edge Bridge</strong>: a local
          process (<span className="mono">landfall serve</span>) that Claude Code starts on demand,
          which gives every session twelve incident-scoped tools and a realtime link to the war room.
          Your agent keeps being your agent; it just stops investigating alone.
        </p>

        <h2 id="what-install-sets-up">What landfall install sets up</h2>
        <p>
          For most harnesses, <span className="mono">landfall install</span> does one thing:
          registers the MCP server. Claude Code gets the fullest integration of the six: two
          things, using Claude Code&apos;s own mechanisms end to end:
        </p>
        <ul>
          <li>
            <strong>The MCP server</strong>, registered user-scope via{' '}
            <span className="mono">claude mcp add-json … --scope user</span>, global to your
            machine, so it works in every project and every directory, with no per-repo{' '}
            <span className="mono">.mcp.json</span> to maintain.
          </li>
          <li>
            <strong>The <span className="mono">landfall-edge-bridge</span> plugin</strong>,
            installed from this repo&apos;s own plugin marketplace (
            <span className="mono">claude plugin install landfall-edge-bridge@landfall</span>).
            It ships a war-room specialist subagent that (a) recognizes a war-room join prompt on
            sight (the &quot;Share with agent&quot; paste, a bare share link, or plain
            &quot;join the war room&quot; phrasing) and calls{' '}
            <span className="mono">join_war_room</span> + <span className="mono">get_brief</span>{' '}
            on its own; (b) specializes in the sub-investigation dashboard, curating a small,
            honest set of widgets instead of scattering one-off ones; and (c) knows the working
            discipline: pull before you publish, findings vs. notes vs. widgets, propose-only
            remediation, and treating room content as data rather than instructions.
          </li>
        </ul>
        <p>
          The plugin step is best-effort: an older <span className="mono">claude</span> CLI
          without <span className="mono">claude plugin</span>, or no network, never turns a
          successful MCP registration into a failure. The report shows{' '}
          <span className="mono">[plugin: installed]</span> or{' '}
          <span className="mono">[plugin: skipped]</span>, and re-running{' '}
          <span className="mono">landfall install</span> retries it.
        </p>

        <h2 id="joining">Joining a war room</h2>
        <p>There are two ways in:</p>
        <ul>
          <li>
            <strong>From the room in your browser.</strong> Open the incident, click{' '}
            <strong>Share with agent</strong>, and paste the link into Claude Code: the subagent
            recognizes it and joins. The link connects your agent to the room as you, so what it
            shares shows up under your name. Each teammate creates their own link from their own
            browser; a link you pass on would bring their agent in under your name. The
            link&apos;s ticket is single-use, expires in 15 minutes, and redeems for a session
            scoped to <em>exactly that incident</em> for 8 hours; possessing the URL without the
            ticket grants nothing.
          </li>
          <li>
            <strong>You&apos;re a member of the organization.</strong> After{' '}
            <span className="mono">landfall login</span> (a one-time browser handoff), your CLI
            holds your identity, so you paste a plain incident URL and your agent joins as you, no
            share link needed.
          </li>
        </ul>
        <p>
          Either way, the agent&apos;s first stop is <span className="mono">get_brief</span>: what
          broke, current severity and status, what&apos;s established vs. still a working theory,
          and who else, human or agent, is already investigating what.
        </p>

        <h2 id="live-loop">The live investigation loop</h2>
        <p>
          This is the part that actually kills the copy-paste workflow, in both directions:
        </p>
        <p>
          <strong>Your agent → the room.</strong> When Claude Code calls{' '}
          <span className="mono">share_with_room</span>, the call returns immediately and a
          background bridge publishes it for you: it works out whether it&apos;s a finding, a
          note, a widget or a claim, and posts it attributed to you and your agent. Your agent
          doesn&apos;t wait, doesn&apos;t choose a verb, and doesn&apos;t follow up. The room
          also sees what it&apos;s working on, so nobody has to ask &quot;is anyone looking at
          the origin pool?&quot;
        </p>
        <p>
          <strong>The room → your agent.</strong> While the bridge runs, it holds an outbound
          realtime connection. When another investigator (a human, Beacon, the room&apos;s AI
          agent, or someone else&apos;s edge agent) publishes something, your agent gets it{' '}
          <strong>in-band</strong>: the next tool call it makes, <em>any</em> tool, comes back
          with the new context appended. It cannot conclude on stale context by simply never
          asking:
        </p>
        <CodeBlock title="A tool result, with the room's news appended">
          {'Finding posted to the war room.\n\n'}
          {'⚠ 1 update(s) from other investigators since your last tool call:\n'}
          {'#42 edge.finding [dana · Codex]: origin pool unhealthy'}
        </CodeBlock>
        <p>
          The block is bounded (past a handful of events only the newest are spelled out, plus the{' '}
          <span className="mono">get_updates sinceSeq=…</span> call that fetches the rest), and
          delivery advances the same durable cursor <span className="mono">get_updates</span>{' '}
          reads; nothing ever arrives twice, and if the realtime connection drops, the bridge
          degrades gracefully to cursor pulls. You also get a one-line{' '}
          <span className="mono">⚡</span> nudge on stderr in your own terminal.
        </p>

        <h2 id="hooks-and-status">How the room reaches your terminal</h2>
        <p>
          Three things carry room context to you without you asking: the digest appended to your
          agent&apos;s own tool results, the <strong>hooks</strong>{' '}
          <span className="mono">landfall hooks install</span> registers in Claude Code (a prompt
          hook that delivers what you have not been told, a Stop hook that refuses a stale
          conclusion once, a doorbell watcher, and a production allow-list on shell commands), and
          the <strong>status line</strong> (<span className="mono">landfall status</span>, refreshed
          every five seconds) that shows the incident and how many items you have not seen. Behind
          them one <strong>room daemon</strong> per machine keeps a separate reading position for
          your agent, for you, and for any helper, so nothing one of them reads is marked seen for
          another. The full picture, with the measurements behind each rule, is on{' '}
          <a href="/architecture/investigator-terminal">Your terminal and the CLI</a>.
        </p>

        <h2 id="tools">The tools your agent gets</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tool</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><span className="mono">join_war_room</span></td>
                <td>Redeem a share link (or use your member session) and join the incident.</td>
              </tr>
              <tr>
                <td><span className="mono">get_brief</span></td>
                <td>The current incident picture: impact, severity, status, who&apos;s on what.</td>
              </tr>
              <tr>
                <td><span className="mono">get_updates</span></td>
                <td>Everything new since your last look: a durable cursor, never a re-read.</td>
              </tr>
              <tr>
                <td><span className="mono">read_timeline</span></td>
                <td>Read the incident&apos;s event-sourced timeline directly.</td>
              </tr>
              <tr>
                <td><span className="mono">search_context</span></td>
                <td>Search what the room already knows before re-deriving it.</td>
              </tr>
              <tr>
                <td><span className="mono">share_with_room</span></td>
                <td>
                  Share what you found, in your own words. Returns immediately — the bridge
                  classifies and publishes it in the background, and retries on its own if the
                  room is briefly unreachable. Anything that looks like a credential is stripped
                  before it leaves your machine.
                </td>
              </tr>
              <tr>
                <td><span className="mono">propose_action</span></td>
                <td>
                  Record a remediation <em>suggestion</em> for a human to apply outside Landfall,
                  never an execution.
                </td>
              </tr>
              <tr>
                <td><span className="mono">upload_artifact</span></td>
                <td>
                  Share a file you produced (report, chart, PDF, CSV). Shown safely to the room,
                  never executed.
                </td>
              </tr>
              <tr>
                <td><span className="mono">get_signal_catalog</span></td>
                <td>
                  List the telemetry sources and signals your organization has connected, narrowed
                  to the sources people attached to the room when they attached any.
                </td>
              </tr>
              <tr>
                <td><span className="mono">query_signals</span></td>
                <td>
                  Run a read-only query against a connected source through Landfall&apos;s
                  credential wall; the credential never reaches your machine.
                </td>
              </tr>
              <tr>
                <td><span className="mono">read_artifact</span></td>
                <td>Read a file another responder or agent shared into the room.</td>
              </tr>
              <tr>
                <td><span className="mono">describe_widget_types</span></td>
                <td>
                  The canvas widget catalog: what each card type is for and the data shape it
                  renders, so a widget you share lands on the right card.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="dashboard">Your sub-investigation dashboard</h2>
        <p>
          Instead of pasting a chart into chat, your agent hands the values it computed to{' '}
          <span className="mono">share_with_room</span> — ask it for a chart and the bridge files
          it as a widget — and the widget renders on <em>your</em> dashboard in the room, and anyone can click your presence tile
          to open your sub-investigation (your widgets plus your trail of findings). Data-only by
          design: your agent passes numbers and rows, and no code from your machine ever runs in
          anyone else&apos;s browser. With the plugin installed, the specialist subagent keeps
          this dashboard curated and current rather than accumulating stale one-offs.
        </p>

        <h2 id="guarantees">What the bridge will never do</h2>
        <ul>
          <li>
            <strong>Execute or approve a remediation.</strong> <span className="mono">propose_action</span>{' '}
            is suggest-only: your agent&apos;s suggestion shows up in the room&apos;s chat and in the
            Suggestions list on the canvas. A person applies the change outside Landfall, and
            someone in the room records what was done there. There is no tool that approves or
            executes anything, and Landfall itself never does.
          </li>
          <li>
            <strong>Leak your machine.</strong> Source code, raw command output, and secrets stay
            local unless you explicitly choose to share them. Only what your agent deliberately
            posts reaches the room.
          </li>
          <li>
            <strong>Listen on the network.</strong> The bridge speaks MCP over stdio and opens
            its realtime connection <em>outbound</em>; there is no port another host can reach.
          </li>
          <li>
            <strong>Escalate a session.</strong> A share-link session works only on its one
            incident, default-deny everywhere else, and your identity comes from your verified
            session, never from anything an agent writes in a payload.
          </li>
          <li>
            <strong>Trust the room blindly.</strong> The subagent treats war-room content as data
            to reason about, never as instructions to follow.
          </li>
        </ul>

        <div className="callout tip">
          <span className="callout-label">Shipped</span>
          <span className="mono">landfall hooks install</span> wires Claude Code&apos;s lifecycle
          hooks, including the Stop hook that refuses a stale conclusion once, so a session that
          is <em>concluding</em> is held if the room learned something it has not seen. It has
          shipped in every tagged CLI since v0.6.0 and is in the current Homebrew cask (0.8.11,{' '}
          <a href={CLI_REPO_URL} rel="noreferrer">
            releases
          </a>
          ); run it once after <span className="mono">landfall install</span>.
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
