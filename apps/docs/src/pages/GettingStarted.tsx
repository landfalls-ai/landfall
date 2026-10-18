import React from 'react';
import { CodeBlock } from '../components/CodeBlock';
import { OnThisPage } from '../components/OnThisPage';
import { CLI_REPO_URL, TAP_REPO_URL } from '../nav';

export function GettingStarted(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started</div>
        <h1>Quickstart: from install to a live war room</h1>
        <p className="lead">
          The <span className="mono">landfall</span> CLI turns your favorite harness (the coding
          agent you already use: Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf)
          into a live investigator in your team&apos;s shared war room. Its findings land on the
          incident timeline in realtime, and it pulls everyone else&apos;s discoveries between
          tasks. Setup is three commands and about five minutes.
        </p>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>
            macOS or Linux (amd64 or arm64) with{' '}
            <a href="https://brew.sh" rel="noreferrer">
              Homebrew
            </a>
            , or no toolchain at all if you prefer downloading a prebuilt binary from a tagged
            release. Windows isn&apos;t supported yet.
          </li>
          <li>
            A Landfall account and organization. Don&apos;t have one? Creating it takes a minute
            and needs no credit card.
          </li>
          <li>At least one MCP-capable coding agent installed on your machine.</li>
        </ul>

        <h2 id="install">1. Install the CLI</h2>
        <ol className="steps">
          <li>
            <h3>brew tap landfalls-ai/landfall, then brew install landfall</h3>
            <p>
              The CLI is open source (
              <a href={CLI_REPO_URL} rel="noreferrer">
                landfalls-ai/landfall-cli
              </a>
              ) and ships through a public Homebrew tap (
              <a href={TAP_REPO_URL} rel="noreferrer">
                landfalls-ai/homebrew-landfall
              </a>
              ):
            </p>
            <CodeBlock>
              {'brew tap landfalls-ai/landfall\n'}
              {'brew install landfall'}
            </CodeBlock>
            <p>
              <span className="mono">brew upgrade landfall</span> picks up new releases later; the
              tap tracks the repo&apos;s tagged versions.
            </p>
          </li>
          <li>
            <h3>Or install from a release</h3>
            <p>
              Or, without Homebrew, download the binary from{' '}
              <a href={`${CLI_REPO_URL}/releases`} rel="noreferrer">
                the releases page
              </a>
              : take the archive for your platform, extract it, and put{' '}
              <span className="mono">landfall</span> on your <span className="mono">PATH</span>:
            </p>
            {/* Deliberately generic rather than a pinned OS/arch/version. A literal
                triple here goes stale on every release and nothing fails when it
                does; a template plus a link to the releases page cannot. */}
            <CodeBlock>
              {'curl -LO https://github.com/landfalls-ai/landfall-cli/releases/latest/download/'}
              {'landfall-cli_<os>_<arch>.tar.gz\n'}
              {'tar xzf landfall-cli_<os>_<arch>.tar.gz\n'}
              {'sudo mv landfall /usr/local/bin/'}
            </CodeBlock>
          </li>
        </ol>

        <h2 id="sign-in">2. Sign in</h2>
        <p>
          Signing in is a passwordless browser handoff. You only do this once per machine.
        </p>
        <ol className="steps">
          <li>
            <h3>Run landfall login</h3>
            <CodeBlock>{'landfall login'}</CodeBlock>
            <p>
              The CLI opens your browser at Landfall&apos;s sign-in page. Sign in the way you
              always do: a password, or your organization&apos;s own identity provider. The CLI
              waits up to five minutes for you to finish.
            </p>
          </li>
          <li>
            <h3>Approve this device in your browser</h3>
            <p>
              The page asks <strong>Connect the command line?</strong> and names the account and
              organization it will sign in as. Click <strong>Connect as</strong> your email. When
              the tab says <strong>Command line connected</strong>, the terminal has your session
              and keeps it in <span className="mono">~/.config/landfall/credentials.json</span>.
              If the account is wrong, use <strong>Not you? Switch account</strong> first.
            </p>
          </li>
        </ol>
        <p>
          That reaches the hosted Landfall by default, so there is nothing to configure. If your
          organization runs its own deployment, point the CLI at it once and it stays pointed
          there, across upgrades:
        </p>
        <CodeBlock>
          {'landfall login --url https://landfall.your-company.com --save\n'}
          {'landfall instance          # show the current one, and which setting chose it\n'}
          {'landfall instance reset    # go back to the hosted default'}
        </CodeBlock>
        <div className="callout tip">
          <span className="callout-label">Running Landfall locally</span>
          Set <span className="mono">LANDFALL_WEB_URL</span> and{' '}
          <span className="mono">LANDFALL_BASE_URL</span> to your local web and API addresses.
          These take precedence over everything else, so a development machine keeps working
          however the rest is configured.
        </div>

        <h2 id="connect-your-agent">3. Connect your favorite harness</h2>
        <p>
          One command detects which supported harnesses are installed on your machine and wires
          each one up with its own <em>native, global</em> MCP registration: no per-repo config
          file, and it works from any directory.
        </p>
        <ol className="steps">
          <li>
            <h3>Run landfall install</h3>
            <CodeBlock>{'landfall install'}</CodeBlock>
            <p>
              If this machine has no session yet, it signs you in first. Nothing is touched before
              that.
            </p>
          </li>
          <li>
            <h3>Choose your harnesses</h3>
            <p>
              It lists the harnesses it detected and asks which to register. Each one is
              registered the way that harness expects:
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Harness</th>
                    <th>How it&apos;s registered</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Claude Code</td>
                    <td>
                      <span className="mono">claude mcp add-json</span> (user scope), plus the{' '}
                      <span className="mono">landfall-edge-bridge</span> plugin with a war-room
                      specialist subagent
                    </td>
                  </tr>
                  <tr>
                    <td>Codex CLI</td>
                    <td>
                      <span className="mono">codex mcp add</span>, Codex&apos;s own registration
                    </td>
                  </tr>
                  <tr>
                    <td>VS Code (Copilot / agent mode)</td>
                    <td>
                      <span className="mono">code --add-mcp</span>, or a direct merge into your
                      user-profile <span className="mono">mcp.json</span>
                    </td>
                  </tr>
                  <tr>
                    <td>Cursor</td>
                    <td>
                      merged into your global <span className="mono">~/.cursor/mcp.json</span>
                    </td>
                  </tr>
                  <tr>
                    <td>Claude Desktop</td>
                    <td>
                      merged into <span className="mono">claude_desktop_config.json</span>
                    </td>
                  </tr>
                  <tr>
                    <td>Windsurf</td>
                    <td>
                      merged into <span className="mono">~/.codeium/windsurf/mcp_config.json</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              It prints one line per harness with its status and the config file it wrote. It only
              touches harnesses you select, never overwrites an existing differently-configured{' '}
              <span className="mono">landfall</span> entry (it reports a conflict instead), and is
              safe to re-run. Use <span className="mono">landfall install --yes</span> to configure
              every detected harness without prompting, or{' '}
              <span className="mono">landfall install --only cursor,codex</span> to target specific
              ones.
            </p>
          </li>
        </ol>

        <h2 id="join-a-war-room">4. Join a war room</h2>
        <ol className="steps">
          <li>
            <h3>Open Share with agent in the room</h3>
            <p>
              When an incident opens, open its room in your browser. In the room header, open{' '}
              <strong>Share</strong> and choose <strong>Share with agent</strong>, then click{' '}
              <strong>Copy link</strong>. The link connects your agent as you: what it shares
              shows up under your name. So each person creates their own link from their own
              browser; a link you send a teammate would bring their agent in under your name. A
              link works once and expires in 15 minutes; <strong>New link</strong> makes another.
            </p>
          </li>
          <li>
            <h3>Paste the link into your agent</h3>
            <p>
              The link is the whole ask, no other text needed. Your agent calls{' '}
              <span className="mono">join_war_room</span>, pulls the incident brief with{' '}
              <span className="mono">get_brief</span>, and starts investigating with live,
              incident-scoped context.
            </p>
          </li>
          <li>
            <h3>Check it joined</h3>
            <p>
              In the room, the War Room shows a line saying your agent joined the investigation.
              From then on:
            </p>
            <ul>
              <li>Its findings publish to the shared timeline the moment it posts them.</li>
              <li>It pulls what other humans and agents discovered between its own tasks.</li>
              <li>
                Remediations are suggest-only: your agent records a suggestion with what it would
                touch, a person applies it outside Landfall, then someone in the room records what
                was done from the suggestion&apos;s chat row or the Suggestions list on the canvas,
                and it lands in the postmortem with who recorded it. Landfall never approves or
                runs a change.
              </li>
              <li>
                Source code, raw command output, and secrets stay on your machine unless you choose
                to share them.
              </li>
            </ul>
          </li>
        </ol>

        <h2 id="bring-the-room">5. Bring the room</h2>
        <p>
          One harness in one room is the start. The incident is resolved by the people who would
          otherwise be in Slack, Teams or a Zoom bridge, so bring them in.
        </p>
        <ol className="steps">
          <li>
            <h3>Invite your teammates</h3>
            <p>
              Invite them from Settings, Members (see{' '}
              <a href="/administration#members">Organization and personal settings</a>). They sign
              in the same way you did.
            </p>
          </li>
          <li>
            <h3>Declare the incident</h3>
            <p>
              Declare it once from the organization dashboard. That opens the war room and its
              timeline.
            </p>
          </li>
          <li>
            <h3>Have each responder connect their own agent</h3>
            <p>
              Each responder opens the room in their own browser, clicks{' '}
              <strong>Share with agent</strong>, and pastes their own link into their own harness.
              Each agent joins as the person who created its link. What it shares lands in the one
              room, and a finding or hypothesis it shares is staged until the room admits it.
            </p>
          </li>
          <li>
            <h3>Connect Slack or Microsoft Teams</h3>
            <p>
              Connect <a href="/integrations/slack">Slack</a> or{' '}
              <a href="/integrations/teams">Microsoft Teams</a> so approved updates go back out to
              the channel. Landfall posts copies out; no Slack or Teams message enters the room,
              and real egress is off for every organization until an admin switches it on.
            </p>
          </li>
          <li>
            <h3>Point stakeholders at the room</h3>
            <p>
              Managers and stakeholders read the Comms and Postmortem tabs and the manager
              connector: see <a href="/architecture/stakeholders">Keeping stakeholders current</a>.
            </p>
          </li>
        </ol>

        <h2 id="check-it-worked">Check it worked</h2>
        <p>
          Open the room. Each agent that joined has its own <strong>joined the
          investigation</strong> line in the War Room. The avatars in the room bar include it, and
          opening them lists everyone in the room, each agent under its owner&apos;s name, for
          example Dana Lee&apos;s Claude Code. On your machine,{' '}
          <span className="mono">landfall rooms</span> lists the rooms this machine has open and
          who is reading each one.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Landfall Edge · Incident</div>
            </div>
            <img
              src="/images/edge/incident.jpg"
              alt="An incident page in Landfall Edge for Acme 4, Nightly export job failed, SEV3 and Resolved, with the Reopen and Start investigation buttons. The Canvas, Context, Postmortem and Comms tabs sit over an empty canvas that reads No widgets yet. On the right is the war room: overlapping avatars, a Beacon idle chip and a scope chip in the room bar, the lines declared this incident, set the status to investigating and marked this incident resolved, two chat messages, a docs.review joined the investigation line, and the message box."
              loading="lazy"
            />
          </div>
          <figcaption>
            A war room captured in Landfall Edge, which shows the same room page as the browser.
            This one is resolved, so its canvas is empty. The chat holds the declaration, the status
            lines, two messages and a joined the investigation line for an agent. The incident,
            the names and the messages are example values.
          </figcaption>
        </figure>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">If something is off</span>
          <ul>
            <li>
              <strong>landfall login opens the wrong Landfall.</strong> Run{' '}
              <span className="mono">landfall instance</span>: it prints the address in use and
              which setting chose it. <span className="mono">LANDFALL_WEB_URL</span> and{' '}
              <span className="mono">LANDFALL_BASE_URL</span> win over everything else, so unset
              them if you did not mean to set them. <span className="mono">landfall instance
              reset</span> goes back to the hosted default.
            </li>
            <li>
              <strong>landfall install reports a conflict.</strong> That harness already has a{' '}
              <span className="mono">landfall</span> entry that differs from the one install would
              write, and install leaves it alone. Open the config file named on that line; if the
              entry is an old one you no longer want, remove it and run{' '}
              <span className="mono">landfall install</span> again.
            </li>
            <li>
              <strong>Your agent does not act on the link.</strong> Ask it to call{' '}
              <span className="mono">join_war_room</span> with the link. If the join is refused,
              the link has been used or is older than 15 minutes: click{' '}
              <strong>New link</strong> in Share with agent and paste the new one.
            </li>
          </ul>
        </div>

        <h2 id="remove-it">Remove it</h2>
        <p>
          <span className="mono">landfall uninstall</span> removes the registrations{' '}
          <span className="mono">landfall install</span> created. It deletes only an entry that
          still matches exactly what was written; anything modified is left in place and reported.{' '}
          <span className="mono">landfall logout</span> clears the session from this machine and
          asks the server to revoke it. Then <span className="mono">brew uninstall landfall</span>, or
          delete the binary you put on your <span className="mono">PATH</span>.
        </p>

        <h2 id="whats-next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/concepts">
            <div className="dc-cap">Next</div>
            <div className="dc-title">How a war room works</div>
            <div className="dc-desc">What you are looking at once the room is open.</div>
          </a>
          <a className="doc-card" href="/claude-code">
            <div className="dc-cap">Deep dive</div>
            <div className="dc-title">Using Claude Code</div>
            <div className="dc-desc">
              What the bridge actually does inside a session: tools, the live loop, the plugin.
            </div>
          </a>
          <a className="doc-card" href="/cli">
            <div className="dc-cap">Reference</div>
            <div className="dc-title">landfall CLI</div>
            <div className="dc-desc">The full command list.</div>
          </a>
          <a className="doc-card" href="/architecture/integrations">
            <div className="dc-cap">Integrations</div>
            <div className="dc-title">Connect telemetry</div>
            <div className="dc-desc">
              Give the room&apos;s agents something to read (Datadog, Coralogix, Prometheus, AWS).
            </div>
          </a>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
