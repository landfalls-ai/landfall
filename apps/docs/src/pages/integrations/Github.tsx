import React from 'react';

export function GithubDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Source control</div>
      <h1>Connecting GitHub to Landfall</h1>
      <p className="lead">
        Connect a GitHub organization so Beacon, the investigator agent, can search code, read
        commits and pull requests, and trace an incident back to the specific change that caused
        it — not just the infrastructure it broke. GitHub can also open a Landfall war room
        directly, from a security or deploy-failure signal; see{' '}
        <a href="/triggering/github">Triggering Integrations → GitHub</a>.
      </p>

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

      <h2 id="one-app-not-a-key">One GitHub App, not a key you paste in</h2>
      <p>
        Every other Landfall integration asks you to create your own API key or webhook. GitHub
        works differently: Landfall registers <strong>one GitHub App</strong>, and your
        organization <em>installs</em> it — the same way you&apos;d install any other GitHub App,
        choosing exactly which repositories it can see. There is no secret to generate, copy, or
        rotate on your side; GitHub itself issues short-lived, revocable tokens to Landfall behind
        the scenes, scoped only to the repositories you selected.
      </p>
      <p>
        You stay in control the whole time: uninstalling the App, or narrowing its repository
        access, from your GitHub organization&apos;s settings takes effect immediately — Landfall
        never holds a credential that outlives that decision.
      </p>

      <h2 id="what-youll-need">What you&apos;ll need</h2>
      <ul>
        <li>Owner or admin access on the GitHub organization you want to connect.</li>
        <li>
          Your Landfall organization&apos;s slug — it appears in your Landfall URL, e.g.{' '}
          <span className="mono">/o/acme/…</span>.
        </li>
        <li>An admin on your Landfall organization.</li>
      </ul>

      {/* ---------------------------------------------------------------- */}
      <h2 id="connect">Connect your organization</h2>
      <ol className="steps">
        <li>
          <h3>Settings → Integrations → GitHub → Connect</h3>
          <p>
            Landfall mints a short-lived, signed token binding the install flow to your Landfall
            organization, and sends your browser to GitHub&apos;s own install page for the{' '}
            <span className="mono">Landfalls Incident Response</span> App.
          </p>
        </li>
        <li>
          <h3>Choose repository access</h3>
          <p>
            GitHub asks which repositories the App can see — <strong>all repositories</strong>{' '}
            (current and future) or a hand-picked subset. This choice is entirely GitHub&apos;s own
            native install UI; Landfall never sees anything you didn&apos;t select.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">github.com/organizations/your-org/settings/installations</div>
              </div>
              <img
                src="/images/github/install-app-installed.jpg"
                alt="GitHub's Install Landfalls Incident Response page, showing the landfalls-ai organization with the app installed."
              />
            </div>
            <figcaption>
              One click installs — or, as shown here, confirms — the App on your organization.
            </figcaption>
          </figure>
        </li>
        <li>
          <h3>Exactly what access is requested</h3>
          <p>
            GitHub shows the permission set before you approve anything. Landfall requests only
            what the investigator agent and the incident-trigger webhook actually use, all{' '}
            <strong>read-only</strong> — there is no write scope in the App at all, so there is no
            code path that could push, merge, or comment even by accident.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">github.com/organizations/your-org/settings/apps/landfalls-incident-response</div>
              </div>
              <img
                src="/images/github/installation-settings-org.jpg"
                alt="The installed GitHub App's settings page, showing 'Read access to Dependabot alerts, actions, code, metadata, pull requests, secret scanning alerts, and security events' and repository access set to All repositories."
              />
            </div>
            <figcaption>
              This exact summary — <span className="mono">Read access to Dependabot alerts,
              actions, code, metadata, pull requests, secret scanning alerts, and security
              events</span> — is what your organization approves. Nothing more.
            </figcaption>
          </figure>
        </li>
        <li>
          <h3>Redirected back, connected</h3>
          <p>
            GitHub sends your browser back to Landfall with the installation confirmed. Landfall
            verifies it live against GitHub&apos;s API before marking the connection as configured
            — an installation that can&apos;t actually be reached is refused rather than saved.
          </p>
        </li>
      </ol>

      <h2 id="permissions-detail">The permission set, in detail</h2>
      <p>
        Every permission below is <span className="mono">Read-only</span>, set once when the App
        was registered — an installing organization cannot grant more than this even if it wanted
        to.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">github.com/.../landfalls-incident-response/permissions</div>
          </div>
          <img
            src="/images/github/repository-permissions-readonly.jpg"
            alt="GitHub App repository permissions list showing Code scanning alerts, Contents, and Dependabot alerts each set to Read-only and marked Selected."
          />
        </div>
      </figure>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Permission</th>
              <th>What it's for</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="mono">Contents: read</td>
              <td>
                Search code, read file contents, list commits, diff a commit or PR, blame a
                line/file — the investigator agent's core code-browsing tools.
              </td>
            </tr>
            <tr>
              <td className="mono">Pull requests: read</td>
              <td>List and read pull requests, so a finding can link the actual PR that shipped a change.</td>
            </tr>
            <tr>
              <td className="mono">Actions: read</td>
              <td>
                Read workflow runs — correlating a deploy SHA to the commits it shipped, and
                (optionally) triggering an incident on a deploy-critical workflow failure.
              </td>
            </tr>
            <tr>
              <td className="mono">Code scanning alerts: read</td>
              <td>Optional trigger source — open an incident from a critical code-scanning alert.</td>
            </tr>
            <tr>
              <td className="mono">Dependabot alerts: read</td>
              <td>Optional trigger source — open an incident from a critical dependency vulnerability.</td>
            </tr>
            <tr>
              <td className="mono">Secret scanning alerts: read</td>
              <td>
                Optional trigger source — open an incident when a leaked secret is detected. The
                alert's location/matched-secret fragment is stripped before it ever reaches an
                incident timeline; see{' '}
                <a href="/triggering/github#secret-scanning">Triggering Integrations → GitHub</a>.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="callout warn">
        <span className="callout-label">Security-alert reads are independent of code browsing</span>
        <p style={{ margin: 0 }}>
          Enabling code search/browsing does not require enabling security-alert triggering, and
          vice versa — both ride the same connection, but each is a separate opt-in event type
          (see triggering docs). A tenant that only wants deploy-correlation without exposing
          secret-scanning alert data can decline that scope's use entirely by leaving it out of
          the connection's enabled event types.
        </p>
      </div>

      <h2 id="repo-mapping">Mapping repositories to services</h2>
      <p>
        Landfall correlates an alerting service (from Datadog, CloudWatch, or any other connected
        telemetry source) to a GitHub repository by name. In{' '}
        <span className="mono">Settings → Integrations → GitHub</span>, map each service name your
        telemetry uses to the <span className="mono">owner/repo</span> it lives in. An unmapped
        service falls back to the repository search the agent already has access to — mapping
        just makes the very first correlation immediate instead of a search.
      </p>
      <p>
        A short time after connecting, Landfall also attempts this automatically: it looks at your
        organization&apos;s own recent incident history for services with no mapping yet, and
        checks each one against the repositories this installation can see. A confident, exact
        name match is applied immediately; anything less certain is shown with a{' '}
        <strong>needs confirmation</strong> badge and a one-click <strong>Confirm</strong> action
        in the same settings page — it is never silently treated as authoritative, and it never
        overwrites a mapping you entered by hand. If nothing in your incident history matches yet,
        or the connection has no accessible repositories, nothing is written — enter mappings
        manually in the meantime.
      </p>

      <h2 id="what-the-agent-can-do">What the investigator agent can do once connected</h2>
      <p>
        The moment a <span className="mono">github</span> connection exists, the agent
        automatically gains it as a new capability — no separate switch, no agent-side code
        change, the same dynamic discovery every other source uses (see{' '}
        <a href="/architecture/integrations">Integrations Architecture</a>):
      </p>
      <ul>
        <li>Search code across every repository the installation can see.</li>
        <li>Read a file's contents at any commit or branch.</li>
        <li>List recent commits and pull requests for a repository.</li>
        <li>Diff a commit or pull request.</li>
        <li>Blame a line or file to find who (and which PR) last touched it.</li>
        <li>Correlate a deploy marker or SHA to the commits it shipped.</li>
      </ul>
      <p>
        Every result the agent surfaces carries a permalink back to the exact commit, PR, file,
        and line — a finding is never "somewhere in the repo," it's a link you can open.
      </p>

      <h2 id="troubleshooting">Troubleshooting</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Symptom</th>
              <th>Cause</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Agent can't find a repository</td>
              <td>
                It wasn't included in the installation's repository selection. Add it from{' '}
                <span className="mono">github.com/organizations/your-org/settings/installations</span>{' '}
                — access updates immediately, no reconnection needed in Landfall.
              </td>
            </tr>
            <tr>
              <td>Connection shows disconnected</td>
              <td>
                The App was uninstalled, or its repository access was revoked, on GitHub's side.
                Reinstall it from <span className="mono">Settings → Integrations → GitHub</span> to
                reconnect.
              </td>
            </tr>
            <tr>
              <td>A finding's code link 404s</td>
              <td>
                The branch was force-pushed or the file was deleted after the finding was
                recorded — the permalink is pinned to the commit SHA at the time, which is
                intentional (it documents what the agent actually saw), but that commit may no
                longer be reachable if history was rewritten.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 id="security">What Landfall does with the connection</h2>
      <ul>
        <li>
          <strong>Reads only.</strong> The App has no write scope at all — not a convention, a
          hard limit enforced by GitHub itself on every token it issues.
        </li>
        <li>
          <strong>Per-installation tokens, minted on demand.</strong> Landfall never stores a
          long-lived GitHub credential for your organization; it holds only your
          non-secret installation id and mints a short-lived (about one hour) access token from
          it when the agent actually needs one.
        </li>
        <li>
          <strong>Scoped to what you selected.</strong> Repository access is enforced by GitHub,
          not by Landfall's own bookkeeping — the same install-time choice that limits a human
          collaborator's access limits the agent's.
        </li>
        <li>
          <strong>Revocable from your side, immediately.</strong> Uninstall the App, or narrow its
          repository access, from your GitHub organization's settings and access ends at once.
        </li>
      </ul>
    </div>
  );
}
