import React from 'react';
import { CodeBlock } from '../components/CodeBlock';
import { CLI_REPO_URL, TAP_REPO_URL } from '../nav';

export function CliReference(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Reference</div>
      <h1>landfall CLI</h1>
      <p className="lead">
        The <span className="mono">landfall</span> CLI is open source at{' '}
        <a href={CLI_REPO_URL} rel="noreferrer">
          landfalls-ai/landfall-cli
        </a>
        , its README is the authoritative, always-current reference; this page is the short map.
      </p>

      <h2 id="install-upgrade">Install &amp; upgrade</h2>
      <CodeBlock>
        {'brew tap landfalls-ai/landfall\n'}
        {'brew install landfall\n'}
        {'brew upgrade landfall   '}
        <span className="faint"># later, to pick up new releases</span>
      </CodeBlock>
      <p>
        The Homebrew formula lives in the public tap at{' '}
        <a href={TAP_REPO_URL} rel="noreferrer">
          landfalls-ai/homebrew-landfall
        </a>
        .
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
        That session renews itself silently in the background from then on: no re-prompt, no
        flag to turn on. You only see the browser again if you explicitly{' '}
        <span className="mono">landfall logout</span>, or an organization admin revokes all
        sessions.
      </p>
      <p>
        For anywhere <span className="mono">login</span>&apos;s browser handoff can&apos;t reach,
        a CI job, a cron job, a headless machine with no browser to open, create a personal API
        key instead. In the web app, go to <span className="mono">Settings &rarr; Security</span>{' '}
        for any organization you belong to and use the <strong>API keys</strong> panel to mint one.
        The full key is shown exactly once, at creation; store it wherever your script or CI
        system keeps secrets. Present it as a bearer token on any request:
      </p>
      <CodeBlock>
        {'curl -H "Authorization: Bearer lf_key_…" \\\n'}
        {'  https://api.landfalls.ai/o/<your-org-slug>/incidents'}
      </CodeBlock>
      <p>
        A key is scoped to the one organization it was created for and to your own account&apos;s
        access within it, never more. Revoke it any time from the same panel; revocation takes
        effect on the very next request. Up to 10 active keys per organization, so keys for
        different machines or jobs can be told apart and rotated independently.
      </p>

      <h2 id="commands">Commands</h2>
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
                <span className="mono">landfall login</span>
              </td>
              <td>
                Sign this machine in via a passwordless browser handoff. Needed once, before{' '}
                <span className="mono">install</span>.
              </td>
            </tr>
            <tr>
              <td>
                <span className="mono">landfall install</span>
              </td>
              <td>
                Detect the coding harnesses on this machine and register the{' '}
                <span className="mono">landfall</span> MCP server with each one you select.
                Idempotent and conflict-safe. Flags: <span className="mono">--yes</span> (all
                detected, no prompt), <span className="mono">--only &lt;list&gt;</span> (target
                specific harnesses).
              </td>
            </tr>
            <tr>
              <td>
                <span className="mono">landfall uninstall</span>
              </td>
              <td>
                Remove the registrations <span className="mono">install</span> created. Only
                deletes an entry that still matches exactly what was written; anything modified is
                left in place and reported.
              </td>
            </tr>
            <tr>
              <td>
                <span className="mono">landfall serve</span>
              </td>
              <td>
                Run the MCP Edge Bridge on stdio: join the incident and expose the twelve war-room
                tools to whatever agent started it. Harnesses invoke this themselves via the
                registration; <span className="mono">--link &lt;shareURL&gt;</span> (or{' '}
                <span className="mono">LANDFALL_LINK</span>) pre-joins from a share link. If the
                bridge&apos;s local queue cannot be opened, serve logs once and falls back to a
                direct surface of nineteen tools: the publish and vetting verbs (
                <span className="mono">post_finding</span>, <span className="mono">note</span>,{' '}
                <span className="mono">post_widget</span>, <span className="mono">stage_claim</span>
                , <span className="mono">corroborate_claim</span>,{' '}
                <span className="mono">contest_claim</span>, <span className="mono">flag_context</span>
                ) and <span className="mono">record_activity</span> appear directly, and{' '}
                <span className="mono">share_with_room</span> is absent.
              </td>
            </tr>
            <tr>
              <td>
                <span className="mono">landfall join</span>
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
              <td>Post a one-off finding to the room straight from your terminal.</td>
            </tr>
            <tr>
              <td>
                <span className="mono">landfall leave</span>
              </td>
              <td>Leave the incident.</td>
            </tr>
            <tr>
              <td>
                <span className="mono">landfall logout</span>
              </td>
              <td>Clear the cached session from this machine and revoke it server-side.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        For what the bridge actually does inside a session (the tools, the realtime loop, the
        Claude Code plugin), see <a href="/claude-code">Using Claude Code</a>.
      </p>

      <h2 id="issues-contributions">Issues &amp; contributions</h2>
      <p>
        Found a bug, or a harness we don&apos;t support yet? Open an issue on{' '}
        <a href={`${CLI_REPO_URL}/issues`} rel="noreferrer">
          the GitHub repo
        </a>
        , the CLI is developed in the open.
      </p>
    </div>
  );
}
