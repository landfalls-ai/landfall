import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function GithubDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Source control</div>
        <h1>Connecting GitHub to Landfall</h1>
        <p className="lead">
          Connect a GitHub organization so Beacon, the room&apos;s AI agent, can search code, read
          commits and pull requests, and trace an incident back to the change that caused it.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> the <span className="mono">Landfalls Incident Response</span>{' '}
            GitHub App, installed on your organization. There is no key to paste.
          </li>
          <li>
            <strong>As a trigger:</strong> the same App. You choose which GitHub events open an
            incident; see <a href="#trigger">Opening incidents from GitHub</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Datadog alert</div>
            <div className="fn">error in checkout-service</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Beacon</div>
            <div className="fn">correlates the deploy SHA</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">GitHub</div>
            <div className="fn">the commit that broke it</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Landfall registers one GitHub App, and your organization installs it the way you would
          install any other GitHub App, choosing which repositories it can see. There is no secret
          to create, copy or rotate on your side.
        </p>
        <p>
          When Beacon needs to read, Landfall signs a request as the App and GitHub returns an access
          token for your installation that lasts about an hour. Landfall keeps that token in memory
          only. What it stores for your organization is the installation ID and the GitHub
          organization name, neither of which is a secret.
        </p>
        <p>
          Uninstalling the App, or narrowing its repository access, in your GitHub organization&apos;s
          settings takes effect at once.
        </p>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>
            An owner of the GitHub organization you want to connect. A member who is not an owner can
            only request the install, and nothing is connected until an owner approves it on GitHub.
          </li>
          <li>
            An admin on your Landfall organization. Only an admin can start the install and save the
            mapping and trigger settings.
          </li>
        </ul>

        <h2 id="connect">1. Install the GitHub App</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Source control → GitHub → Connect GitHub</h3>
            <p>
              Before you connect, the GitHub panel reads <strong>Not connected</strong> and shows one
              button. Clicking it makes Landfall sign a token that ties the install to your Landfall
              organization for the next 10 minutes, then sends your browser to GitHub&apos;s install
              page for the <span className="mono">Landfalls Incident Response</span> App.
            </p>
          </li>
          <li>
            <h3>Choose repository access</h3>
            <p>
              GitHub asks whether the App can see <strong>all repositories</strong>, including ones
              created later, or <strong>only select repositories</strong>. This is GitHub&apos;s own
              install screen, and Landfall can read only what you select here. You can change the
              choice later from the App&apos;s settings in your GitHub organization.
            </p>
          </li>
          <li>
            <h3>Check exactly what access is requested</h3>
            <p>
              GitHub shows the permission summary before you approve anything. Every permission is
              read-only. The App has no write permission at all, so nothing through this connection
              can push, merge or comment.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">github.com · &lt;your-org&gt; · Settings · GitHub Apps · Landfalls Incident Response</div>
                </div>
                <img
                  src="/images/github/installation-settings-org.jpg"
                  alt="The installed Landfalls Incident Response App in a GitHub organization's settings, with the read access summary and Repository access set to All repositories."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The App as installed on an organization. The Permissions line reads{' '}
                <span className="mono">Read access to Dependabot alerts, actions, code, metadata,
                pull requests, secret scanning alerts, and security events</span>, and Repository
                access is where you switch between all repositories and a selected few. The
                organization&apos;s name and avatar are blurred.
              </figcaption>
            </figure>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">github.com · Landfalls Incident Response · Permissions &amp; events</div>
                </div>
                <img
                  src="/images/github/repository-permissions-readonly.jpg"
                  alt="Part of the App's repository permission list: Code scanning alerts, Contents and Dependabot alerts at Read-only, and Codespaces through Environments at No access."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Part of the permission list Landfall registered for the App. Code scanning alerts,
                Contents and Dependabot alerts are Read-only, and the other permissions in this
                section are No access. An installing organization cannot grant more than this.
              </figcaption>
            </figure>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Permission</th>
                    <th>What it&apos;s for</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="mono">Contents: read</td>
                    <td>
                      Search code, read file contents, list commits, diff a commit, and blame a file:
                      Beacon&apos;s code-browsing operations.
                    </td>
                  </tr>
                  <tr>
                    <td className="mono">Pull requests: read</td>
                    <td>List and read pull requests, so a finding can link the pull request that shipped a change.</td>
                  </tr>
                  <tr>
                    <td className="mono">Actions: read</td>
                    <td>
                      Workflow runs, so a failed run of a workflow you mark deploy-critical can open
                      an incident.
                    </td>
                  </tr>
                  <tr>
                    <td className="mono">Code scanning alerts: read</td>
                    <td>An optional trigger: open an incident from a code scanning alert.</td>
                  </tr>
                  <tr>
                    <td className="mono">Dependabot alerts: read</td>
                    <td>An optional trigger: open an incident from a Dependabot alert.</td>
                  </tr>
                  <tr>
                    <td className="mono">Secret scanning alerts: read</td>
                    <td>
                      An optional trigger: open an incident when a leaked secret is detected. Where
                      the secret was found is removed before the alert reaches an incident timeline;
                      see <a href="/triggering/github#secret-scanning">Opening a war room from GitHub</a>.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </li>
          <li>
            <h3>Back in Landfall, connected</h3>
            <p>
              GitHub sends your browser back to the Integrations page. Before saving anything,
              Landfall checks the installation against GitHub&apos;s API, and an installation it
              cannot reach is not saved. Once it is saved, the panel reads <strong>Connected</strong>{' '}
              and shows the GitHub organization, the installation, and a note that repository access
              is managed on GitHub.
            </p>
          </li>
        </ol>

        <h2 id="repo-mapping">2. Map repositories to services</h2>
        <p>
          Beacon links an alerting service, from Datadog, CloudWatch or any other connected source,
          to the repository it lives in. In the GitHub panel&apos;s{' '}
          <strong>Service → repository mapping</strong> section, click <strong>+ Add mapping</strong>{' '}
          for each service and enter the service name your telemetry uses, the owner and the
          repository. Then click <strong>Save mapping &amp; triggers</strong>. An unmapped service
          still works: Beacon falls back to searching the repositories it can see. A mapping makes the
          first lookup immediate.
        </p>
        <p>
          Right after you connect, Landfall also tries this for you. It takes the service names from
          your organization&apos;s recent incidents and compares them with the repositories the
          installation can see. A confident match is filled in, and anything less certain gets a{' '}
          <strong>needs confirmation</strong> badge and a <strong>Confirm</strong> button in the same
          section. It never overwrites a mapping you entered yourself. If nothing matches yet, nothing
          is written, and you enter mappings by hand.
        </p>

        <h2 id="result">What it looks like</h2>
        <p>
          When Beacon posts a finding that cites code it read through this connection, the canvas
          shows a Code finding card: the lines it read, pinned to a commit, with a link back to
          GitHub.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · War room</div>
            </div>
            <img
              src="/images/widgets/codeFinding.png"
              alt="A pinned Code finding card showing lines 41 and 42 of a source file, with a GH chip reading acme/web-edge:src/origin.ts#L41-44."
              loading="lazy"
            />
          </div>
          <figcaption>
            A Code finding card from the widget showcase&apos;s example data. It shows two lines of{' '}
            <span className="mono">src/origin.ts</span> in <span className="mono">acme/web-edge</span>,
            and the GH chip links to lines 41 to 44 at the commit the finding was made against.
          </figcaption>
        </figure>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operation</th>
                <th>What comes back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">searchCode</td>
                <td>Files that match a search, across the installation or scoped to one owner or repository. File-level matches only, with no line numbers.</td>
              </tr>
              <tr>
                <td className="mono">getFileContents</td>
                <td>A file&apos;s contents at a commit or branch, by default the repository&apos;s default branch.</td>
              </tr>
              <tr>
                <td className="mono">listCommits</td>
                <td>Commit history for a repository, optionally limited to a path or a time window.</td>
              </tr>
              <tr>
                <td className="mono">listPullRequests</td>
                <td>Recent pull requests for a repository.</td>
              </tr>
              <tr>
                <td className="mono">getPullRequest</td>
                <td>One pull request&apos;s title, description and review state.</td>
              </tr>
              <tr>
                <td className="mono">diffCommit</td>
                <td>The file and line diff for one commit, or a pull request&apos;s merge commit.</td>
              </tr>
              <tr>
                <td className="mono">getBlame</td>
                <td>Which commit and author last touched each line of a file.</td>
              </tr>
              <tr>
                <td className="mono">correlateDeploy</td>
                <td>The commits and pull requests between two deploy markers, given as SHAs or as timestamps.</td>
              </tr>
              <tr>
                <td className="mono">listInstallationRepositories</td>
                <td>The repositories this installation can see, up to 100 per call.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          These operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and <span className="mono">query_signals</span>,
          with no GitHub-specific code on the agent side. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from GitHub</h2>
        <p>
          The same App can open a war room from a code scanning, secret scanning or Dependabot alert,
          or from a failed run of a workflow you mark deploy-critical. Each of the four is off until
          you turn it on in the panel&apos;s <strong>Incident triggering</strong> section. See{' '}
          <a href="/triggering/github">Opening a war room from a GitHub alert or failed deploy</a>.
        </p>
        <div className="callout warn">
          <span className="callout-label">Security alerts are a separate choice</span>
          <p style={{ margin: 0 }}>
            Code browsing and alert triggering use the same connection, but each alert type has its
            own switch. The App&apos;s permissions are the same either way; the switches decide which
            alerts Landfall acts on. Leave secret scanning off if you do not want those alerts to open
            incidents.
          </p>
        </div>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">The panel still reads Not connected?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The install link is good for 10 minutes. If you took longer on GitHub, start again from{' '}
              <strong>Connect GitHub</strong>.
            </li>
            <li>
              If a member who is not an owner ran the install, GitHub only sent a request. An owner
              has to approve it on GitHub, then run <strong>Connect GitHub</strong> again.
            </li>
            <li>
              <span className="mono">GitHub App is not configured on this platform</span> under the
              button means the Landfall deployment you use has no GitHub App set up.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The repository was not in the installation&apos;s selection. Add it from the App&apos;s
              settings in your GitHub organization. Access changes at once, with nothing to redo in
              Landfall.
            </li>
            <li>
              Beacon is searching instead of going straight to a repository. Add a mapping for that
              service (step 2).
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">The connection shows as failing?</span>
          <p style={{ margin: 0 }}>
            When GitHub reports a change to the installation, Landfall drops its cached token and
            records the GitHub connection as failed, so the GitHub tile reads failing. That happens
            when the App is uninstalled or repositories are removed, and today also when repositories
            are added. If the App is still installed, reads keep working. To clear the status, or to
            reconnect after an uninstall, click <strong>Disconnect</strong> in the GitHub panel, then{' '}
            <strong>Connect GitHub</strong>.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">A finding&apos;s code link returns 404?</span>
          <p style={{ margin: 0 }}>
            The link is pinned to the commit the finding was made against, so it shows what Beacon
            actually read. If that branch was force-pushed or history was rewritten, GitHub may no
            longer serve that commit.
          </p>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Panel</td>
                <td>Integrations → Source control → GitHub. Nothing to type in; <strong>Connect GitHub</strong> starts the install.</td>
              </tr>
              <tr>
                <td>Credential</td>
                <td>
                  None on your side. Landfall&apos;s App exchanges a signed request for an
                  installation token that lasts about an hour, held in memory only.
                </td>
              </tr>
              <tr>
                <td>What Landfall stores</td>
                <td>The installation ID, the GitHub organization name, your repository mappings and your trigger settings. None of these is a secret.</td>
              </tr>
              <tr>
                <td>Permissions</td>
                <td>
                  Read access to Dependabot alerts, actions, code, metadata, pull requests, secret
                  scanning alerts, and security events (code scanning alerts)
                </td>
              </tr>
              <tr>
                <td>Repository access</td>
                <td>All repositories, or only the ones you select, set on GitHub</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">searchCode</span>, <span className="mono">getFileContents</span>,{' '}
                  <span className="mono">listCommits</span>, <span className="mono">listPullRequests</span>,{' '}
                  <span className="mono">getPullRequest</span>, <span className="mono">diffCommit</span>,{' '}
                  <span className="mono">getBlame</span>, <span className="mono">correlateDeploy</span>,{' '}
                  <span className="mono">listInstallationRepositories</span>
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. The App has no write permission, so Landfall cannot push, merge, comment, or dismiss an alert.</td>
              </tr>
              <tr>
                <td>Activity</td>
                <td>The panel&apos;s <strong>Recent activity</strong> section lists the latest reads made through this connection and any incident GitHub opened, from your organization&apos;s audit log.</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Uninstall the App, or narrow its repository access, from your GitHub
                  organization&apos;s settings. <strong>Disconnect</strong> in Landfall removes
                  Landfall&apos;s record only; the App stays installed until an owner uninstalls it.
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST {API_URL}/triggers/github</span>, set once by Landfall on
                  the App. See <a href="/triggering/github">the triggering page</a>.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
