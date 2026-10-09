import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function InvestigatorTerminalArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Architecture</div>
        <h1>Your terminal and the CLI</h1>
        <p className="lead">
          Landfall&apos;s promise to an investigator is that you keep using your favorite harness
          (the coding agent you already use), in your own terminal, on your own work, and still
          stay current on the incident
          without being interrupted. This page explains the pieces that run on your machine to
          make that true: the <span className="mono">landfall</span> CLI, how a war room&apos;s
          context reaches your agent and you, the lifecycle hooks, the status line, and the room
          daemon that keeps them all telling the same story.
        </p>

        <h2 id="pieces">How it works</h2>
        <figure>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">Your harness</div>
              <div className="fn">Claude Code or another coding agent</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">landfall serve</div>
              <div className="fn">MCP tools over stdio, one per agent</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">landfall daemon</div>
              <div className="fn">one per machine: rooms, readers, cursors</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Landfall</div>
              <div className="fn">one live connection</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">Hooks and status line</div>
              <div className="fn">run by your harness</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">landfall daemon</div>
              <div className="fn">asked once, as your terminal reader</div>
            </div>
          </div>
          <figcaption>
            What runs on your machine. Room news reaches the model at three moments: on a Landfall
            tool result, at the start of your next prompt, and when the model tries to conclude.
          </figcaption>
        </figure>
        <ul>
          <li>
            <strong><span className="mono">landfall serve</span></strong> is the MCP server your
            agent starts. It gives the agent the room tools (join, brief, updates, timeline,
            search, share, propose, artifacts, signal queries). It is a thin front end: it
            answers reads itself but leaves owning the room to the daemon.
          </li>
          <li>
            <strong><span className="mono">landfall daemon</span></strong> is one process per
            machine that owns every room you have joined: one join and one presence identity per
            room, one live connection to Landfall, and a separate reading position for every
            reader. It starts by itself the first time an agent joins and exits by itself a minute
            after the last one leaves. You never run it.
          </li>
          <li>
            <strong>Hooks</strong> are tiny <span className="mono">landfall hooks …</span>{' '}
            commands your agent host runs at fixed moments. They speak to the model only when you
            are owed something.
          </li>
          <li>
            <strong>The status line</strong> (<span className="mono">landfall status</span>) is
            the passive channel: it changes while you are heads-down and costs nothing to ignore.
          </li>
        </ul>

        <h2 id="delivery">When context reaches the model</h2>
        <p>
          Nothing can push into an agent turn that is not running. So there are exactly three
          moments, and the design uses all three:
        </p>
        <ol>
          <li>
            <strong>On a tool result.</strong> After any Landfall tool call, the agent is handed
            what changed since <em>its own</em> reading position: items addressed to it in full,
            other substantive findings, and a count of routine activity.
          </li>
          <li>
            <strong>At the start of your next prompt.</strong> The prompt hook adds what{' '}
            <em>you</em> have not been told, messages addressed to a person first. Then it marks
            you told.
          </li>
          <li>
            <strong>When the model tries to conclude.</strong> The Stop hook refuses once if
            substantive room events arrived that the model has not read, and spells them out. It
            never refuses over the room&apos;s own machinery.
          </li>
        </ol>
        <p>
          Two rules make this quiet. First, <strong>machinery is never news</strong>: Beacon&apos;s
          telemetry queries, widget build stages and read receipts do not count for anyone. Second,{' '}
          <strong>every reader has its own cursor</strong>: your agent&apos;s reads move its cursor,
          a hook delivering to you moves yours, and nothing moves another reader&apos;s. A helper
          your agent spawns can read the whole room without your status count dropping to zero.
        </p>

        <h2 id="hooks">The four hooks</h2>
        <p>
          <span className="mono">landfall hooks install</span> registers them in your host&apos;s
          own configuration (for Claude Code, <span className="mono">~/.claude/settings.json</span>
          ). Each one exits cleanly if it cannot reach the room; a hook must never turn into an
          error in your prompt.
        </p>
        <ul>
          <li>
            <strong>Prompt submit</strong> delivers the untold digest before the model reads your
            message.
          </li>
          <li>
            <strong>Stop</strong> refuses a stale conclusion once, then lets the model through.
          </li>
          <li>
            <strong>File changed</strong> watches a doorbell the daemon rings when a quiet room
            gets news, so a session that was idle picks it up on your next prompt.
          </li>
          <li>
            <strong>Pre tool use</strong> applies your local production allow-list to shell
            commands during an active incident.
          </li>
        </ul>
        <p>
          The status line is installed alongside them, with a five-second refresh. Without it,
          the line is painted once and never again while you are idle, which is exactly when you
          need it.
        </p>

        <h2 id="mod">The Claude Code mod</h2>
        <p>
          A hook runs only when its host fires an event, so with hooks alone an idle session sees a
          count on the status line at best. On Claude Code 2.1.287 and later,{' '}
          <span className="mono">landfall hooks install</span> also installs the Landfall mod, code
          that runs inside Claude Code and can draw while you are not typing.
        </p>
        <ul>
          <li>
            <strong>The stream.</strong> The mod starts{' '}
            <span className="mono">landfall watch</span> once per session. It follows the room
            daemon&apos;s own push and prints a line whenever what you would see changes. It never
            marks anything as read.
          </li>
          <li>
            <strong>The screen.</strong> A band above the prompt with the room, the count, the
            newest item in words and three keys (catch up, open the console, later); a toast when a
            message names someone; the status line under the prompt; and the{' '}
            <span className="mono">/landfall</span> console.
          </li>
          <li>
            <strong>The room at a glance.</strong> The status line carries the incident&apos;s
            status and severity, how many people are here and whether Beacon is investigating; the
            line under the prompt names who else is here and where; <span className="mono">/landfall</span>{' '}
            opens on Home, with the status, your vote and everyone in the room with their agents. All
            of it comes from the context frame the room daemon already caches, refreshed in the
            background when the status or the people change, so drawing it never waits on the
            network.
          </li>
          <li>
            <strong>Charts.</strong> When your agent reads a metric, key 4 puts that read on your
            dashboard in the room as a chart. The CLI rebuilds the chart from the same read, so no
            data point is copied by hand, and the key press is the only approval it needs.
          </li>
          <li>
            <strong>The model.</strong> Unchanged. On your next message the mod runs the same
            prompt-submit hook and hands its digest to the model, so every rule above still holds.
            Catch up only drafts a prompt; the mod never sends one and never answers a tool call.
          </li>
          <li>
            <strong>One voice.</strong> The mod tells Landfall&apos;s own hooks and status line to
            stand down in its session, so nothing arrives twice. Codex, Cursor, older Claude Code
            and organizations that only allow managed mods keep the hooks.
          </li>
        </ul>
        <p>
          The console is the same code on every Claude Code surface. In a terminal it draws as text,
          and in the Code tab of the Claude desktop app it draws as native cards and buttons. Every
          read behind it is a <span className="mono">landfall</span> command that prints one JSON
          line (see the <a href="/cli#commands-console">CLI reference</a>), so the mod holds no
          credentials of its own. The tabs are described on{' '}
          <a href="/claude-code#console">Using Claude Code</a>, and the desktop app, including the
          connector&apos;s cards in Chat, on{' '}
          <a href="/claude-desktop">Using the Claude desktop app</a>.
        </p>

        <h2 id="joining">What happens when you paste a link</h2>
        <p>
          A bare share link is the whole ask. Your agent joins in the session you are already in,
          reads the brief, and goes back to your work. It does not hand the room to a background
          helper on its own: a helper shares the session&apos;s connection, so the CLI cannot tell
          its reads from the main session&apos;s, and its lifetime would be nobody&apos;s
          decision. It uses room tools only and does not read or share your working directory for
          the room unless you say so. When it shares, it can say what kind of thing it is sharing;
          a reply addressed to a teammate is always a note, so an answer is never held behind the
          admission gate away from the person who asked.
        </p>

        <h2 id="daemon">The room daemon</h2>
        <ul>
          <li>
            <strong>One room per machine.</strong> A second agent joining the same incident
            attaches to the room that is already open. Presence shows one entry for you, not one
            per window.
          </li>
          <li>
            <strong>Readers by name.</strong> Your agent (<span className="mono">claude-code:…</span>
            ), your terminal (<span className="mono">terminal:…</span>), a helper, the Edge panel.{' '}
            <span className="mono">landfall rooms</span> lists them with their cursors.
          </li>
          <li>
            <strong>Restarts are safe.</strong> Rooms, readers and cursors are written to a
            private file so a restarted daemon rejoins and nothing is delivered twice. An idle
            exit forgets the rooms nobody was reading.
          </li>
          <li>
            <strong>Hooks read the daemon directly.</strong> Since v0.8.7 a hook or the status
            line asks the daemon once, as your terminal reader, instead of asking every agent
            process in the checkout; a process running without the daemon is still found.
          </li>
          <li>
            <strong>Older tools keep working.</strong> A front end still binds the per-process
            socket earlier hooks and status lines look for, and answers it from the daemon.
          </li>
          <li>
            <strong>The Edge desktop panel shows the same rooms.</strong> Its status bar carries
            a "Terminal" pill with your own unread count, the number your status line prints,
            and a popover listing every reader of every room with what it has not seen.
          </li>
          <li>
            <strong>Fallback.</strong> If the daemon cannot run,{' '}
            <span className="mono">landfall serve</span> says so in one line and behaves as it
            always did: one process, one cursor. <span className="mono">LANDFALL_DAEMON=0</span>{' '}
            forces that.
          </li>
        </ul>

        <h2 id="where-you-see-it">Where you see it</h2>
        <ul>
          <li>
            In your prompt: the digest the prompt hook adds before the model reads your message.
          </li>
          <li>At the end of a turn: the Stop hook&apos;s one refusal, when it has something to say.</li>
          <li>
            On the status line: <span className="mono">landfall status</span>, refreshed every
            five seconds.
          </li>
          <li>
            In a terminal: <span className="mono">landfall rooms</span>, which lists the rooms the
            daemon holds and every reader with its cursor.
          </li>
          <li>In Landfall Edge: the Terminal pill on the status bar, with its popover of readers.</li>
        </ul>

        <h2 id="measured">Why it is built this way</h2>
        <p>
          Every claim above comes from a harness that runs a real interactive Claude Code session
          in a recorded terminal, joins it to a live incident with other investigators, plays a
          scripted afternoon of ordinary work, and scores the session transcript: how often the
          room made the person stop, what each interruption cited, how long a teammate&apos;s
          item took to reach the terminal, what the status line showed, and whether anything from
          the working directory leaked into the room. Between the first measurement and the room
          daemon, plumbing-only refusals went from three per session to zero, the unprompted
          background fork disappeared, and a teammate&apos;s item that a helper had already read
          went from never reaching the person to reaching them on their next prompt and on the
          status line within six seconds.
        </p>

        <h2 id="not-here">What is not here yet</h2>
        <p>One piece waits on agent hosts, and two are left out on purpose:</p>
        <ul>
          <li>
            No push into the model: the mod puts news on your screen at once, but the model hears
            it only with your next message. Pushing into the model would start turns nobody asked
            for. If that is ever wanted, the daemon is where it plugs in, and the per-reader
            accounting already prevents a double delivery.
          </li>
          <li>No model in the CLI: classification and the working-directory rule are explainable rules.</li>
          <li>No approve or execute anywhere: a remediation is a proposal for a human.</li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
