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
        Landfall Edge is a small macOS companion app. It keeps whichever coding agent you already
        use fed with live incident context, and gives you a home base — sign in once, and see
        every incident and postmortem in your organization without opening a browser.
      </p>
      <p>
        Rolling it out to a whole team&apos;s laptops instead? See{' '}
        <a href="/deploy/edge">Landfall Edge for fleets (MDM)</a>.
      </p>

      <h2 id="install">Install it</h2>
      <ol>
        <li>
          Download <span className="mono">LandfallEdge.dmg</span> from{' '}
          <span className="mono">edge-dl.landfalls.ai</span>.
        </li>
        <li>Open it, then drag the Landfall Edge icon onto the Applications alias next to it.</li>
        <li>
          Launch it from Applications. macOS 13 or later; Landfall Edge v1 is macOS only.
        </li>
      </ol>
      <p>
        Landfall Edge runs as a background app — no Dock icon, no window until you open the panel
        from the menu bar. On first launch it registers itself to start at login, the same way any
        well-behaved background app does, so it&apos;s already running the next time an incident
        starts.
      </p>

      <h2 id="first-run">First run: attach a coding agent</h2>
      <p>
        The first screen you see is a one-time setup step: a tile for each coding harness Landfall
        Edge finds on your machine (Claude Code, Cursor, Codex, VS Code, Claude Desktop, Windsurf,
        Gemini CLI, GitHub Copilot). Pick the one you use; Landfall Edge attaches it at the
        recommended tier so it can pull incident context into your session the moment you join a
        war room. You can change or add harnesses later from the same picker in the panel.
      </p>

      <h2 id="sign-in">Sign in to your organization</h2>
      <p>
        Signing in is optional for joining a single incident — a shared <span className="mono">
        /j/&lt;code&gt;</span> link still works exactly as it always has, with no account needed.
        Signing in unlocks the dashboard below and keeps you signed in across incidents.
      </p>
      <ol>
        <li>
          Open the panel and choose <strong>Sign in to your organization</strong>.
        </li>
        <li>
          Your browser opens to Landfall&apos;s normal sign-in page. Complete your organization&apos;s
          usual authentication there (OIDC, SSO, whatever your org has configured) — Landfall
          Edge never sees your credentials directly.
        </li>
        <li>
          Return to Edge: it now shows you signed in, with your name and organization. The session
          is long-lived and refreshes quietly in the background, so quitting and relaunching Edge
          does not ask you to sign in again.
        </li>
      </ol>

      <h2 id="dashboard">The dashboard</h2>
      <p>Once signed in, the dashboard is Edge&apos;s home view: three sections.</p>
      <ul>
        <li>
          <strong>Incidents</strong> — every incident your organization has open or recently
          closed. Selecting one opens it as a live war room, the same view as following a{' '}
          <span className="mono">/j/</span> link.
        </li>
        <li>
          <strong>Postmortems</strong> — the compiled write-up for each closed incident.
        </li>
        <li>
          <strong>Team</strong> — who&apos;s in your organization.
        </li>
      </ul>
      <p>
        Each section is independently marked <strong>stale</strong> rather than blanked out when
        Edge can&apos;t reach the network — you keep seeing the last data it fetched, clearly
        labeled as such, instead of a dashboard that looks empty because your laptop went through
        a tunnel.
      </p>

      <h2 id="settings">Settings</h2>
      <p>
        Settings splits into two clusters that stay independent on purpose: your account (who
        you&apos;re signed in as, your organization, switching organizations if you belong to more
        than one, sign out) and the machine (launch at login).
      </p>
      <p>
        Signing out reverts the dashboard to link-only behavior — you can still join an incident
        by URL, exactly as if you&apos;d never signed in — and leaves the machine-level launch-at-
        login preference untouched.
      </p>

      <h2 id="updates">Updates</h2>
      <p>
        On a personally-owned Mac, update by downloading the new DMG and dragging it over the
        copy in Applications. Landfall Edge keeps its sign-in, your settings and the harnesses it
        attached across the replacement. (On a fleet-managed machine your MDM controls the version;
        see <a href="/deploy/edge#updates">the fleet deployment page</a>.)
      </p>

      <h2 id="uninstall">Remove it</h2>
      <p>
        Open Settings in Landfall Edge and choose <strong>Remove Landfall Edge…</strong>. It
        reverses every change Landfall Edge made to a coding harness&apos;s own configuration,
        stops and unregisters its background service, and removes its own files, leaving anything
        you edited yourself untouched. Then drag the app out of Applications.
      </p>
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
