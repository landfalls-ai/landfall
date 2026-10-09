import React from 'react';
import { CodeBlock } from '../components/CodeBlock';
import { OnThisPage } from '../components/OnThisPage';
import { CLI_REPO_URL, TAP_REPO_URL } from '../nav';

export function CliReference(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Reference</div>
        <h1>landfall CLI</h1>
        <p className="lead">
          The <span className="mono">landfall</span> CLI is open source at{' '}
          <a href={CLI_REPO_URL} rel="noreferrer">
            landfalls-ai/landfall-cli
          </a>
          , and its README is the authoritative, always-current reference. This page is the short
          map of its commands, their flags, and the environment variables it reads.
        </p>

        <h2 id="install-upgrade">Install and upgrade</h2>
        <CodeBlock>
          {'brew tap landfalls-ai/landfall\n'}
          {'brew install landfall\n'}
          {'brew upgrade landfall   '}
          <span className="faint"># later, to pick up new releases</span>
        </CodeBlock>
        <p>
          The Homebrew cask lives in the public tap at{' '}
          <a href={TAP_REPO_URL} rel="noreferrer">
            landfalls-ai/homebrew-landfall
          </a>
          . Builds exist for macOS and Linux on amd64 and arm64; the{' '}
          <a href="/getting-started#install">Quickstart</a> shows the download-only install.
        </p>

        <h2 id="authenticating">Authenticating</h2>
        <p>
          <span className="mono">landfall login</span> opens your browser and signs this machine in
          the same way you already sign in to Landfall on the web: password, or your
          organization&apos;s own identity provider if it has one connected. The CLI never needs to
          know which: your browser resolves that, and hands a working, org-pinned session back to
          the terminal that asked for it. There is nothing different to configure for an
          organization with SSO; the same command works either way.
        </p>
        <p>
          That session renews itself silently in the background from then on: no re-prompt, no flag
          to turn on. You only see the browser again if you explicitly{' '}
          <span className="mono">landfall logout</span>, or an organization admin revokes all
          sessions.
        </p>
        <p>
          For anywhere <span className="mono">login</span>&apos;s browser handoff can&apos;t reach,
          such as a CI job, a cron job or a headless machine with no browser to open, create a
          personal API key under <strong>Your settings</strong>, <strong>API keys</strong> (steps on{' '}
          <a href="/administration#api-keys">Organization and personal settings</a>). The full key
          is shown exactly once, at creation; store it wherever your script or CI system keeps
          secrets. Present it as a bearer token on any request:
        </p>
        <CodeBlock>
          {'curl -H "Authorization: Bearer lf_key_…" \\\n'}
          {'  https://api.landfalls.ai/o/<your-org-slug>/incidents'}
        </CodeBlock>
        <p>
          A key is scoped to the one organization it was created for and to your own account&apos;s
          access within it, never more. Revoke it any time from the same tab; revocation takes
          effect on the very next request. Up to 10 active keys per organization, so keys for
          different machines or jobs can be told apart and rotated independently.
        </p>

        <h2 id="commands">Commands</h2>
        <p>
          <span className="mono">landfall --help</span> prints the command list in the terminal.
        </p>
        <h3 id="commands-sign-in">Sign-in, instance and version</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Command</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">
                    landfall login [--url &lt;address&gt;] [--save] [--json]
                  </span>
                </td>
                <td>
                  Sign this machine in via a passwordless browser handoff. Needed once, before{' '}
                  <span className="mono">install</span>. <span className="mono">--url</span> signs
                  in to a specific Landfall; <span className="mono">--save</span> also makes it the
                  default for later commands; <span className="mono">--json</span> prints the
                  outcome as JSON lines (see{' '}
                  <a href="#commands-console">Console and read commands</a>).
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall logout</span>
                </td>
                <td>Clear the cached session from this machine and ask the server to revoke it.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall instance</span>
                </td>
                <td>
                  Show the web, API and docs addresses the CLI uses, and which setting chose them.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall instance set &lt;address&gt;</span>
                </td>
                <td>Make that address the default Landfall. Sign in again afterwards.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall instance reset</span>
                </td>
                <td>Go back to the hosted default.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall version</span>
                </td>
                <td>
                  Print this build&apos;s version and exit. <span className="mono">--version</span>{' '}
                  and <span className="mono">-v</span> do the same.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="commands-setup">Harness and hook setup</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Command</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">
                    landfall install [--yes] [--only &lt;ids&gt;] [--dry-run]
                  </span>
                </td>
                <td>
                  Detect the coding harnesses on this machine and register the{' '}
                  <span className="mono">landfall</span> MCP server with each one you select. Signs
                  in first when there is no session. Idempotent and conflict-safe.{' '}
                  <span className="mono">--yes</span> takes every detected harness without a prompt;{' '}
                  <span className="mono">--only</span> takes a comma-separated list of{' '}
                  <span className="mono">claude-code</span>, <span className="mono">codex</span>,{' '}
                  <span className="mono">vscode</span>, <span className="mono">cursor</span>,{' '}
                  <span className="mono">claude-desktop</span> and{' '}
                  <span className="mono">windsurf</span>; <span className="mono">--dry-run</span>{' '}
                  reports what it would do and writes nothing.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall uninstall [--yes] [--only &lt;ids&gt;]</span>
                </td>
                <td>
                  Remove the registrations <span className="mono">install</span> created. Only
                  deletes an entry that still matches exactly what was written; anything modified is
                  left in place and reported.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">
                    landfall hooks install [--only &lt;ids&gt;] [--dry-run]
                  </span>
                </td>
                <td>
                  Register lifecycle hooks in every hook host it detects (
                  <span className="mono">claude-code</span>, <span className="mono">codex</span>,{' '}
                  <span className="mono">cursor</span>), plus the status line in Claude Code. No
                  sign-in needed. What each hook does is on{' '}
                  <a href="/claude-code#hooks-and-status">Using Claude Code</a>.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall hooks uninstall [--only &lt;ids&gt;]</span>
                </td>
                <td>
                  Remove only Landfall&apos;s hook entries (and its Claude Code status line). An
                  entry someone edited by hand stays.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall hooks policy [--init]</span>
                </td>
                <td>
                  Print the local production allow-list and exactly what each rule would report.{' '}
                  <span className="mono">--init</span> writes a documented starter file and never
                  overwrites an existing one.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall hooks stop [--block]</span>
                </td>
                <td>
                  What the registered Stop hook runs; you do not type it. By default it tells you
                  room news is waiting and never makes your agent take another turn.{' '}
                  <span className="mono">--block</span> (or{' '}
                  <span className="mono">LANDFALL_STOP_HOOK=block</span>) makes it refuse a
                  conclusion while the room holds news the agent has not seen.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall connect aws</span>
                </td>
                <td>
                  Connect your AWS account with your own <span className="mono">aws</span> CLI. See{' '}
                  <a href="/integrations/aws">AWS</a>.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="commands-rooms">Rooms</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Command</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">landfall serve [--link &lt;URL&gt;]</span>
                </td>
                <td>
                  Run the MCP Edge Bridge on stdio: join the incident and expose the twelve war-room
                  tools to whatever agent started it. It is the default command, so a bare{' '}
                  <span className="mono">landfall</span> or a bare URL runs it. Harnesses invoke
                  this themselves via the registration. <span className="mono">--link</span> (or{' '}
                  <span className="mono">LANDFALL_LINK</span>) pre-joins from a share link; after{' '}
                  <span className="mono">landfall login</span>, a plain incident URL joins as you
                  with no share link. If the bridge&apos;s local queue cannot be opened, serve logs
                  once and falls back to a direct surface of nineteen tools: the publish and vetting
                  verbs (<span className="mono">post_finding</span>,{' '}
                  <span className="mono">note</span>, <span className="mono">post_widget</span>,{' '}
                  <span className="mono">stage_claim</span>,{' '}
                  <span className="mono">corroborate_claim</span>,{' '}
                  <span className="mono">contest_claim</span>,{' '}
                  <span className="mono">flag_context</span>) and{' '}
                  <span className="mono">record_activity</span> appear directly, and{' '}
                  <span className="mono">share_with_room</span> is absent.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall join [URL]</span>
                </td>
                <td>
                  Join an incident and keep presence alive without exposing MCP tools;{' '}
                  <span className="mono">Ctrl-C</span> to leave.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall note &quot;…&quot;</span>
                </td>
                <td>Post a one-off finding to the room straight from your terminal, then exit.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall leave</span>
                </td>
                <td>Leave the incident.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall status</span>
                </td>
                <td>
                  One line of room status (the room, new items, held shares, votes awaited), for a
                  Claude Code status line. Prints nothing when no session is in a room, and always
                  exits 0.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall rooms [--json]</span>
                </td>
                <td>
                  The rooms this machine has open, their agent sessions, and who is reading each,
                  with each reader&apos;s position.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall daemon</span>,{' '}
                  <span className="mono">landfall daemon stop</span>
                </td>
                <td>
                  The room daemon: one per user on each machine, holding each room&apos;s connection
                  and a separate reading position per reader. <span className="mono">serve</span>{' '}
                  starts it in the background; <span className="mono">landfall daemon</span> runs it
                  in the foreground and <span className="mono">daemon stop</span> stops it.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="commands-held">Working-directory hold</h3>
        <p>
          A share that names your working directory is held on your machine until you release it.
          None of these is an MCP tool, so an agent cannot call them.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Command</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">landfall held [--room &lt;incidentId&gt;]</span>
                </td>
                <td>List what is held for this checkout&apos;s room.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall held drop &lt;id&gt;</span>
                </td>
                <td>Discard one held share.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall allow-cwd [--room &lt;incidentId&gt;]</span>
                </td>
                <td>
                  Let working-directory content into that room and release every held share. They
                  publish from your agent&apos;s session within a few seconds.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <h3 id="commands-console">Console and read commands</h3>
        <p>
          These commands exist mainly for the Claude Code mod and its
          <span className="mono">/landfall</span> console (see{' '}
          <a href="/claude-code#console">Using Claude Code</a> and{' '}
          <a href="/claude-desktop">Using the Claude desktop app</a>), which draws what they print.
          Most print <strong>one JSON object on one line and exit 0 even when they fail</strong>, as{' '}
          <span className="mono">
            {'{'}&quot;ok&quot;:false,&quot;error&quot;:&quot;...&quot;{'}'}
          </span>{' '}
          with a sentence a person can act on, so a caller reads <span className="mono">ok</span>{' '}
          rather than an exit code. <span className="mono">watch</span> prints a line per change,
          and <span className="mono">whoami</span> prints text unless you pass{' '}
          <span className="mono">--json</span>. They are not listed in{' '}
          <span className="mono">landfall --help</span>, but you can run any of them yourself, for
          example <span className="mono">landfall incidents | jq .</span>.
        </p>
        <p>
          The commands that read a room take <span className="mono">--room</span> (a room key, an
          incident id or a display id like <span className="mono">168</span>) when this folder reads
          more than one room, and <span className="mono">--host</span> to name the agent host they
          run for. By default they read this folder&apos;s room; a folder in no room answers that it
          is not in a war room. Reads that the server resolves per viewer run as you, with your own
          sign-in; the rest use the room&apos;s own session.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Command</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">landfall whoami [--json]</span>
                </td>
                <td>
                  Say whether this machine is signed in, without any network call. With{' '}
                  <span className="mono">--json</span>: <span className="mono">signedIn</span>, the
                  organization, the Landfall address, when the sign-in expires and whether it can
                  renew itself. When it is not signed in, <span className="mono">reason</span> is{' '}
                  <span className="mono">none</span>, <span className="mono">expired</span> or{' '}
                  <span className="mono">other-instance</span> (the sign-in is for a different
                  Landfall).
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall login --json</span>
                </td>
                <td>
                  The same sign-in as <span className="mono">landfall login</span> (it takes{' '}
                  <span className="mono">--url</span> and <span className="mono">--save</span> too),
                  but it prints the sign-in address and then the outcome as JSON lines on stdout, so
                  a program can show the link itself. The console&apos;s sign-in button runs this.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall join --incident &lt;incidentId&gt;</span>
                </td>
                <td>
                  Join an incident&apos;s room from your own sign-in, with no share link. It mints a
                  share link with your sign-in, redeems it as{' '}
                  <span className="mono">landfall join &lt;link&gt;</span> does, and attaches this
                  folder, so the band, status line and hooks see the room at once. Prints one JSON
                  line. The console&apos;s Join button runs this; your agent adopts the room on its
                  next tool call.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall incidents [--all]</span>
                </td>
                <td>
                  Your organization&apos;s open incidents, the rooms you are in first.{' '}
                  <span className="mono">--all</span> also lists incidents resolved in the last 24
                  hours. Needs <span className="mono">landfall login</span>.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall brief</span>
                </td>
                <td>
                  The room&apos;s shared context: the established and open items, who is here, the
                  scope and focus, and the organization&apos;s instructions version, as text and as
                  structured fields. The text is what your agent reads from{' '}
                  <span className="mono">get_brief</span>.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall artifacts</span>
                </td>
                <td>The files shared in the room, with type, size, who shared them and when.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">
                    landfall artifact &lt;id&gt; [--max-chars &lt;n&gt;] [--bytes]
                  </span>
                </td>
                <td>
                  One shared file. A text file comes back as text up to{' '}
                  <span className="mono">--max-chars</span> characters (20,000 by default), with how
                  much was cut. <span className="mono">--bytes</span> also returns the file as
                  base64 when it is 256 KB or smaller.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">
                    landfall timeline [--kind &lt;kind&gt;] [--limit &lt;n&gt;] [--before
                    &lt;seq&gt;]
                  </span>
                </td>
                <td>
                  The room&apos;s timeline. <span className="mono">--kind</span> is{' '}
                  <span className="mono">all</span> (the default),{' '}
                  <span className="mono">findings</span>, <span className="mono">status</span>,{' '}
                  <span className="mono">beacon</span>, <span className="mono">people</span> or{' '}
                  <span className="mono">other</span>. <span className="mono">--limit</span> is how
                  many rows (50 by default, 200 at most); <span className="mono">--before</span>{' '}
                  pages back from a row&apos;s number.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall wall [--person &lt;id|me&gt;]</span>
                </td>
                <td>
                  The room&apos;s shared wall: its widgets, with their data read again as you, so a
                  widget you cannot read is listed as unavailable with the reason.{' '}
                  <span className="mono">--person</span> reads one person&apos;s own dashboard
                  instead; <span className="mono">me</span> is yours, and the answer lists everyone
                  who has one.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">
                    landfall lb [--lb &lt;name or ARN&gt;] [--minutes &lt;n&gt;]
                  </span>
                </td>
                <td>
                  Load balancers read through the room&apos;s AWS connection: targets by zone with
                  their health, and 5xx per target group (CloudWatch reports 5xx per target group,
                  not per target). <span className="mono">--lb</span> picks one;{' '}
                  <span className="mono">--minutes</span> is the window (60 by default, 360 at
                  most). At most three load balancers are read.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">
                    landfall vote --claim &lt;seq&gt; --position &lt;corroborate|contest&gt;
                    [--reason &quot;&lt;text&gt;&quot;]
                  </span>
                </td>
                <td>
                  Record your position on a staged finding, as you and never as your agent, with
                  your own sign-in. <span className="mono">--claim</span> is the finding&apos;s
                  number; <span className="mono">--reason</span> is one line of why, which the
                  console asks for when you contest. The answer says whether your vote admitted the
                  finding.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">
                    landfall lines claim --label &quot;&lt;text&gt;&quot;
                    <br />
                    landfall lines release --claim &lt;claimId&gt;
                  </span>
                </td>
                <td>
                  Claim a line of investigation so two people do not chase the same lead, or hand
                  one back. A line is held by a person, never an agent, so both run on your own
                  sign-in. Two people who claim the same words claim the same line, and the second
                  is told who has it.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall comms</span>
                </td>
                <td>
                  The stakeholder updates drafted for the room, newest first, each as{' '}
                  <span className="mono">draft</span>, <span className="mono">approved</span>,{' '}
                  <span className="mono">sent</span> or <span className="mono">failed</span>. Read
                  only: approving stays in the war room.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall brain [--q &quot;&lt;words&gt;&quot;]</span>
                </td>
                <td>
                  The Company second brain. Without <span className="mono">--q</span>, what the
                  brain holds for this room; with it, a search across your organization&apos;s brain
                  (ten matches at most; needs <span className="mono">landfall login</span>).
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall open &lt;url&gt;</span>
                </td>
                <td>
                  Open an address in your browser, only when it is on the web host of the Landfall
                  this CLI points at. Anything else is refused.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall watch [--tick-ms &lt;n&gt;]</span>
                </td>
                <td>
                  A stream, not a one-off: it prints one JSON line whenever what you would see in
                  the room changes (the status line, the rooms, the votes asked of you), following
                  the room daemon&apos;s own push. The mod starts it once per session. It marks
                  nothing as read, and it ends when its parent process is gone or its output closes.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">landfall chart --query &apos;&lt;json&gt;&apos;</span>
                </td>
                <td>
                  Put a metric your agent just read on the room&apos;s dashboard as a chart.{' '}
                  <span className="mono">--query</span> is the read as{' '}
                  <span className="mono">query_signals</span> took it (source, operation, params,
                  connection, account, title). The mod&apos;s add-chart key runs this. Unlike the
                  others it exits 1 when nothing was queued.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p>
          For what the bridge actually does inside a session (the tools, the realtime loop, the
          Claude Code plugin), see <a href="/claude-code">Using Claude Code</a>.
        </p>

        <h2 id="environment-variables">Environment variables</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Variable</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">LANDFALL_WEB_URL</span>
                </td>
                <td>
                  The web address to sign in at. Wins over every other setting, together with{' '}
                  <span className="mono">LANDFALL_BASE_URL</span>.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LANDFALL_BASE_URL</span>
                </td>
                <td>The API address. Wins over every other setting.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LANDFALL_URL</span>
                </td>
                <td>
                  One address for both web and API, like <span className="mono">login --url</span>.
                  Below the two variables above, above the saved default.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LANDFALL_LINK</span>
                </td>
                <td>The share link to use when none is given on the command line.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LANDFALL_DAEMON</span>
                </td>
                <td>
                  Set to <span className="mono">0</span> and <span className="mono">serve</span>{' '}
                  neither starts nor uses the room daemon; it keeps its own connection and its own
                  reading position.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LANDFALL_STOP_HOOK</span>
                </td>
                <td>
                  Set to <span className="mono">block</span> and the Stop hook refuses a conclusion
                  while the room holds unseen news, instead of only telling you.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="issues-contributions">Issues and contributions</h2>
        <p>
          Found a bug, or a harness we don&apos;t support yet? Open an issue on{' '}
          <a href={`${CLI_REPO_URL}/issues`} rel="noreferrer">
            the GitHub repo
          </a>
          ; the CLI is developed in the open.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
