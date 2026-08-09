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
        </a>{' '}
        — its README is the authoritative, always-current reference; this page is the short map.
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
                deletes an entry that still matches exactly what was written — anything modified is
                left in place and reported.
              </td>
            </tr>
            <tr>
              <td>
                <span className="mono">landfall serve</span>
              </td>
              <td>
                Run the MCP Edge Bridge on stdio. Harnesses invoke this themselves via the
                registration — you rarely run it by hand.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 id="issues-contributions">Issues &amp; contributions</h2>
      <p>
        Found a bug, or a harness we don&apos;t support yet? Open an issue on{' '}
        <a href={`${CLI_REPO_URL}/issues`} rel="noreferrer">
          the GitHub repo
        </a>{' '}
        — the CLI is developed in the open.
      </p>
    </div>
  );
}
