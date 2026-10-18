import React from 'react';
import { CodeBlock } from '../components/CodeBlock';
import { OnThisPage } from '../components/OnThisPage';

/**
 * Landfall Edge, self-serve install for a personally-owned Mac.
 * specs/20260911-153730-org-signin-dashboard.
 *
 * The counterpart to `/deploy/edge`: that page is for whoever owns the
 * laptops (MDM, no per-machine setup, a signed/notarized `.pkg`). This page
 * is for the investigator installing it on their own machine: the DMG
 * added 2026-09-11, the first-run harness wizard, organization sign-in, and
 * the org-wide dashboard. Both pages ship the same app; they differ in who
 * is doing the installing and what they see first.
 *
 * The Troubleshooting h2 keeps id="support": the app's Help menu opens
 * docs.landfalls.ai/edge#support (apps/edge/src/panel/app-menu.ts).
 */
export function EdgeDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started</div>
        <h1>Landfall Edge for macOS</h1>
        <p className="lead">
          Landfall Edge is a small macOS companion app. It keeps your favorite harness (the coding
          agent you already use) fed with live incident context, and gives you a home base: sign
          in once, and see every incident and postmortem in your organization without opening a
          browser.
        </p>
        <p>
          Rolling it out to a whole team&apos;s laptops instead? See{' '}
          <a href="/deploy/edge">Landfall Edge for fleets (MDM)</a>.
        </p>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>A Mac on macOS 13 or later. Landfall Edge v1 is macOS only.</li>
          <li>
            <span className="mono">Landfall Edge.dmg</span>, from{' '}
            <span className="mono">edge-dl.landfalls.ai</span>.
          </li>
          <li>
            An account in your Landfall organization, to see its pages. Joining a single room by
            its <span className="mono">/j/&lt;code&gt;</span> link needs no account.
          </li>
        </ul>

        <h2 id="install">1. Install it</h2>
        <ol className="steps">
          <li>
            <h3>Download Landfall Edge.dmg</h3>
            <p>
              Get it from <span className="mono">edge-dl.landfalls.ai</span>.
            </p>
          </li>
          <li>
            <h3>Drag Landfall Edge into Applications</h3>
            <p>Open the DMG, then drag the Landfall Edge icon onto the Applications alias next to it.</p>
          </li>
          <li>
            <h3>Launch it from Applications</h3>
            <p>
              Landfall Edge is a regular app with a Dock icon and a window, and a small background
              service that keeps following your incidents when the window is closed. On first
              launch it registers that service to start at login, so it is already running the
              next time an incident starts. Everything it needs to run is inside the app: no Node,
              no package manager, nothing to install first.
            </p>
          </li>
        </ol>

        <h2 id="sign-in">2. Sign in to your organization</h2>
        <p>
          Signing in is optional for joining a single incident: a shared{' '}
          <span className="mono">/j/&lt;code&gt;</span> link still works with no account. Signing in
          opens your organization&apos;s pages and keeps you signed in across incidents.
        </p>
        <ol className="steps">
          <li>
            <h3>Choose Sign in to your organization</h3>
            <p>The first screen has one action, and below it a field to paste a room link.</p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Landfall Edge · Welcome</div>
                </div>
                <img
                  src="/images/edge/welcome.jpg"
                  alt="The Landfall Edge welcome screen in the light theme: Ready and Guardrails inactive along the top, an L logo, Welcome to Landfall, a line saying a link works without an account, a Sign in to your organization button, an or divider, and a Join a war room field with the placeholder Paste the /j/… link and a Join button."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The welcome screen. Sign in to your organization opens your browser; the Join a war
                room field takes a <span className="mono">/j/</span> link with no account.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Finish sign-in in your browser</h3>
            <p>
              Your browser opens to Landfall&apos;s normal sign-in page; complete your
              organization&apos;s usual authentication there (SSO, OIDC, a password). Landfall
              Edge never sees your credentials.
            </p>
          </li>
          <li>
            <h3>Pick an organization</h3>
            <p>
              If you belong to more than one organization, Edge asks which one; with one, it is
              chosen for you. The session refreshes quietly in the background, so quitting and
              relaunching does not ask you to sign in again.
            </p>
          </li>
        </ol>

        <h2 id="attach">3. Attach a coding agent</h2>
        <ol className="steps">
          <li>
            <h3>Open Attach</h3>
            <p>
              <strong>Attach</strong> is a grid: one tile per harness Landfall Edge knows (the six
              the CLI installs: Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf;
              plus Gemini CLI and GitHub Copilot CLI, which Edge attaches) and one for Buzz
              Desktop. A tile says whether the harness is on this machine and at which level it is
              attached; a harness that is not here says where to get it. It is reachable signed
              out, because attaching is about this machine, not your account.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Landfall Edge · Attach</div>
                </div>
                <img
                  src="/images/edge/attach-grid.jpg"
                  alt="The Attach page while signed out, with a rail holding Sign in and Attach: nine tiles for Claude Code, Cursor, VS Code, Codex CLI, Claude Desktop, Windsurf, Gemini CLI, GitHub Copilot CLI and Buzz Desktop, each with a Found chip or a Not installed. Get it from chip. The top bar shows Ready and Guardrails inactive."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Attach grid, signed out. Claude Code, VS Code, Codex CLI, Claude Desktop and Buzz
                Desktop are found on this Mac; Cursor, Windsurf, Gemini CLI and GitHub Copilot CLI
                say where to get them.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Choose a harness and a level</h3>
            <p>
              A tile opens a sheet with the three levels and what each costs.{' '}
              <strong>Full</strong> runs your agent through Landfall (its adapter is inside the app;
              nothing to install). <strong>Default</strong> registers one marked capture hook in the
              harness&apos;s own configuration, journaled so it can be removed exactly.{' '}
              <strong>Minimum</strong> is the <span className="mono">landfall</span> CLI&apos;s own
              tools, unchanged; when the CLI is not on your machine the sheet offers{' '}
              <strong>Install the landfall CLI</strong>, which downloads the pinned release,
              verifies it and registers it with that harness (the CLI may open your browser once to
              sign itself in). Click <strong>Attach at this level</strong> under the one you want.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Landfall Edge · Attach · Claude Code</div>
                </div>
                <img
                  src="/images/edge/attach-sheet.jpg"
                  alt="The Claude Code sheet over the dimmed Attach grid: an Its configuration line with the path blurred, Full: run your agent through Landfall with best available here and guardrails block chips and its bullets, an Attach at this level button, then Default: Landfall watches your agent where it already runs and its bullets, the last naming the two hooks it registers."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Claude Code sheet, showing Full and Default; Minimum is further down. The
                configuration paths are blurred.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>For Buzz Desktop, import the agent file in Buzz</h3>
            <p>
              <strong>Buzz Desktop</strong> is one action: Edge prepares an import file for the
              Landfall agent, selects it in Finder and brings Buzz to the front; you import it in
              Buzz, pick a channel, Save. See <a href="/integrations/buzz#edge">Buzz</a>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Landfall Edge · Attach · Buzz Desktop</div>
                </div>
                <img
                  src="/images/edge/buzz-sheet.jpg"
                  alt="The Buzz Desktop sheet with a waiting for Buzz chip: the Full-level bullets, the line In Buzz, import landfall.agent.json (it's selected in Finder), then Save., the import file's path blurred, and Show file and Detach buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Buzz Desktop sheet waiting for the import. Show file reveals{' '}
                <span className="mono">landfall.agent.json</span> in Finder; the path is blurred.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="check-it-worked">Check it worked</h2>
        <p>
          Signed in, the side rail lists your organization&apos;s pages and Home shows its
          overview. On Attach, the tile of the harness you attached shows the level it is attached
          at.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Landfall Edge · Home</div>
            </div>
            <img
              src="/images/edge/home.jpg"
              alt="Landfall Edge's Home page for the sample organization Acme. The side rail lists Home, Incidents, On-call, Integrations, Second brain, Architecture, Settings, Your settings and Attach. The page has a Declare incident button, tiles for Open, MTTR and MTTA, a Happening now list with two incidents, Suggested improvements and Company second brain cards, and a Join a war room field."
              loading="lazy"
            />
          </div>
          <figcaption>
            Home after sign-in, for the sample organization Acme. The incidents, the numbers and
            the email address under the rail are example values.
          </figcaption>
        </figure>

        <h2 id="app">Using the app</h2>
        <h3 id="pages">The pages</h3>
        <p>
          Once signed in, the side rail lists the same pages as Landfall on the web, in the same
          order: <strong>Home</strong>, <strong>Incidents</strong>, <strong>Integrations</strong>,{' '}
          <strong>Second brain</strong> (the Company second brain), <strong>Architecture</strong>,{' '}
          <strong>Settings</strong> (owners and admins) and <strong>Your settings</strong>, plus{' '}
          <strong>Attach</strong>, the one page the web does not have. They are the web app&apos;s
          own pages, not copies, so what you can do here is what you can do there.{' '}
          <span className="mono">⌘1</span> to <span className="mono">⌘8</span> jump between them;{' '}
          <span className="mono">⌘[</span> goes back.
        </p>

        <h3 id="incident">An incident</h3>
        <p>
          An incident opens as its own page: the canvas, the war room, Context, Postmortem and Comms
          tabs, exactly as on the web. Leaving the page does not leave the incident;
          Edge keeps following the room, and a decision or an urgent update waiting on you shows as
          a badge on the Dock icon and a notification. When the network is away, pages show the
          last data Edge fetched, marked as such, rather than going blank.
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
            A resolved incident with an empty canvas and the war room beside it, with a joined the
            investigation line for an agent. The incident, the names and the messages are example
            values.
          </figcaption>
        </figure>

        <h3 id="settings">Edge&apos;s own settings</h3>
        <p>
          <strong>Settings</strong> in the rail is your organization&apos;s configuration, the same
          page admins see on the web. <strong>Your settings</strong> is your own profile and keys.
          Landfall Edge&apos;s own settings (<span className="mono">⌘,</span>) are about this
          machine: who you are signed in as and how to switch organizations or sign out, which
          Landfall this install talks to, launch at login, and{' '}
          <strong>Remove Landfall Edge…</strong>.
        </p>

        <h3 id="updates">Updates</h3>
        <p>
          A signed release updates itself in place: it checks the update feed in the background,
          downloads the new version and installs it the next time you quit. A build that is not
          signed has no updater at all; update it by downloading the new DMG and dragging it over
          the copy in Applications. Landfall Edge keeps its sign-in, your settings and the
          harnesses it attached across the replacement. On a fleet-managed machine your MDM
          controls the version and can turn the in-app updater off; see{' '}
          <a href="/deploy/edge#updates">the fleet deployment page</a>.
        </p>

        <h2 id="support">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">If something is off</span>
          <ul>
            <li>
              <strong>Settings is missing from the rail.</strong> Only owners and admins get it.
              Your settings is there for everyone.
            </li>
            <li>
              <strong>Edge stops following incidents when the window is closed.</strong> The
              background service is the LaunchAgent{' '}
              <span className="mono">ai.landfalls.edge</span>, and{' '}
              <span className="mono">launchctl print gui/$(id -u)/ai.landfalls.edge</span> shows
              whether it is loaded. Edge registers it once, on first launch, and leaves it alone
              after that. If you unloaded it by hand, load it again with{' '}
              <span className="mono">
                launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.landfalls.edge.plist
              </span>
              .
            </li>
            <li>
              <strong>No update arrives.</strong> A build that is not signed has no updater.
              Download the new DMG and drag it over the copy in Applications.
            </li>
            <li>
              <strong>A harness tile says Not installed.</strong> Edge did not find it on this
              Mac. The chip says where to get it.
            </li>
          </ul>
        </div>

        <h2 id="uninstall">Remove it</h2>
        <p>
          Open Landfall Edge&apos;s settings (<span className="mono">⌘,</span>) and choose{' '}
          <strong>Remove Landfall Edge…</strong>. The sheet first lists exactly what would go, then
          does it: every change Landfall Edge made to a coding harness&apos;s own configuration is
          reversed, its background service is stopped and unregistered, and its own files
          (including a <span className="mono">landfall</span> CLI it installed) are removed.
          Anything you edited yourself, and a CLI you installed yourself, stay. Then quit and drag
          the app to the Trash.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Landfall Edge · Settings · Remove Landfall Edge</div>
            </div>
            <img
              src="/images/edge/settings-remove.jpg"
              alt="The Remove Landfall Edge sheet over a signed-out Landfall Edge settings page. It lists Landfall Edge application removed, Landfall Edge LaunchAgent (per user) not-installed, Landfall Edge state (mirror, spool, sockets) removed and Landfall Edge application support removed, with Keep it and Remove buttons."
              loading="lazy"
            />
          </div>
          <figcaption>
            The removal sheet with each item&apos;s status, read from a dry run before you choose.
            On a machine with a package install, root-owned entries such as{' '}
            <span className="mono">bin/landfall-edge</span> are listed as left in place; the
            uninstaller run with <span className="mono">sudo</span> removes them. The address on
            the page behind the sheet is blurred.
          </figcaption>
        </figure>
        <p>
          On a fleet-installed (.pkg) machine, the same removal is available to an administrator on
          the command line:
        </p>
        <CodeBlock>
          {'sudo /usr/local/bin/landfall-edge-uninstall --json\n'}
          <span className="faint"># add --dry-run to see what it would do and change nothing</span>
        </CodeBlock>

        <h2 id="whats-next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/claude-code">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Using Claude Code</div>
            <div className="dc-desc">What the bridge does inside a Claude Code session.</div>
          </a>
          <a className="doc-card" href="/deploy/edge">
            <div className="dc-cap">Deploy</div>
            <div className="dc-title">Landfall Edge for fleets (MDM)</div>
            <div className="dc-desc">Push Edge to a team&apos;s laptops with no per-machine setup.</div>
          </a>
          <a className="doc-card" href="/integrations/buzz">
            <div className="dc-cap">Integrations</div>
            <div className="dc-title">Buzz</div>
            <div className="dc-desc">Run the Landfall agent from Buzz Desktop.</div>
          </a>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
