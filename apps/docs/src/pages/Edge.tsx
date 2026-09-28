import React from 'react';
import { CodeBlock } from '../components/CodeBlock';

/**
 * Landfall Edge — self-serve install for a personally-owned Mac.
 * specs/20260911-153730-org-signin-dashboard.
 *
 * The counterpart to `/deploy/edge`: that page is for whoever owns the
 * laptops (MDM, no per-machine setup, a signed/notarized `.pkg`). This page
 * is for the investigator installing it on their own machine — the DMG
 * added 2026-09-11, the first-run harness wizard, organization sign-in, and
 * the org-wide dashboard. Both pages ship the same app; they differ in who
 * is doing the installing and what they see first.
 */
export function EdgeDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Get started</div>
      <h1>Landfall Edge</h1>
      <p className="lead">
        Landfall Edge is a small macOS companion app. It keeps your favorite harness (the coding
        agent you already use) fed with live incident context, and gives you a home base: sign in
        once, and see every incident and postmortem in your organization without opening a
        browser.
      </p>
      <p>
        Rolling it out to a whole team&apos;s laptops instead? See{' '}
        <a href="/deploy/edge">Landfall Edge for fleets (MDM)</a>.
      </p>

      <h2 id="install">Install it</h2>
      <ol>
        <li>
          Download <span className="mono">Landfall Edge.dmg</span> from{' '}
          <span className="mono">edge-dl.landfalls.ai</span>.
        </li>
        <li>Open it, then drag the Landfall Edge icon onto the Applications alias next to it.</li>
        <li>
          Launch it from Applications. macOS 13 or later; Landfall Edge v1 is macOS only.
        </li>
      </ol>
      <p>
        Landfall Edge is a regular app with a Dock icon and a window, and a small background
        service that keeps following your incidents when the window is closed. On first launch it
        registers that service to start at login, so it is already running the next time an
        incident starts. Everything it needs to run is inside the app: no Node, no package
        manager, nothing to install first.
      </p>

      <h2 id="sign-in">Sign in to your organization</h2>
      <p>
        The first screen has one action. Signing in is optional for joining a single incident: a
        shared <span className="mono">/j/&lt;code&gt;</span> link still works with no account. Signing in
        opens your organization&apos;s pages and keeps you signed in across incidents.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Landfall Edge — Welcome</div>
          </div>
          <img src="/images/edge/welcome.jpg" alt="The Landfall Edge welcome screen: a Sign in to your organization button, and below it a field to paste a /j/ link." />
        </div>
      </figure>
      <ol>
        <li>
          Choose <strong>Sign in to your organization</strong>. Your browser opens to Landfall&apos;s
          normal sign-in page; complete your organization&apos;s usual authentication there (SSO,
          OIDC, a password). Landfall Edge never sees your credentials.
        </li>
        <li>
          If you belong to more than one organization, Edge asks which one; with one, it is
          chosen for you. The session refreshes quietly in the background, so quitting and
          relaunching does not ask you to sign in again.
        </li>
      </ol>

      <h2 id="app">The app</h2>
      <p>
        Once signed in, the side rail lists the same pages as Landfall on the web, in the same
        order: <strong>Home</strong>, <strong>Incidents</strong>, <strong>Integrations</strong>,{' '}
        <strong>Grandbo</strong>, <strong>Architecture</strong>, <strong>Settings</strong> (owners and
        admins) and <strong>Your settings</strong>, plus <strong>Attach</strong>, the one page the
        web does not have. They are the web app&apos;s own pages, not copies, so what you can do
        here is what you can do there. <span className="mono">⌘1</span> to{' '}
        <span className="mono">⌘8</span> jump between them; <span className="mono">⌘[</span> goes back.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Landfall Edge — Home</div>
          </div>
          <img src="/images/edge/home.jpg" alt="Landfall Edge's Home page: the organization's overview with MTTR, MTTA and incident counts, the side rail on the left." />
        </div>
      </figure>
      <p>
        An incident opens as its own page: the canvas, the war room, Context, Postmortem, Comms
        and Status tabs, exactly as on the web. Leaving the page does not leave the incident; Edge
        keeps following the room, and a decision or an urgent update waiting on you shows as a badge
        on the Dock icon and a notification.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Landfall Edge — an incident</div>
          </div>
          <img src="/images/edge/incident.jpg" alt="An incident page in Landfall Edge: the canvas on the left with Canvas, Context, Postmortem, Comms and Status tabs; the war room on the right." />
        </div>
      </figure>
      <p>
        When the network is away, pages show the last data Edge fetched, marked as such, rather
        than going blank.
      </p>

      <h2 id="attach">Attach a coding agent</h2>
      <p>
        <strong>Attach</strong> is a grid: one tile per harness Landfall Edge knows (the six the
        CLI installs: Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf; plus Gemini
        CLI and GitHub Copilot CLI, which Edge attaches) and one for Buzz Desktop. A tile says whether the harness is on this machine and at which
        level it is attached; a harness that is not here says where to get it. It is reachable
        signed out, because attaching is about this machine, not your account.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Landfall Edge — Attach</div>
          </div>
          <img src="/images/edge/attach-grid.jpg" alt="The Attach page: a grid of tiles, one per coding harness, each with a Found or Not installed chip." />
        </div>
      </figure>
      <p>
        A tile opens a sheet with the three levels and what each costs. <strong>Full</strong> runs
        your agent through Landfall (its adapter is inside the app; nothing to install). {' '}
        <strong>Default</strong> registers one marked capture hook in the harness&apos;s own
        configuration, journaled so it can be removed exactly. <strong>Minimum</strong> is the{' '}
        <span className="mono">landfall</span> CLI&apos;s own tools, unchanged; when the CLI is not on
        your machine the sheet offers <strong>Install the landfall CLI</strong>, which downloads the
        pinned release, verifies it and registers it with that harness (the CLI may open your
        browser once to sign itself in).
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Landfall Edge — Attach → Claude Code</div>
          </div>
          <img src="/images/edge/attach-sheet.jpg" alt="The Claude Code sheet: Full, Default and Minimum with their tradeoffs listed inline and an Attach at this level button on each." />
        </div>
      </figure>
      <p>
        <strong>Buzz Desktop</strong> is one action: Edge prepares an import file for the Landfall
        agent, selects it in Finder and brings Buzz to the front; you import it in Buzz, pick a
        channel, Save. See <a href="/integrations/buzz#edge">Buzz</a>.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Landfall Edge — Attach → Buzz Desktop</div>
          </div>
          <img src="/images/edge/buzz-sheet.jpg" alt="The Buzz Desktop sheet while waiting: one sentence saying to import landfall.agent.json in Buzz, the file's path, and a Show file button." />
        </div>
      </figure>

      <h2 id="settings">Settings</h2>
      <p>
        <strong>Settings</strong> in the rail is your organization&apos;s configuration, the same
        page admins see on the web. <strong>Your settings</strong> is your own profile and keys.
        Landfall Edge&apos;s own settings (<span className="mono">⌘,</span>) are about this machine:
        who you are signed in as and how to switch organizations or sign out, which Landfall this
        install talks to, launch at login, and <strong>Remove Landfall Edge…</strong>.
      </p>

      <h2 id="updates">Updates</h2>
      <p>
        A signed release updates itself in place: it checks the update feed in the background,
        downloads the new version and installs it the next time you quit. A build that is not
        signed has no updater at all; update it by downloading the new DMG and dragging it over
        the copy in Applications. Landfall Edge keeps its sign-in, your settings and the
        harnesses it attached across the replacement. On a fleet-managed machine your MDM
        controls the version and can turn the in-app updater off; see{' '}
        <a href="/deploy/edge#updates">the fleet deployment page</a>.
      </p>

      <h2 id="uninstall">Remove it</h2>
      <p>
        Open Landfall Edge&apos;s settings (<span className="mono">⌘,</span>) and choose{' '}
        <strong>Remove Landfall Edge…</strong>. The sheet first lists exactly what would go, then
        does it: every change Landfall Edge made to a coding harness&apos;s own configuration is
        reversed, its background service is stopped and unregistered, and its own files (including
        a <span className="mono">landfall</span> CLI it installed) are removed. Anything you edited
        yourself, and a CLI you installed yourself, stay. Then quit and drag the app to the Trash.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">Landfall Edge — Settings → Remove Landfall Edge…</div>
          </div>
          <img src="/images/edge/settings-remove.jpg" alt="The Remove Landfall Edge sheet listing each item with its status: removed, not-installed or left-in-place." />
        </div>
      </figure>

      <p>
        On a fleet-installed (.pkg) machine, the same removal is available to an administrator on
        the command line:
      </p>
      <CodeBlock>
        {'sudo /usr/local/bin/landfall-edge-uninstall --json\n'}
        <span className="faint"># add --dry-run to see what it would do and change nothing</span>
      </CodeBlock>
    </div>
  );
}
