// Using the Claude desktop app with Landfall (specs/20261008-150000-edge-components).
//
// Two halves, because the desktop app is two products: the Code tab runs Claude Code, so the
// Landfall mod loads there as it does in a terminal, and Chat has no mods, so Landfall reaches it
// through the hosted connector and its MCP App frames. Every picture is a real capture of the
// Claude desktop app against the lab incident (people alice, bob, carol; organization acme).
import React from 'react';
import { CodeBlock } from '../components/CodeBlock';
import { OnThisPage } from '../components/OnThisPage';

export function ClaudeDesktop(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started</div>
        <h1>Using the Claude desktop app with Landfall</h1>
        <p className="lead">
          The Claude desktop app is two things in one window, and Landfall meets each in its own
          way. The <strong>Code tab</strong> runs Claude Code, so the Landfall mod, including the{' '}
          <span className="mono">/landfall</span> console, loads there exactly as it does in a
          terminal, drawn as native cards and buttons. <strong>Chat</strong> has no mods. Landfall
          reaches it through the hosted connector, whose answers render as MCP Apps: interactive
          cards inside the conversation.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Part of the app</th>
                <th>How Landfall gets there</th>
                <th>What you can do</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <strong>Code tab</strong>
                </td>
                <td>
                  The Landfall mod, installed by the <span className="mono">landfall</span> CLI.
                </td>
                <td>
                  Join a room, vote, read the context, the wall, the people and the timeline, add
                  what the room knows to your own conversation.
                </td>
              </tr>
              <tr>
                <td>
                  <strong>Chat</strong>
                </td>
                <td>The hosted connector, added as a custom connector.</td>
                <td>Read open incidents, a room and its canvas. Read only.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="code-tab">Part 1: the Code tab</h2>

        <h3 id="install">Install the mod</h3>
        <p>
          You need the <span className="mono">landfall</span> CLI signed in (the{' '}
          <a href="/getting-started">Quickstart</a> covers both) and Claude Code{' '}
          <strong>2.1.287 or later</strong>, which is the first version where mods are on by
          default. Then run one command:
        </p>
        <CodeBlock>{'landfall hooks install'}</CodeBlock>
        <p>
          That installs the mod at user scope, next to the hooks the command has always installed.
          If you would rather do it by hand:
        </p>
        <CodeBlock>
          {'claude plugin marketplace add landfalls-ai/landfall-cli\n'}
          {'claude plugin install landfall@landfall'}
        </CodeBlock>
        <p>
          Then turn it on in the desktop app. In the Code tab, choose <strong>+</strong>, then{' '}
          <strong>Add plugins</strong>, and search for Landfall. Under <strong>Yours</strong> it
          may say <strong>Disabled</strong>: open its <strong>⋮</strong> menu and choose{' '}
          <strong>Turn on</strong>.
        </p>
        <p>
          To check it loaded, start a new session in the Code tab, send any message first (a new
          session learns a mod&apos;s commands once it has started), then type{' '}
          <span className="mono">/landfall</span>. If the console opens, you are set. When a room
          needs you, the band also appears above the prompt, as in the picture below.
        </p>
        <div className="callout warn">
          <span className="callout-label">Known issue in the desktop app</span>
          <p>
            In Claude desktop with Claude Code 2.1.293 (October 2026), a Code session can still
            miss a mod installed from the terminal, so <span className="mono">/landfall</span> is
            not a command even after <strong>Turn on</strong>. Until the app fixes it, quit Claude
            and start it from a terminal with the installed mod&apos;s folder:
          </p>
          <CodeBlock>
            {'open -a Claude --env CLAUDE_CODE_PLUGIN_DIRS="$(ls -d ~/.claude/plugins/cache/landfall/landfall/*/ | sort -V | tail -1)"'}
          </CodeBlock>
        </div>
        <figure>
          <img
            src="/images/claude-desktop/code-tab-band.webp"
            alt="The Code tab of the Claude desktop app with a finished conversation and, above the prompt box, the Landfall band: Landfall 168 cloudfront-5xx-high, SEV2, vote waiting 4m 10s, 3 new, agent with a check mark, and four avatars. Under it, bob's agent's finding, the buttons Corroborate 5, Contest 6, Read the evidence 7 and Later 8, Beacon's step 6, and the buttons Catch up 1, Open the console 2 and Later 3. The prompt box suggests Catch me up on what changed in the war room."
            width="1600"
            height="1202"
            loading="lazy"
          />
          <figcaption>
            The band above the prompt in the Code tab, here with a vote waiting on you. The small
            numbers on the buttons are the keys the terminal uses.
          </figcaption>
        </figure>

        <h3 id="walkthrough">From signed out to a room</h3>
        <p>
          <span className="mono">/landfall</span> opens the console in a dock beside your
          conversation. Where it lands depends on where you are. In a folder that is already in a
          room, it opens on Home. Anywhere else it opens on Incidents. With no sign-in, it opens on
          a sign-in page first.
        </p>
        <ol className="steps">
          <li>
            <h3>Sign in, in your browser</h3>
            <p>
              Choose <strong>Sign in with your browser</strong>. The console runs{' '}
              <span className="mono">landfall login</span> for you, so your browser opens
              Landfall&apos;s own sign-in page and the mod never handles a password. The console
              waits with the link and a clock, and you can cancel. When the browser finishes, a
              toast says you are signed in and the same pane becomes the incident picker.
            </p>
            <figure>
              <img
                src="/images/claude-desktop/code-tab-signin.webp"
                alt="The Code tab with the Landfall console docked on the right, titled Landfall, Sign in. The tab bar reads Home, Vote, Ctx, Wall, Ppl, Time, LB, Inc and More, with Home active. The pane says not signed in, then Sign in to Landfall, explains that the browser opens the sign-in page at app.landfalls.ai, and offers the buttons Sign in with your browser, key S, and Close. The conversation shows the typed command /landfall."
                width="1600"
                height="1202"
                loading="lazy"
              />
              <figcaption>
                Signed out, the console offers one thing. A room you join by share link works
                without signing in.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Pick an incident</h3>
            <p>
              The picker lists your organization&apos;s open incidents, the rooms you are in first,
              each with its severity, status and who is here. <strong>Join</strong> enters the room,{' '}
              <strong>Brief only</strong> reads its shared context without joining, and{' '}
              <strong>Open in browser</strong> opens the war room on the web.
            </p>
            <figure>
              <img
                src="/images/claude-desktop/code-tab-picker.webp"
                alt="The Landfall console on the Inc tab, titled Landfall, Incidents, with a toast at the bottom reading landfall: Signed in to acme. The pane says Join an incident, acme, 4 open, and lists four incidents: Landfall 170 SEV1 mitigated, Landfall 168 SEV2 investigating, Landfall 169 SEV3 identified and Landfall 171 SEV3 investigating marked practice. Each has the buttons Join, Brief only and Open in browser. A line reads Enter: join, your agent gets the shared context when you do."
                width="1600"
                height="1202"
                loading="lazy"
              />
              <figcaption>
                The incident picker, which is the Incidents tab. The toast is the sign-in finishing.
                While a join runs, the Join button reads Joining.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Join, and your conversation gets the shared context</h3>
            <p>
              When you join, the mod adds the room&apos;s shared context to your conversation as one
              note: what is established, what is still open, who is here, the scope and focus, and
              your organization&apos;s instructions. A toast says what it added, and the console
              switches to Home. Nothing starts a turn, so your agent does not answer the note. It
              reads it with your next message, and its Landfall session joins the same room on its
              next tool call.
            </p>
            <figure>
              <img
                src="/images/claude-desktop/code-tab-joined.webp"
                alt="The console on Home after joining Landfall 168 cloudfront-5xx-high, SEV2 investigating. A highlighted card says Your vote is waiting, 4m 10s left, bob's agent staged number 212, with the buttons Corroborate C, Contest X and Later L. Below it, Beacon's step 6, then Here 4 listing alice on Codex, bob on Claude Code, carol in the war room and dave (you), each with their latest contribution, and then the first wall tiles, Healthy origins and Requests per minute. A toast at the bottom right reads landfall: Joined Landfall 168. Shared context added: 2 established, 3 open."
                width="1600"
                height="1202"
                loading="lazy"
              />
              <figcaption>
                Home, right after joining. The toast says what was added to your conversation: 2
                established items and 3 open ones.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h3 id="tabs">The tabs</h3>
        <p>
          The tab bar is pinned at the top of the pane and every tab stays live while the console is
          open. The Vote tab shows a count when a vote waits on you. Closing the console stops every
          read.
        </p>

        <h3 id="tab-vote">Vote tab</h3>
        <p>
          When a teammate&apos;s agent stages a finding that needs your position, it appears here
          and in the band. <strong>Corroborate</strong> agrees, <strong>Contest</strong> asks for a
          reason, and <strong>Later</strong> leaves it for now. Your vote is recorded as you, never
          as your agent, and you are never asked to vote on your own finding.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/code-tab-vote.webp"
            alt="The Vote tab. It reads Your vote is waiting, 4m 10s left, bob's agent staged number 212, positions 1 of 2, your vote would admit it. Under it are the finding, that the 5xx rise starts at 21:24Z in the same 5-minute bucket as the web-edge v2.3.1 deploy, its evidence, CloudWatch 5xxErrorRate and a deploy record, the time it expires, and the sentence that your position admits it to the shared context. The buttons are Corroborate C, Contest X, Later L, Refresh R and Close."
            width="1600"
            height="1202"
            loading="lazy"
          />
          <figcaption>
            The finding, its evidence and what your vote would do, with the three buttons.
          </figcaption>
        </figure>

        <h3 id="tab-context">Context tab</h3>
        <p>
          The room&apos;s shared context, and the files people and agents shared. Choose{' '}
          <strong>Add the shared context to my conversation</strong> to refresh your agent after the
          room has moved on. Each file has an <strong>Add to my context</strong> button, which puts
          the file into your own conversation: a text file goes in whole up to 20,000 characters,
          other files go in as a description and a link, and a file over 5 MB is refused with a
          toast. Neither adds a turn.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/code-tab-context.webp"
            alt="The Context tab. A card titled Shared context as of number 214 lists Established, 2 items, and Open, 3 items, each with who stated it, then the participants, the scope web-edge, the focus, and the organization instructions at version 3. A button reads Add the shared context to my conversation, key A. Below, a card titled Artifacts, 7, lists runbook.md with a text preview, error-graph.png and trace-bundle.zip, each with an Add to my context button, and runbook.md has Open the preview, key V."
            width="1600"
            height="1202"
            loading="lazy"
          />
          <figcaption>
            The shared context first, then the room&apos;s files, each one a click from your own
            conversation.
          </figcaption>
        </figure>

        <h3 id="tab-wall">Wall tab</h3>
        <p>
          The canvas as the incident commander shared it, plus a picker for each person&apos;s own
          dashboard and one for yours. Query-backed widgets are read again with your own sign-in, so
          you see what you are entitled to see, as in the war room.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/code-tab-wall.webp"
            alt="The Wall tab. A dashboard picker reads Shared wall (selected), alice 2, bob, carol 1 and mine 2. Under it, Wall shared by carol, last 6h, shows a 5xx error rate chart marked critical with a deploy marker, then Healthy origins marked warning, Requests per minute 48200, a Logs web-edge list with two errors and a warning, a Topology graph from cloudfront through web-edge-alb to three zones, and a 5xx by region list."
            width="1600"
            height="1202"
            loading="lazy"
          />
          <figcaption>
            The shared wall. The picker above it switches to a teammate&apos;s dashboard, with a
            count of their widgets.
          </figcaption>
        </figure>

        <h3 id="tab-people">People tab</h3>
        <p>
          Who is here, where each person works (the war room or their harness), the line of
          investigation each one holds and their latest contribution. Open a person to read their
          investigation: their findings, their dashboard and their files. You can{' '}
          <strong>claim a line</strong> here so two people do not chase the same lead.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/code-tab-person.webp"
            alt="The People tab opened on alice's investigation. It shows alice on Codex, reading origin pool metrics, then Findings 3 with times, one contested and two others, then Dashboard, 2 widgets as snapshots, Origin pool saturation marked critical with a line chart and Pool connections by zone listing three zones, then Artifacts, 2, origin-pool-notes.md and screenshot.png, each with an Add to my context button. The buttons at the bottom are Back to people B, Ask about this A, Next widget N, Refresh R and Close."
            width="1600"
            height="1202"
            loading="lazy"
          />
          <figcaption>
            One person&apos;s investigation: what they found, what they charted and what they
            shared.
          </figcaption>
        </figure>

        <h3 id="tab-timeline">Timeline tab</h3>
        <p>
          The room, oldest first, with chips to filter by kind: findings, status, Beacon, people and
          other. Choose a row to quote it into your prompt.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/code-tab-timeline-light.webp"
            alt="The Code tab in light mode with the Timeline tab open. Filter chips read All, Findings, Status, Beacon, People and Other. Rows run from 21:32, Triggered by Datadog, through status changes, Beacon's run and conclusion, staged and contested findings and joins, to 22:11, number 205 corroborated and admitted by alice. A line reads Enter on a row quotes it into your prompt."
            width="1600"
            height="1202"
            loading="lazy"
          />
          <figcaption>
            The Timeline tab, here in light mode. The console follows the app&apos;s light and dark
            setting.
          </figcaption>
        </figure>

        <h3 id="tab-lb">Load balancers tab</h3>
        <p>
          Targets by zone with their health, and a minute-by-minute 5xx strip per target group, read
          through the room&apos;s AWS connection. <strong>Share as widget</strong> puts the read on
          the room&apos;s dashboard as a chart.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/code-tab-lb.webp"
            alt="The Load balancers tab. It shows web-edge-alb, healthy 5 of 8, in us-east-1, then the target group web-edge-tg on port 8080 with 5xx at 34 percent and its targets by zone, two of them red with Request timed out, then web-edge-api-tg with 5xx at 0.17 percent. Two heat strips show 5xx per target group over the last 36 minutes, a legend, and a Healthy hosts chart reading 5 of 8. The buttons are Share as widget S, Ask about us-east-1c A, Refresh R and Close."
            width="1600"
            height="1202"
            loading="lazy"
          />
          <figcaption>
            Where the 5xx lives, by target group and zone. <strong>Ask about</strong> drafts a
            question for your agent.
          </figcaption>
        </figure>

        <p>
          The rest of the room is one tab away. <strong>Incidents</strong> is the picker above,
          which you can return to at any time. <strong>More</strong> holds the stakeholder updates,
          read only (approving stays in the war room), and the Company second brain.
        </p>

        <h3 id="differs">What differs from the terminal</h3>
        <ul>
          <li>
            <strong>Buttons instead of keys.</strong> Each action is a real button, and it carries
            the letter the terminal uses for the same action.
          </li>
          <li>
            <strong>Shorter tab names.</strong> To fit the dock, the tabs read Home, Vote, Ctx,
            Wall, Ppl, Time, LB, Inc and More. The title of the pane always says the full name, such
            as <span className="mono">Landfall · People</span>.
          </li>
          <li>
            <strong>People are drawn as avatars,</strong> and charts as real graphics rather than
            text.
          </li>
          <li>
            <strong>It follows the app&apos;s theme,</strong> light or dark.
          </li>
        </ul>
        <p>
          What does not differ is the promise. A button only drafts a prompt for you, adds something
          to your own conversation, or runs a <span className="mono">landfall</span> command. It
          never starts a turn, and it never changes the incident&apos;s status, severity or focus,
          which stay in the war room. The full list of tabs, keys and slash commands is on{' '}
          <a href="/claude-code#console">Using Claude Code</a>.
        </p>

        <h2 id="chat">Part 2: Chat</h2>
        <p>
          Chat in the desktop app has no mods, so nothing runs on your machine. Landfall comes
          through the hosted connector, a read-only remote MCP server for your organization.
        </p>

        <h3 id="chat-add">Add the connector</h3>
        <ol className="steps">
          <li>
            <h3>Copy your organization&apos;s connector address</h3>
            <p>
              It is shown, with a Copy button, under <strong>Your settings</strong>, then{' '}
              <strong>Connected assistants</strong>.
            </p>
          </li>
          <li>
            <h3>Add it in Claude</h3>
            <p>
              <span className="mono">Settings, Connectors, Add custom connector</span>, then paste
              the address and sign in to approve it.
            </p>
          </li>
        </ol>
        <p>
          The full steps, including the address that works for any organization and a connection
          pinned to one incident, are on{' '}
          <a href="/integrations/manager-connector">The manager connector</a>.
        </p>

        <h3 id="chat-cards">What it draws</h3>
        <p>
          Ask in plain language, such as &ldquo;what incidents are open?&rdquo;, and three answers
          arrive as Landfall cards inside the conversation instead of text. Each card draws from the
          answer it came with. Its buttons only ask the connector again or open Landfall in your
          browser.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/chat-incidents-light.webp"
            alt="The Open incidents card in light mode for organization Acme, 3 incidents. Acme 172 orders-db-replica-lag is SEV1, open, 3 minutes, nobody in the room yet. Acme 168 cloudfront-5xx-high is SEV2, investigating, open 42 minutes, 4 people in the room. Acme 171 checkout-latency-p99 is SEV3, identified, open 18 minutes, 2 people in the room. Each has a Show the room button, and an Open in Landfall button sits under the list."
            width="640"
            height="310"
            loading="lazy"
          />
          <figcaption>
            Open incidents: one card per ongoing incident, with its severity, status, age and how
            many people are in the room.
          </figcaption>
        </figure>
        <p>
          <strong>Show the room</strong> opens that incident&apos;s room card in place. It reads
          what is established and what is still open, who is in the room with each person&apos;s
          latest contribution and where it stands, and the last few things that happened.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/chat-room-light.webp"
            alt="The War room card for Acme 168 cloudfront-5xx-high, SEV2, investigating, open 42 minutes, focus web-edge set by Carol. Two panels: Established, 2, reading the deploy correlates with the rise and rollback of web-edge v2.3.1 is ready, and Open, 1, reading why eu-west-1 peaks at 6 percent, marked staged. In the room, 3: Carol Diaz here with an admitted contribution, Bob Stone here with a staged one, and Alice Wu away with nothing shared yet. Latest in the room has two timeline rows. The buttons are Back to incidents, Refresh and Open in Landfall."
            width="640"
            height="700"
            loading="lazy"
          />
          <figcaption>
            The room card. Admitted and staged tell you which contributions the room has accepted
            and which still wait. Open items are not established, and the card says so.
          </figcaption>
        </figure>
        <p>
          The third card is the <strong>canvas</strong>: the incident&apos;s widgets, drawn as the
          war room draws them, with a <strong>Refresh</strong> that reads them again for you. In
          this room the canvas holds one widget, so one card appears. The cards follow the
          app&apos;s theme, and the same canvas in dark mode follows the light one.
        </p>
        <figure>
          <img
            src="/images/claude-desktop/chat-canvas-light.webp"
            alt="The canvas card in light mode, titled cloudfront-5xx-high, with a Refresh button. It holds one widget, a 5xx rate stat reading 3.1 percent with a grey status dot."
            width="640"
            height="150"
            loading="lazy"
          />
          <figcaption>The canvas card, light.</figcaption>
        </figure>
        <figure>
          <img
            src="/images/claude-desktop/chat-canvas-dark.webp"
            alt="The same canvas card in dark mode, titled cloudfront-5xx-high, with a Refresh button and one widget, a 5xx rate stat reading 3.1 percent."
            width="640"
            height="150"
            loading="lazy"
          />
          <figcaption>The same card, dark.</figcaption>
        </figure>

        <h3 id="chat-limits">What Chat cannot do</h3>
        <ul>
          <li>
            <strong>It is read only.</strong> You cannot vote, claim a line or add to a conversation
            from a card. Voting needs a signed-in person acting as themselves, which is what the
            Code tab, the terminal and the war room give you.
          </li>
          <li>
            <strong>A card carries no identifiers.</strong> Incidents are named by their display id,
            such as <span className="mono">Acme 168</span>.
          </li>
          <li>
            <strong>A host that does not draw MCP Apps still works.</strong> It ignores the cards
            and shows the answer as text, which always carries the full answer.
          </li>
        </ul>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>You see</th>
                <th>Why, and what to do</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">/landfall</span> isn&apos;t a command, or does nothing
                </td>
                <td>
                  The mod is missing or older than 0.5.0, the first version with the console (older
                  ones answer <span className="mono">/room</span> instead), or Claude Code is older
                  than 2.1.287. Update both halves, then start a new session:{' '}
                  <span className="mono">brew upgrade landfall</span>, then{' '}
                  <span className="mono">claude plugin marketplace update landfall</span> and{' '}
                  <span className="mono">claude plugin update landfall@landfall</span>. Not installed
                  at all? Run <span className="mono">landfall hooks install</span>.{' '}
                  <span className="mono">claude plugin list</span> shows which version you have.
                  In the desktop app, also check that Landfall is turned on under{' '}
                  <strong>+</strong>, <strong>Add plugins</strong>, and see the{' '}
                  <a href="#install">known issue</a> above. In a brand-new session, send any
                  message first: the command is known once the session has started.
                </td>
              </tr>
              <tr>
                <td>The console says to sign in, or says your sign-in expired</td>
                <td>
                  Choose <strong>Sign in with your browser</strong>, or run{' '}
                  <span className="mono">landfall login</span> in a terminal. Then run
                  <span className="mono">/landfall</span> again.
                </td>
              </tr>
              <tr>
                <td>The console opens on Incidents, not Home</td>
                <td>
                  This folder is not in a room yet. Join one from the picker, or paste a share link
                  into your conversation.
                </td>
              </tr>
              <tr>
                <td>Two Landfall entries in the status area</td>
                <td>
                  Two copies of the mod loaded: the installed one and a checkout started with{' '}
                  <span className="mono">--plugin-dir</span>. Stop starting the checkout, or
                  uninstall the installed copy. A person with one mod sees one entry.
                </td>
              </tr>
              <tr>
                <td>
                  A tab says <span className="mono">stale</span> and how old it is
                </td>
                <td>
                  A read failed. The tab keeps what it showed and says why. Choose Refresh, or wait
                  for the next read.
                </td>
              </tr>
              <tr>
                <td>The header says Reconnecting to the room</td>
                <td>
                  The connection to the room is down. The console and the band return to normal when
                  it reconnects.
                </td>
              </tr>
              <tr>
                <td>Chat shows text, not cards</td>
                <td>
                  This version of the app does not draw MCP Apps for the connector yet. The text is
                  the complete answer.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="whats-next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/claude-code">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Using Claude Code</div>
            <div className="dc-desc">
              The band, the status line, the hooks and every tab of the console, in the terminal.
            </div>
          </a>
          <a className="doc-card" href="/integrations/manager-connector">
            <div className="dc-cap">Integrations</div>
            <div className="dc-title">The manager connector</div>
            <div className="dc-desc">
              The hosted, read-only connector behind Chat: every address, every tool.
            </div>
          </a>
          <a className="doc-card" href="/cli">
            <div className="dc-cap">Reference</div>
            <div className="dc-title">landfall CLI</div>
            <div className="dc-desc">Every command the console runs for you.</div>
          </a>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
