import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

/**
 * Landfall Edge, managed (MDM) deployment. Feature 20260831-landfall-edge, T140.
 *
 * ONE GAP, STATED ON THE PAGE RATHER THAN LEFT FOR A READER TO NOTICE.
 * Constitution v1.2.0 item 1 requires annotated screenshots of the connection
 * flow on a setup guide, and this page has no MDM console pictures yet. They
 * cannot be produced honestly today: the screens are a real Jamf or Kandji
 * console uploading a real signed, notarized package, and neither exists yet
 * (no Apple Developer Program membership, T001, and no named MDM tenant,
 * T141). A screenshot of an unsigned package being rejected, or a mocked
 * console, would document a flow nobody has run. T140 stays open until
 * T141's pilot produces them.
 *
 * The self-check (apps/edge/src/daemon/verify/self-check.ts) is written but
 * nothing runs it yet, so "3. Verify a machine" uses standard macOS commands
 * and says so.
 */
export function EdgeManagedDeploymentDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Deploy</div>
        <h1>Deploy Landfall Edge to a fleet</h1>
        <p className="lead">
          Landfall Edge is a small macOS companion app that keeps each responder&apos;s
          investigation context flowing into the shared war room while they keep working in their
          own AI harness. This page is for whoever owns the laptops: how to push it through the
          deployment tooling you already run, with no per-machine setup, and how to take it off
          again just as cleanly.
        </p>
        <div className="callout tip">
          <span className="callout-label">No MDM console pictures yet</span>
          The steps below are text only. Pictures of Jamf, Kandji or Intune wait on a signed,
          notarized package and an MDM tenant to capture them in; a mocked console would show a
          flow nobody has run.
        </div>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>Macs on macOS 13 or later. Landfall Edge v1 is macOS only.</li>
          <li>
            An MDM that is <strong>user-approved or supervised</strong>. Both profiles below are
            MDM-only payloads that no installer script can deliver, so an unsupervised enrolment
            gets the app but not the guarantees.
          </li>
          <li>
            Three files, all served from <span className="mono">edge-dl.landfalls.ai</span>, in
            formats your tooling already understands. Landfall ships no fleet-deployment machinery
            of its own.
          </li>
        </ul>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>File</th>
                <th>What it is</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">LandfallEdge-&lt;version&gt;.pkg</td>
                <td>
                  The distribution package. Installs{' '}
                  <span className="mono">/Applications/Landfall Edge.app</span> and a system-wide
                  LaunchAgent. It ships signed, notarized and stapled once Landfall&apos;s Apple
                  signing is in place, which is what the note above waits on.
                </td>
              </tr>
              <tr>
                <td className="mono">managed-login-items.mobileconfig</td>
                <td>
                  Approves the background agent and removes the user&apos;s ability to switch it
                  off. Without this the app installs and can be silently disabled.
                </td>
              </tr>
              <tr>
                <td className="mono">pppc.mobileconfig</td>
                <td>
                  Grants the one privacy permission Edge needs, so a managed install needs no
                  approval click on any machine.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="install">1. Add the package to your MDM</h2>
        <p>
          Use whichever tool your fleet already runs. All four consume the same package; none of
          them needs anything Landfall-specific.
        </p>
        <h3 id="jamf">Jamf Pro</h3>
        <p>
          Upload the <span className="mono">.pkg</span> and scope a policy, or push it as an{' '}
          <span className="mono">InstallEnterpriseApplication</span> command pointing at the
          manifest URL.
        </p>
        <h3 id="kandji">Kandji</h3>
        <p>
          A Custom App library item with install type{' '}
          <span className="mono">Installer Package</span>.
        </p>
        <h3 id="intune">Microsoft Intune</h3>
        <p>A macOS app (PKG).</p>
        <h3 id="munki">Munki</h3>
        <p>
          Import with <span className="mono">munkiimport</span>, or use the published AutoPkg
          recipe.
        </p>
        <h3 id="direct">On a machine you can reach directly</h3>
        <p>The same package installs with the standard tool and no interactive input:</p>
        <CodeBlock title="Terminal">{'sudo installer -pkg LandfallEdge-0.1.0.pkg -target /'}</CodeBlock>
        <p>
          The package also puts two commands at fixed paths:{' '}
          <span className="mono">/usr/local/bin/landfall-edge</span> and the uninstaller,{' '}
          <span className="mono">/usr/local/bin/landfall-edge-uninstall</span>.
        </p>

        <h2 id="profiles">2. Push the two configuration profiles</h2>
        <p>
          Push both <span className="mono">.mobileconfig</span> files as configuration profiles.
          Order does not matter, but a machine that has the package and not the profiles is a
          machine where a user can quietly turn the agent off, so scope them to the same group in
          the same change.
        </p>
        <h3 id="auto-start">Why the login-items profile is not optional</h3>
        <p>
          The package installs a system-wide LaunchAgent, which starts Landfall Edge in every user
          session at login. On macOS 13 and later that agent also appears to the user as a{' '}
          <strong>Login Item</strong>, announced by a &ldquo;Background Items Added&rdquo;
          notification, and it can be switched off from System Settings.
        </p>
        <p>
          For a tool whose entire value is being already running when an incident starts, that is
          a real gap: one dismissed notification and one toggle, on the laptop of the responder who
          most needs it, with nothing anywhere reporting it. The{' '}
          <span className="mono">managed-login-items.mobileconfig</span> profile approves the agent
          by Team Identifier and removes the toggle. Deploy it.
        </p>
        <h3 id="privacy">What the privacy profile actually grants</h3>
        <p>
          One service: <strong>App Data</strong> access, so Landfall Edge can read and write AI
          coding-assistant configuration that lives inside other applications&apos; data
          directories.
        </p>
        <p>Deliberately <em>not</em> requested:</p>
        <ul>
          <li>
            <strong>Full Disk Access.</strong> It would cover the above and a great deal more.
            Landfall does not need unrestricted read of a responder&apos;s laptop and does not ask
            for it.
          </li>
          <li>
            <strong>Apple Events.</strong> Edge runs agent adapters as its own child processes; it
            does not script other applications.
          </li>
          <li>
            <strong>Screen Recording.</strong> Not used, and worth stating plainly: macOS does not
            let a profile grant Screen Recording, only deny it, so any tool that needs it cannot be
            deployed without a click on each machine.
          </li>
        </ul>

        <h2 id="verify">3. Verify a machine</h2>
        <ol className="steps">
          <li>
            <h3>sudo profiles list</h3>
            <p>
              Both profiles should be listed, with the identifiers{' '}
              <span className="mono">ai.landfalls.edge.loginitems.profile</span> and{' '}
              <span className="mono">ai.landfalls.edge.pppc.profile</span>.
            </p>
          </li>
          <li>
            <h3>launchctl print gui/$(id -u)/ai.landfalls.edge</h3>
            <p>
              Run it as the signed-in user. It shows the LaunchAgent{' '}
              <span className="mono">ai.landfalls.edge</span> loaded in that user&apos;s session,
              from <span className="mono">/Library/LaunchAgents/ai.landfalls.edge.plist</span>.
            </p>
          </li>
        </ol>
        <p>
          Landfall Edge also contains an end-to-end self-check that drives a synthetic incident
          through capture, the local store and the outbound queue. No screen or command runs it
          yet, so this page cannot show its result. A check that <strong>could not run</strong> is
          never reported as a check that passed, and a machine with such a check reads as{' '}
          <span className="mono">partly verified</span>.
        </p>

        <h2 id="updates">Updates</h2>
        <p>
          On managed machines, <strong>you</strong> control the version: re-push the newer package
          the same way you pushed the first one. Landfall publishes a static version manifest, a
          Jamf external patch source feed and an AutoPkg recipe so your existing tooling can decide
          when that happens.
        </p>
        <p>
          Landfall Edge also has a built-in updater for{' '}
          <a href="/edge">unmanaged, personally-owned Macs</a>. To keep it off on your fleet, set{' '}
          <span className="mono">UpdatesDisabled</span> to <span className="mono">true</span> in
          the <span className="mono">ai.landfalls.edge</span> preference domain with a
          configuration profile. The updater then stays off even on a signed build, so a machine
          you manage does not update itself underneath you.
        </p>

        <h2 id="buzz">Attach through Buzz Desktop</h2>
        <p>
          Edge can front the agent a team member runs in Buzz Desktop, so that agent gets room
          context every turn, capture into the timeline and the local guardrail. Buzz runs it as{' '}
          <span className="mono">landfall-edge acp</span>, the command the package installs at{' '}
          <span className="mono">/usr/local/bin/landfall-edge</span>. The user picks Buzz Desktop on
          Edge&apos;s Attach page, and Edge prepares an import file,{' '}
          <span className="mono">landfall.agent.json</span>, that the user imports in Buzz once;
          nothing is written into Buzz&apos;s own files. The walkthrough is on the{' '}
          <a href="/integrations/buzz#edge">Buzz integration page</a>.
        </p>

        <h2 id="endpoint-security">For your endpoint-security team</h2>
        <p>
          Landfall Edge is a notarized Electron application with a hardened runtime. It runs a
          background process that opens outbound HTTPS connections to your Landfall control plane
          and a local Unix socket. For investigators who opt into the highest-fidelity attach mode,
          it also spawns AI-harness adapter binaries as child processes.
        </p>
        <p>
          That shape (JIT-enabled, spawns subprocesses, opens sockets) is one endpoint-detection
          products reasonably flag. It can be allowlisted deterministically rather than by hash:
          the Team Identifier and the bundle identifier{' '}
          <span className="mono">ai.landfalls.edge</span> are stable across releases, and the
          process tree below is the whole of it.
        </p>
        <CodeBlock title="Process tree">
          {'launchd\n'}
          {'└── Landfall Edge (--daemon)          ELECTRON_RUN_AS_NODE=1, headless\n'}
          {'    │                                 outbound HTTPS to your control plane\n'}
          {'    │                                 listens on a per-user Unix socket\n'}
          {'    ├── Landfall Edge                 the panel (GUI), started on demand\n'}
          {'    └── <agent adapter>               Full attach mode ONLY, one per\n'}
          {'                                      attached session, stdio only'}
        </CodeBlock>
        <ul>
          <li>
            <strong>Entitlements:</strong> <span className="mono">cs.allow-jit</span>,{' '}
            <span className="mono">cs.allow-unsigned-executable-memory</span>,{' '}
            <span className="mono">cs.disable-library-validation</span>,{' '}
            <span className="mono">network.client</span>. Notably absent:{' '}
            <span className="mono">get-task-allow</span>, and no{' '}
            <span className="mono">disable-executable-page-protection</span>.
          </li>
          <li>
            <strong>Network:</strong> outbound HTTPS and a WebSocket to your own Landfall control
            plane, plus <span className="mono">edge-dl.landfalls.ai</span> for updates on unmanaged
            machines. It listens on no TCP port.
          </li>
          <li>
            <strong>Child processes:</strong> none at all in the Default and Minimum attach modes.
            The Full mode spawns the agent adapter the investigator chose, and only while a session
            is attached.
          </li>
          <li>
            <strong>Files written:</strong> its own state directory, and marked entries in the AI
            harness configuration the investigator explicitly attached, each journaled before it is
            written and reversed exactly on uninstall.
          </li>
        </ul>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">If something is off</span>
          <ul>
            <li>
              <strong>Users can switch Landfall Edge off in Login Items.</strong> The login-items
              profile is not on that machine. Scope{' '}
              <span className="mono">managed-login-items.mobileconfig</span> to the same group as
              the package.
            </li>
            <li>
              <strong>The app is installed but neither profile is.</strong> Both are MDM-only
              payloads, so a package push alone never brings them. Push them as configuration
              profiles through an enrolment that is user-approved or supervised.
            </li>
            <li>
              <strong>Your removal script flags machines that also run the landfall CLI.</strong>{' '}
              A <span className="mono">left-in-place</span> line is a success. Branch on the exit
              code, or on the <span className="mono">exitCode</span> field of{' '}
              <span className="mono">--json</span>.
            </li>
            <li>
              <strong>Machines update themselves ahead of your rollout.</strong> Set{' '}
              <span className="mono">UpdatesDisabled</span> in the{' '}
              <span className="mono">ai.landfalls.edge</span> domain, as under Updates.
            </li>
          </ul>
        </div>

        <h2 id="uninstall">Remove it</h2>
        <p>
          The uninstaller is left at a fixed path, so your removal automation can be written once:
        </p>
        <CodeBlock title="Terminal">
          {'sudo /usr/local/bin/landfall-edge-uninstall --json\n'}
          <span className="faint"># add --dry-run to see what it would do and change nothing</span>
        </CodeBlock>
        <p>
          It reverses every change Landfall Edge wrote into a third-party tool&apos;s
          configuration, removes its own files using the package receipt as the bill of materials,
          and prints one line per target using four statuses:
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Status</th>
                <th>Meaning</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">removed</td>
                <td>Landfall Edge&apos;s change was reversed exactly.</td>
              </tr>
              <tr>
                <td className="mono">left-in-place</td>
                <td>
                  A Landfall entry that somebody edited by hand, or one that belongs to the{' '}
                  <span className="mono">landfall</span> CLI rather than to Edge. Never overwritten,
                  never deleted.
                </td>
              </tr>
              <tr>
                <td className="mono">not-installed</td>
                <td>Nothing of Landfall&apos;s was there.</td>
              </tr>
              <tr>
                <td className="mono">failed</td>
                <td>Something could not be removed. This is the only status that exits non-zero.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <strong>
            A <span className="mono">left-in-place</span> is a success, not a failure.
          </strong>{' '}
          If your removal script treats any non-empty output as an error, it will flag every
          machine that also runs the <span className="mono">landfall</span> CLI. Branch on the exit
          code, or on <span className="mono">--json</span>&apos;s{' '}
          <span className="mono">exitCode</span> field.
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
              alt="The Remove Landfall Edge sheet over a signed-out Settings page. It lists .claude/settings.json not-installed twice, Landfall Edge application removed, Landfall Edge LaunchAgent (per user) removed, Landfall Edge state (mirror, spool, sockets) removed, Landfall Edge application support not-installed, and bin/landfall-edge and bin/landfall-edge-uninstall left-in-place as root-owned, with Keep it and Remove buttons."
              loading="lazy"
            />
          </div>
          <figcaption>
            The same removal started by a user from Landfall Edge&apos;s own settings, with the
            statuses the command line prints. The two root-owned <span className="mono">bin/</span>{' '}
            entries are left in place there; the uninstaller run with{' '}
            <span className="mono">sudo</span> removes them.
          </figcaption>
        </figure>
        <p>
          Then remove the two configuration profiles through your MDM. The package cannot remove
          them, because it did not install them.
        </p>

        <h2 id="whats-next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/edge">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Landfall Edge for macOS</div>
            <div className="dc-desc">What each responder sees once Edge is on their Mac.</div>
          </a>
          <a className="doc-card" href="/integrations/buzz">
            <div className="dc-cap">Integrations</div>
            <div className="dc-title">Buzz</div>
            <div className="dc-desc">Run the Landfall agent from Buzz Desktop.</div>
          </a>
          <a className="doc-card" href="/administration">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">Organization and personal settings</div>
            <div className="dc-desc">Sign-in, governance and the audit log for your organization.</div>
          </a>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
