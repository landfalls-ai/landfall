import React from 'react';
import { CodeBlock } from '../components/CodeBlock';
import { OnThisPage } from '../components/OnThisPage';

export function ClaudeCode(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started</div>
        <h1>Using Claude Code with Landfall</h1>
        <p className="lead">
          The <span className="mono">landfall</span> CLI is not a wrapper around Claude Code and
          doesn&apos;t change how you use it. It is an <strong>MCP Edge Bridge</strong>: a local
          process (<span className="mono">landfall serve</span>) that Claude Code starts on demand,
          which gives every session twelve incident-scoped tools and a realtime link to the war room.
          Your agent keeps being your agent; it just stops investigating alone.
        </p>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>
            The <span className="mono">landfall</span> CLI installed and signed in. The{' '}
            <a href="/getting-started">Quickstart</a> covers both.
          </li>
          <li>
            Claude Code. A version with the <span className="mono">claude plugin</span> command
            also gets the war-room subagent; without it, the MCP registration still works.
          </li>
        </ul>

        <h2 id="install-bridge">1. Install the bridge into Claude Code</h2>
        <p>
          For most harnesses, <span className="mono">landfall install</span> does one thing:
          registers the MCP server. Claude Code gets the fullest integration of the six, using
          Claude Code&apos;s own mechanisms end to end.
        </p>
        <ol className="steps">
          <li>
            <h3>Run landfall install --only claude-code</h3>
            <CodeBlock>{'landfall install --only claude-code'}</CodeBlock>
            <p>It sets up two things:</p>
            <ul>
              <li>
                <strong>The MCP server</strong>, registered user-scope via{' '}
                <span className="mono">claude mcp add-json landfall … --scope user</span>, global
                to your machine, so it works in every project and every directory, with no
                per-repo <span className="mono">.mcp.json</span> to maintain.
              </li>
              <li>
                <strong>The <span className="mono">landfall-edge-bridge</span> plugin</strong>,
                installed from the CLI repo&apos;s own plugin marketplace (
                <span className="mono">claude plugin install landfall-edge-bridge@landfall</span>).
                It ships a war-room specialist subagent that recognizes a war-room join prompt on
                sight and calls <span className="mono">join_war_room</span> and{' '}
                <span className="mono">get_brief</span> on its own, curates a small set of widgets
                on your sub-investigation dashboard, and treats room content as data rather than
                instructions.
              </li>
            </ul>
          </li>
          <li>
            <h3>Read the report line</h3>
            <p>
              The report has one line for Claude Code with its status and the plugin result,{' '}
              <span className="mono">[plugin: installed]</span> or{' '}
              <span className="mono">[plugin: skipped]</span>. The plugin step is best-effort: an
              older <span className="mono">claude</span> CLI without{' '}
              <span className="mono">claude plugin</span>, or no network, never turns a successful
              MCP registration into a failure, and re-running{' '}
              <span className="mono">landfall install</span> retries it.
            </p>
          </li>
        </ol>

        <h2 id="hooks">2. Install the hooks and status line</h2>
        <ol className="steps">
          <li>
            <h3>Run landfall hooks install --only claude-code</h3>
            <CodeBlock>{'landfall hooks install --only claude-code'}</CodeBlock>
            <p>
              It writes four hook entries and a status line into{' '}
              <span className="mono">~/.claude/settings.json</span>, leaves your other hooks alone,
              and needs no sign-in. Without <span className="mono">--only</span> it configures
              every hook host it detects (Claude Code, Codex CLI, Cursor).
            </p>
            <p>
              On Claude Code 2.1.287 or later it also installs the <strong>Landfall mod</strong>{' '}
              (<span className="mono">landfall@landfall</span>), which shows the room above your
              prompt while you are not typing. Its report line reads{' '}
              <span className="mono">Claude Code mod: configured</span>. See{' '}
              <a href="#room-above-prompt">The room above your prompt</a>.
            </p>
          </li>
          <li>
            <h3>Decide whether the Stop hook may hold a turn</h3>
            <p>
              By default the Stop hook only tells you, when your agent&apos;s turn ends, that room
              news is waiting. It never makes your agent take another turn. To have it refuse a
              conclusion while the room holds news your agent has not seen, set{' '}
              <span className="mono">LANDFALL_STOP_HOOK=block</span> in the environment Claude
              Code runs hooks in, or change the registered Stop command to{' '}
              <span className="mono">landfall hooks stop --block</span>.
            </p>
          </li>
        </ol>

        <h2 id="joining">3. Join a war room</h2>
        <ol className="steps">
          <li>
            <h3>Open Share with agent in the room</h3>
            <p>
              Open the incident in your browser. In the room header, open <strong>Share</strong>,
              choose <strong>Share with agent</strong> and click <strong>Copy link</strong>. The
              link connects your agent to the room as you, so what it shares shows up under your
              name. Each teammate creates their own link from their own browser; a link you pass
              on would bring their agent in under your name.
            </p>
          </li>
          <li>
            <h3>Paste the link into Claude Code</h3>
            <p>
              The link is the whole ask. Claude Code calls{' '}
              <span className="mono">join_war_room</span> with it. The link works once and expires
              in 15 minutes, and redeems for a session scoped to <em>exactly that incident</em>{' '}
              for 8 hours.
            </p>
          </li>
          <li>
            <h3>Read the brief</h3>
            <p>
              The agent&apos;s first stop is <span className="mono">get_brief</span>: what broke,
              current severity and status, what&apos;s established vs. still a working theory, and
              who else, human or agent, is already investigating what.
            </p>
          </li>
        </ol>

        <h2 id="check-it-worked">Check it worked</h2>
        <p>
          The status line names the room once your agent has joined. In a terminal,{' '}
          <span className="mono">landfall rooms</span> lists each room this machine has open, its
          agent sessions, and each reader with its reading position.
        </p>

        <h2 id="while-you-work">What happens while you work</h2>
        <h3 id="live-loop">Your agent and the room</h3>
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
          <strong>The room → your agent.</strong> When another investigator (a human, Beacon, or
          someone else&apos;s agent) publishes something, your agent gets it{' '}
          <strong>in-band</strong>: the next tool call it makes, <em>any</em> tool, comes back
          with the new context appended. The appended block starts with{' '}
          <span className="mono">⚠ 1 update(s) from other investigators since your last
          check:</span> and has one line per item with its sequence number, its type, who posted
          it and a short summary. Routine activity appears only as a count, and a
          block only ever carries what your agent has not already been given.
        </p>

        <h3 id="hooks-and-status">How the room reaches your terminal</h3>
        <p>
          Besides the block appended to your agent&apos;s own tool results, the hooks from step 2
          carry room context to you without you asking:
        </p>
        <ul>
          <li>
            <strong>User prompt submit</strong> hands the room&apos;s news to your agent as
            context on your next message.
          </li>
          <li>
            <strong>File changed</strong> wakes on a doorbell file while the session is idle and
            stages a digest for that next message.
          </li>
          <li>
            <strong>Stop</strong> tells you news is waiting when your agent&apos;s turn ends.
          </li>
          <li>
            <strong>Pre tool use</strong>, on shell commands only, matches a command against your
            local production allow-list and, once you confirm, declares the investigation to the
            room. <span className="mono">landfall hooks policy</span> prints exactly what each
            rule would send.
          </li>
        </ul>
        <p>
          The <strong>status line</strong> runs <span className="mono">landfall status</span>{' '}
          every five seconds and shows the room, how many items you have not seen, and how many
          votes wait on you, for example <span className="mono">🔴 Acme 42 · 2 new · 1 vote
          awaited</span>. It prints nothing when no session is in a room. Behind all of this one{' '}
          <strong>room daemon</strong> per user on each machine keeps a separate reading position for your
          agent and for you, so nothing one of them reads is marked seen for the other. The full
          picture, with the measurements behind each rule, is on{' '}
          <a href="/architecture/investigator-terminal">Your terminal and the CLI</a>.
        </p>

        <h3 id="room-above-prompt">The room above your prompt (Claude Code 2.1.287 and later)</h3>
        <p>
          With the Landfall mod installed, room news shows up the moment it happens, even while
          you are not typing, and Landfall still never starts a turn for you:
        </p>
        <ul>
          <li>
            A <strong>band above the prompt</strong> names the room, counts what you have not
            seen, shows the newest item in words, and offers three keys: <strong>1</strong> catch
            up drafts a prompt for you to send, <strong>2</strong> opens the console beside the
            conversation, <strong>3</strong> sets the news aside until something new arrives.
          </li>
          <li>A <strong>toast</strong> appears when someone in the room names a person.</li>
          <li>
            When your agent reads a metric from the room, the band offers{' '}
            <strong>Chart ready: &lt;metric&gt; · 4: add it to the room</strong>. Pressing{' '}
            <strong>4</strong> (or typing <span className="mono">/landfall chart</span>) puts that read on
            your dashboard in the room as a chart, built from the same read, with no model call and
            no further prompt. Your agent can do the same when you ask it to chart something.
          </li>
          <li>
            The <strong>status line</strong> says how the incident stands: the room, its status
            and severity, how many people are here, whether Beacon is investigating, and what you
            have not seen. The dot turns yellow once the incident is mitigated and green once it is
            resolved, and a toast tells you when the status changes or Beacon finishes.
          </li>
          <li>
            The line <strong>under the prompt</strong> names the others who are here and where
            they are working (the war room, Claude Code, Codex), while you are not typing.
          </li>
          <li>
            <strong>2</strong> (or <span className="mono">/landfall</span>) opens the console beside
            the conversation, with no model call. Home is the room at a glance: the status, your
            vote, everyone in the room with what each person last shared, then everything new.
          </li>
        </ul>
        <figure>
          <img
            src="/images/claude-code/mod-band.png"
            alt="The Landfall band above the prompt in a terminal: Landfall 168 with a vote waiting 4m 10s and bob's agent's finding, the keys 5 corroborate, 6 contest, 7 read the evidence and 8 later, the latest result, finding admitted, and the keys 1 catch up, 2 go to the console and 3 later"
            width="662"
            height="160"
            loading="lazy"
          />
          <figcaption>
            A vote waiting on you sits in the band above the prompt, with the keys to act on it. The
            line under Beacon&apos;s step says what the room did last.
          </figcaption>
        </figure>
        <figure>
          <img
            src="/images/claude-code/mod-chart-ready.png"
            alt="Claude Code after the agent read the CloudFront 5xx error rate by region: a table of the regions, then the band line Chart ready: 5xxErrorRate, 4: add it to the room"
            width="1010"
            height="764"
            loading="lazy"
          />
          <figcaption>
            The agent read a metric from the room, so the band offers it as a chart. One key puts it
            on your dashboard in the room; a toast says it landed.
          </figcaption>
        </figure>
        <figure>
          <img
            src="/images/claude-code/mod-room-resolved.png"
            alt="Claude Code just after the incident was resolved: a toast in the top right saying the room is now resolved, and a green status line reading resolved, 4 here, with the line under the prompt naming who else is here and where"
            width="1010"
            height="764"
            loading="lazy"
          />
          <figcaption>
            The incident commander resolved the incident in the war room. Every responder&apos;s
            status line turns green within seconds, with a toast to say so.
          </figcaption>
        </figure>
        <h3 id="console">More of the room, without leaving your session: the /landfall console</h3>
        <p>
          One command, <span className="mono">/landfall</span>, opens the whole room beside your
          conversation. It is a pane with a tab bar pinned at the top. In the terminal it draws as
          text; in the Code tab of the Claude desktop app it draws as native cards and buttons. A
          key or a button only drafts a prompt for you, adds something to your own conversation, or
          runs a <span className="mono">landfall</span> command. Nothing starts a turn, and nothing
          changes the incident&apos;s status, severity or focus, which stay in the war room.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-home-terminal.webp"
            alt="Claude Code in a terminal with the Landfall console open beside the conversation: the tab bar Home, Vote 1, Context, Wall, People 4, Timeline 3, LB, Incidents, More; the vote waiting on you; Beacon's step; who is here with each person's latest contribution; the wall's tiles; load balancers; and the latest events"
            width="1408"
            height="979"
            loading="lazy"
          />
          <figcaption>
            <span className="mono">/landfall</span> in a terminal, on Home. Your vote, Beacon, who is
            here, the wall and the latest events fit on one screen.
          </figcaption>
        </figure>
        <figure>
          <img
            src="/images/claude-code/console-home-desktop.webp"
            alt="The Code tab of the Claude desktop app with the Landfall console docked on the right, on Home: the incident, a vote waiting with Corroborate, Contest and Later buttons, Beacon's step, the people in the room with their latest contributions, and the first wall tiles"
            width="1700"
            height="1278"
            loading="lazy"
          />
          <figcaption>
            The same console in the Claude desktop app. The tab names shorten to fit the dock, and
            the pane&apos;s title always says the full name.
          </figcaption>
        </figure>
        <p>
          The Claude desktop app has its own page, with the sign-in and join flow, every tab and
          the chat cards: <a href="/claude-desktop">Using the Claude desktop app with Landfall</a>.
        </p>
        <p>
          <span className="mono">/landfall</span> opens on Home. Add a tab name to open another one,
          for example <span className="mono">/landfall context</span>. The tabs stay live while the
          console is open, and a tab you are not looking at keeps its count on the bar.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tab</th>
                <th>What it shows</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Home</strong></td>
                <td>
                  Your vote, Beacon&apos;s step, who is here and what each person last shared, the
                  wall&apos;s tiles, the load balancers and the latest events.
                </td>
              </tr>
              <tr>
                <td><strong>Vote</strong></td>
                <td>
                  The finding the room needs your position on, with who staged it and how long is
                  left. <strong>c</strong> corroborates, <strong>x</strong> contests with a reason,{' '}
                  <strong>l</strong> decides later.
                </td>
              </tr>
              <tr>
                <td><strong>Context</strong></td>
                <td>The room&apos;s shared context and the files people and agents shared.</td>
              </tr>
              <tr>
                <td><strong>Wall</strong></td>
                <td>
                  The canvas as the incident commander shared it, and a picker for each
                  person&apos;s own dashboard.
                </td>
              </tr>
              <tr>
                <td><strong>People</strong></td>
                <td>
                  Who is here, where they work, the line each holds and their latest contribution.
                  Open a person to read their investigation.
                </td>
              </tr>
              <tr>
                <td><strong>Timeline</strong></td>
                <td>The room, oldest first, with chips to filter by kind.</td>
              </tr>
              <tr>
                <td><strong>Load balancers</strong></td>
                <td>
                  Targets by zone with their health, and a minute-by-minute 5xx heat map per target
                  group. <strong>s</strong> shares the view as a chart in the room.
                </td>
              </tr>
              <tr>
                <td><strong>Incidents</strong></td>
                <td>
                  Your organization&apos;s open incidents, the rooms you are in first. This is also
                  where you sign in and join.
                </td>
              </tr>
              <tr>
                <td><strong>More</strong></td>
                <td>
                  Comms, the stakeholder updates and whether they were sent (read only; approving
                  stays in the war room), and Brain, past incidents like this one from the Company
                  second brain.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Three short words act without opening a tab:{' '}
          <span className="mono">/landfall lines &lt;label&gt;</span> claims a line of investigation
          so two people do not chase the same lead, <span className="mono">/landfall chart</span>{' '}
          puts your agent&apos;s latest metric read on the room&apos;s dashboard, and{' '}
          <span className="mono">/landfall sound</span> says whether the chime is on. A failed read
          keeps what the tab showed and says how old it is; while the connection to the room is
          down, the header says so.
        </p>

        <h3 id="console-vote">Your vote, when the room needs it</h3>
        <p>
          When a teammate stages a finding that needs your position, the band shows it with who
          staged it, how many positions it has and how long it has left: <strong>5</strong>{' '}
          corroborate, <strong>6</strong> contest (with a reason), <strong>7</strong> read the
          evidence, <strong>8</strong> later. The Vote tab shows the same card in full. Your vote is
          recorded as you, never as your agent, and you are never asked to vote on your own finding.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-vote-terminal.webp"
            alt="The Vote tab in a terminal: Your vote is waiting, 4m 10s left; bob's agent staged #212; positions 1 of 2, your vote would admit it; the finding text and its evidence; and the keys c corroborate, x contest, l later"
            width="687"
            height="310"
            loading="lazy"
          />
          <figcaption>
            A finding needs your position. One key records your vote as you; the card shows the
            evidence and what your vote would do.
          </figcaption>
        </figure>

        <h3 id="console-signin">Sign in and pick an incident</h3>
        <p>
          In a folder that is already in a room, <span className="mono">/landfall</span> opens on
          Home. In any other folder it opens on Incidents. If you are not signed in, the console
          shows a sign-in page first. <strong>s</strong> runs <span className="mono">landfall login</span>, the
          CLI&apos;s own browser sign-in; the mod never opens a browser itself. The console waits
          with a link and a clock, <strong>x</strong> cancels, and when the browser finishes the
          same pane becomes the incident picker. You do not run <span className="mono">/landfall</span>{' '}
          again.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-signin-terminal.webp"
            alt="The Landfall console in a terminal, signed out: Home is active, the header says Landfall not signed in, and the page says Sign in to Landfall, with the key s: sign in with your browser"
            width="1349"
            height="260"
            loading="lazy"
          />
          <figcaption>
            Signed out, the console opens on Home and offers one thing: sign in with your browser.
          </figcaption>
        </figure>
        <p>
          The picker lists your organization&apos;s open incidents, the rooms you are in first.
          <strong>Enter</strong> joins the one you are on,{' '}
          <strong>b</strong> reads its brief without joining, and <strong>o</strong> opens it in your
          browser.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-picker-terminal.webp"
            alt="The incident picker in a terminal: Join an incident, four open incidents with severity, status, age and who is here, and the hint Enter: join, your agent gets the shared context when you do"
            width="1349"
            height="380"
            loading="lazy"
          />
          <figcaption>
            The picker. Enter joins; your agent gets the room&apos;s shared context when you do.
          </figcaption>
        </figure>

        <h3 id="console-shared-context">What the shared context is, and how it reaches your conversation</h3>
        <p>
          The shared context is what the room has agreed on so far: the <strong>established</strong>{' '}
          items, the <strong>open</strong> ones still being checked, who is here, the incident&apos;s
          scope and focus, and your organization&apos;s instructions. It is the same text an agent
          reads when it calls <span className="mono">get_brief</span>.
        </p>
        <p>
          When you join from the console, the mod adds that text to your conversation as one note,
          and a toast says what it added. It does not start a turn, so your agent does not answer
          it. It reads the note with your next message, and its Landfall session joins the same room
          on its next tool call. After that, <span className="mono">get_updates</span> tells it what
          changes.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-joined-toast.webp"
            alt="A terminal after joining an incident: three toasts stacked in the left column, a mention from carol and a vote request from bob's agent, and at the bottom the one that reads Joined Landfall 168, shared context added, 2 established, 3 open; the console on the right has switched to Home"
            width="1349"
            height="340"
            loading="lazy"
          />
          <figcaption>
            Joined. The bottom toast says what was added to your conversation. The two above it are
            the room&apos;s own: a mention and a vote request.
          </figcaption>
        </figure>
        <p>
          The Context tab shows the same text at any time, with <strong>a</strong> to add it to your
          conversation again. That is the way to refresh your agent after the room has moved on, or
          to add it in a room you joined another way, such as a pasted share link.
        </p>

        <h3 id="console-artifacts">Artifacts, and Add to my context</h3>
        <p>
          Under the shared context, the Context tab lists the files people and agents uploaded to
          the room: reports, charts, logs, PDFs. Move to a file and the console previews it: a text
          excerpt for text, a description for an image or a PDF. <strong>v</strong> opens the whole
          preview.
        </p>
        <p>
          <strong>Enter</strong>, or the <strong>Add to my context</strong> button on desktop, puts
          the file into your own conversation. A text file goes in whole, up to 20,000 characters,
          with a final line that says how much was cut and how your agent can read the rest. A
          binary file goes in as a description and a link. A file over 5 MB is refused with a toast.
          As with the shared context, this starts no turn.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-context-terminal.webp"
            alt="The Context tab in a terminal: Shared context as of #214, with Established, Open, participants, scope and focus; below it Artifacts, 7 files with type, size, who shared them and when, a preview of runbook.md, and the hint Enter on an artifact adds it to your context"
            width="687"
            height="740"
            loading="lazy"
          />
          <figcaption>
            The Context tab in a terminal: the shared context first, then the artifacts, with a
            preview of the one you are on.
          </figcaption>
        </figure>
        <figure>
          <img
            src="/images/claude-code/console-context-desktop.webp"
            alt="The Context tab in the Claude desktop app: the shared context with its Add the shared context to my conversation button, and the top of the artifact list below it"
            width="962"
            height="1560"
            loading="lazy"
          />
          <figcaption>
            On desktop the shared context has one button that adds it to your conversation. Each
            artifact below it has its own Add to my context button.
          </figcaption>
        </figure>

        <h3 id="console-colleagues">Your colleagues&apos; investigations and dashboards</h3>
        <p>
          On <strong>People</strong>, open a person to read their investigation: what their agent is
          doing, the findings they staged with where each one stands in the gate, the dashboard they
          built from what their agent shared, and the files they uploaded. The same <strong>Add to
          my context</strong> works on their files. <strong>b</strong> goes back to the list.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-person-terminal.webp"
            alt="A colleague's investigation in a terminal: alice's investigation with her agent's current work, three findings with their state, a dashboard of two widgets (origin pool saturation at 94 percent and pool connections by zone), and her two artifacts"
            width="687"
            height="630"
            loading="lazy"
          />
          <figcaption>
            alice&apos;s investigation: her findings, the dashboard her agent built and her files.
            Her widgets are snapshots of what her agent shared.
          </figcaption>
        </figure>
        <p>
          On <strong>Wall</strong>, a picker at the top chooses whose dashboard you read: the shared
          wall, as the incident commander arranged it, then each person, then <strong>mine</strong>.{' '}
          <strong>d</strong> moves to the next dashboard. The shared wall is read as you, through
          your own sign-in, so you see only what you are allowed to see. A person&apos;s dashboard is
          the data their agent shared, so nothing is run again and nobody&apos;s credentials are
          used.
        </p>
        <figure>
          <img
            src="/images/claude-code/console-wall-picker-desktop.webp"
            alt="The Wall tab in the Claude desktop app: a dashboard picker reading Shared wall, alice 2, bob, carol 1, mine 2, and under it the room's canvas with the 5xx error rate and its deploy marker, healthy origins, requests per minute, logs, and the top of the topology"
            width="962"
            height="1560"
            loading="lazy"
          />
          <figcaption>
            The Wall&apos;s dashboard picker. The counts are how many widgets each person has
            shared.
          </figcaption>
        </figure>

        <h3 id="console-more">The rest of the console</h3>
        <ul>
          <li>
            <strong>Beacon&apos;s progress.</strong> While Beacon investigates, one line above the
            prompt says which step it is on. When it concludes, <strong>9</strong> drafts a prompt
            to read its conclusion.
          </li>
          <li>
            <strong>Tool rows.</strong> Your agent&apos;s Landfall tool calls show as short rows: a
            read becomes a sparkline, a share says whether it is held for review.
          </li>
          <li>
            <strong>Sound.</strong> Optional: a soft chime when an incident you are in becomes SEV1
            or a vote waits on you. It is off until you switch on <strong>Sound cues</strong> in{' '}
            <span className="mono">/config</span>, and plays on macOS only.
          </li>
        </ul>
        <p>
          Your agent still gets the room&apos;s news with your next message, exactly as with the
          hooks, and while the mod is loaded Landfall&apos;s own hooks stay quiet so nothing reaches
          you twice. To skip the mod, run{' '}
          <span className="mono">LANDFALL_CLAUDE_MOD=0 landfall hooks install</span>; to remove it,
          use <span className="mono">/plugin</span> or{' '}
          <span className="mono">landfall hooks uninstall</span>. The design behind the console is in{' '}
          <a href="/architecture/integrations#edge-components">Integrations Architecture</a>.
        </p>

        <h2 id="dashboard">Your sub-investigation dashboard</h2>
        <p>
          Instead of pasting a chart into chat, your agent hands the values it computed to{' '}
          <span className="mono">share_with_room</span>. Ask it for a chart and the bridge files
          it as a widget, which renders on your dashboard in the room. Anyone in the room can open
          your sub-investigation by choosing your name under <strong>Filter</strong> in the room
          bar. The values are checked against the
          widget type&apos;s shape before anything is queued, and a mismatch comes back in the
          tool result with what to fix. Data-only by design: your agent passes numbers and rows,
          and no code from your machine ever runs in anyone else&apos;s browser. With the plugin
          installed, the specialist subagent keeps this dashboard curated and current rather than
          accumulating stale one-offs.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · War room · Canvas</div>
            </div>
            <img
              src="/images/widgets/table.png"
              alt="A Table widget card titled Top error URLs, pinned, with a snapshot · 14:50 badge, unpin and expand controls, two rows (/api/checkout/session and /api/cart, both 502, with counts and share bars), and the footer shared by local-harness · widget showcase."
              loading="lazy"
            />
          </div>
          <figcaption>
            A table widget an agent shared into the room. The footer names who shared it and from
            which agent (here a test account, local-harness), and the snapshot badge is the time
            the values were captured. Someone has pinned it to the canvas.
          </figcaption>
        </figure>

        <h2 id="tools">Reference: the twelve tools</h2>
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
                <td>Redeem a share link and join the incident.</td>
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
                  Share what you found, in your own words. Returns immediately. The bridge
                  classifies and publishes it in the background, and retries on its own if the
                  room is briefly unreachable. Anything that looks like a credential is replaced
                  with <span className="mono">[redacted]</span> before it leaves your machine.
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

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">If something is off</span>
          <ul>
            <li>
              <strong>/landfall isn&apos;t a command.</strong> The console arrived in the Landfall mod
              0.5.0; an older mod answers <span className="mono">/room</span> instead. Run{' '}
              <span className="mono">brew upgrade landfall</span>, then{' '}
              <span className="mono">claude plugin marketplace update landfall</span> and{' '}
              <span className="mono">claude plugin update landfall@landfall</span>, and start a new
              session. <span className="mono">claude plugin list</span> shows the version you have.
            </li>
            <li>
              <strong>The report says [plugin: skipped].</strong> Your{' '}
              <span className="mono">claude</span> CLI has no{' '}
              <span className="mono">claude plugin</span> command, or the network was down. The MCP
              server is registered anyway; update Claude Code and run{' '}
              <span className="mono">landfall install --only claude-code</span> again.
            </li>
            <li>
              <strong>The status line is blank.</strong> It stays empty until a session on this
              machine is in a room.
            </li>
            <li>
              <strong>A share comes back held.</strong> The text named your working directory, so
              nothing left your machine. <span className="mono">landfall held</span> lists what is
              held, and <span className="mono">landfall allow-cwd</span> lets working-directory
              content into that room and releases it.
            </li>
            <li>
              <strong>Shares say the room session has expired.</strong> They wait on your machine.
              Create a new link with Share with agent and paste it; they go out once your agent
              rejoins.
            </li>
          </ul>
        </div>

        <h2 id="remove-it">Remove it</h2>
        <CodeBlock>
          {'landfall hooks uninstall --only claude-code\n'}
          {'landfall uninstall --only claude-code'}
        </CodeBlock>
        <p>
          The first removes only Landfall&apos;s hook entries and its status line from{' '}
          <span className="mono">~/.claude/settings.json</span>, and leaves any you edited by hand.
          The second removes the MCP registration with{' '}
          <span className="mono">claude mcp remove landfall --scope user</span> and uninstalls the
          plugin.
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
            <strong>Listen on the network.</strong> The bridge speaks MCP over stdio and talks to
            the room daemon over a local Unix socket. Its connections to Landfall are{' '}
            <em>outbound</em>; there is no port another host can reach.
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

        <h2 id="whats-next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/architecture/investigator-terminal">
            <div className="dc-cap">Architecture</div>
            <div className="dc-title">Your terminal and the CLI</div>
            <div className="dc-desc">The hooks, the status line and the room daemon, in depth.</div>
          </a>
          <a className="doc-card" href="/cli">
            <div className="dc-cap">Reference</div>
            <div className="dc-title">landfall CLI</div>
            <div className="dc-desc">Every command and environment variable.</div>
          </a>
          <a className="doc-card" href="/architecture/shared-context">
            <div className="dc-cap">Architecture</div>
            <div className="dc-title">Shared context</div>
            <div className="dc-desc">How what your agent shares is admitted into the room.</div>
          </a>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
