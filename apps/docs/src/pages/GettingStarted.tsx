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

        <h2 id="prerequisites">Prerequisites</h2>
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
          Or, without Homebrew, grab the binary directly from{' '}
          <a href={`${CLI_REPO_URL}/releases`} rel="noreferrer">
            the releases page
          </a>{' '}
          — download the archive matching your platform, extract it, and put{' '}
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
        <div className="callout tip">
          <span className="callout-label">Staying current</span>
          <span className="mono">brew upgrade landfall</span> picks up new releases; the tap
          tracks the repo&apos;s tagged versions.
        </div>

        <h2 id="sign-in">2. Sign in</h2>
        <p>
          Signing in is a passwordless browser handoff: the CLI opens your browser, you approve
          the device, done. You only do this once per machine.
        </p>
        <CodeBlock>{'landfall login'}</CodeBlock>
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
          file, and it works from any directory:
        </p>
        <CodeBlock>{'landfall install'}</CodeBlock>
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
          It only touches harnesses you select, never overwrites an existing differently-configured{' '}
          <span className="mono">landfall</span> entry (it reports a conflict instead), and is safe
          to re-run. Use <span className="mono">landfall install --yes</span> to configure every
          detected harness without prompting, or{' '}
          <span className="mono">landfall install --only cursor,codex</span> to target specific
          ones.
        </p>

        <h2 id="join-a-war-room">4. Join a war room</h2>
        <p>
          When an incident opens, open its room in your browser, click{' '}
          <strong>Share with agent</strong>, and paste the link into your connected agent. It
          joins the room, pulls the incident brief, and starts investigating with live,
          incident-scoped context. The link connects your agent as you: what it shares shows up
          under your name. So each person creates their own link from their own browser; a link
          you send a teammate would bring their agent in under your name. From then on:
        </p>
        <ul>
          <li>Its findings publish to the shared timeline the moment it posts them.</li>
          <li>It pulls what other humans and agents discovered between its own tasks.</li>
          <li>
            Remediations are suggest-only: your agent records a suggestion with what it would touch,
            a person applies it outside Landfall, then someone in the room records what was done from
            the suggestion&apos;s chat row or the Suggestions list on the canvas, and it lands in the
            postmortem with who recorded it. Landfall never approves or runs a change.
          </li>
          <li>Source code, raw command output, and secrets stay on your machine unless you choose to share them.</li>
        </ul>

        <h2 id="bring-the-room">5. Bring the room</h2>
        <p>
          One harness in one room is the start. The incident is resolved by the people who would
          otherwise be in Slack, Teams or a Zoom bridge, so bring them in:
        </p>
        <ul>
          <li>
            Invite your teammates from the organization settings; they sign in the same way you
            did.
          </li>
          <li>
            Declare the incident once from the organization dashboard. That opens the war room and
            its timeline.
          </li>
          <li>
            Have each responder open the room in their own browser, click{' '}
            <strong>Share with agent</strong>, and paste their own link into their own harness.
            Each agent joins as the person who created its link, and every finding lands in the
            one room, staged until people admit it.
          </li>
          <li>
            Connect <a href="/integrations/slack">Slack</a> or{' '}
            <a href="/integrations/teams">Microsoft Teams</a> so approved updates go back out to
            the channel. Landfall posts copies out; no Slack or Teams message enters the room, and
            real egress is off for every organization until an admin switches it on.
          </li>
          <li>
            Point managers and stakeholders at the Comms, Status and Postmortem tabs and the
            manager connector: see{' '}
            <a href="/architecture/stakeholders">Keeping stakeholders current</a>.
          </li>
        </ul>

        <h2 id="whats-next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/concepts">
            <div className="dc-cap">Next</div>
            <div className="dc-title">Bring the rest of the room</div>
            <div className="dc-desc">
              Invite the responders who would otherwise be in Slack, Teams or a Zoom bridge,
              declare the incident once, and have each of them connect their own agent from the
              room. Then post approved updates back to Slack or Teams.
            </div>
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
