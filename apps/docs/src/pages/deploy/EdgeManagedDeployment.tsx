import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';

/**
 * Landfall Edge — managed (MDM) deployment. Feature 20260831-landfall-edge, T140.
 *
 * ⚠️ ONE GAP, STATED HERE RATHER THAN LEFT FOR A READER TO NOTICE. Constitution
 * v1.2.0 item 1 requires ANNOTATED SCREENSHOTS of the connection flow on a
 * setup guide, and this page has none yet. They cannot be produced honestly
 * today: the screens are a real Jamf or Kandji console uploading a real signed,
 * notarized package, and neither exists — no Apple Developer Program membership
 * (T001) and no named MDM tenant (T141). A screenshot of an unsigned package
 * being rejected, or a mocked console, would be worse than the gap: it would
 * document a flow nobody has run. T140 stays open until T141's pilot produces
 * them.
 */
export function EdgeManagedDeploymentDoc(): React.ReactElement {
  return (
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

      <h2 id="what-you-deploy">What you deploy</h2>
      <p>
        Three files, all served from <span className="mono">edge-dl.landfalls.ai</span>, and all
        of them are formats your tooling already understands. Landfall ships no fleet-deployment
        machinery of its own.
      </p>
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
              A signed, notarized, stapled distribution package. Installs{' '}
              <span className="mono">/Applications/Landfall Edge.app</span> and a system-wide
              LaunchAgent.
            </td>
          </tr>
          <tr>
            <td className="mono">managed-login-items.mobileconfig</td>
            <td>
              Approves the background agent and removes the user&apos;s ability to switch it off.
              Without this the app installs and can be silently disabled.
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

      <h2 id="requirements">Requirements</h2>
      <ul>
        <li>
          macOS 13 or later. Landfall Edge v1 is macOS only; Windows is an intended fast-follow,
          not a current capability.
        </li>
        <li>
          An MDM that is <strong>user-approved or supervised</strong>. Both profiles above are
          MDM-only payloads — no installer script can deliver them — so an unsupervised
          enrolment gets the app but not the guarantees.
        </li>
      </ul>

      <h2 id="install">Install it</h2>
      <p>
        Any of the following, whichever your fleet already uses. All four consume the same
        package; none of them needs anything Landfall-specific.
      </p>
      <ul>
        <li>
          <strong>Jamf Pro</strong> — upload the <span className="mono">.pkg</span> and scope a
          policy, or push it as an <span className="mono">InstallEnterpriseApplication</span>{' '}
          command pointing at the manifest URL.
        </li>
        <li>
          <strong>Kandji</strong> — a Custom App library item, install type{' '}
          <span className="mono">Installer Package</span>.
        </li>
        <li>
          <strong>Microsoft Intune</strong> — macOS app (PKG).
        </li>
        <li>
          <strong>Munki</strong> — import with{' '}
          <span className="mono">munkiimport</span>, or use the published AutoPkg recipe.
        </li>
      </ul>
      <p>
        On a machine you can reach directly, the same package installs with the standard tool and
        no interactive input:
      </p>
      <CodeBlock>{'sudo installer -pkg LandfallEdge-0.1.0.pkg -target /'}</CodeBlock>
      <p>
        Then push both <span className="mono">.mobileconfig</span> profiles as configuration
        profiles. Order does not matter, but a machine that has the package and not the profiles
        is a machine where a user can quietly turn the agent off — so scope them to the same
        group, in the same change.
      </p>

      <h2 id="auto-start">Why the login-items profile is not optional</h2>
      <p>
        The package installs a system-wide LaunchAgent, which starts Landfall Edge in every user
        session at login. On macOS 13 and later that agent also appears to the user as a{' '}
        <strong>Login Item</strong>, announced by a &ldquo;Background Items Added&rdquo;
        notification, and it can be switched off from System Settings.
      </p>
      <p>
        For a tool whose entire value is being already running when an incident starts, that is a
        real gap: one dismissed notification and one toggle, on the laptop of the responder who
        most needs it, with nothing anywhere reporting it. The{' '}
        <span className="mono">managed-login-items.mobileconfig</span> profile approves the agent
        by Team Identifier and removes the toggle. Deploy it.
      </p>

      <h2 id="privacy">What the privacy profile actually grants</h2>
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
          allow Screen Recording to be granted by profile at all — only denied — so any tool that
          needs it cannot be deployed without a per-machine click.
        </li>
      </ul>

      <h2 id="verify">Verify a machine</h2>
      <p>
        After setup, Landfall Edge runs an end-to-end check against a synthetic incident and
        reports the result, so a broken install is found before a real incident rather than
        during one.
      </p>
      <p>
        It distinguishes three outcomes, and the middle one is the point: a check that{' '}
        <strong>could not run</strong> is never reported as a check that passed. A machine whose
        report says <span className="mono">partly verified</span> has parts nobody has confirmed,
        and it says so rather than showing a green tick.
      </p>

      <h2 id="buzz">Attach through Buzz Desktop</h2>
      <p>
        Edge can front the agent a team member runs in Buzz Desktop, so that agent gets room
        context every turn, capture into the timeline and the local guardrail, with nothing
        written into Buzz's own files. The user picks Buzz Desktop in Edge's attach picker, Edge
        prefills Buzz's create-agent form, and the user pastes two values into it: agent command{' '}
        <span className="mono">landfall-edge</span> with argument <span className="mono">acp</span>.
        The <span className="mono">landfall-edge</span> command is installed by the package at{' '}
        <span className="mono">/usr/local/bin/landfall-edge</span> beside the uninstaller. The
        walkthrough is on the <a href="/integrations/buzz#edge">Buzz integration page</a>.
      </p>

      <h2 id="uninstall">Remove it</h2>
      <p>
        The uninstaller is left at a fixed path, so your removal automation can be written once:
      </p>
      <CodeBlock>
        {'sudo /usr/local/bin/landfall-edge-uninstall --json\n'}
        <span className="faint"># add --dry-run to see what it would do and change nothing</span>
      </CodeBlock>
      <p>
        It reverses every change Landfall Edge wrote into a third-party tool&apos;s
        configuration, removes its own files using the package receipt as the bill of materials,
        and prints one line per target using four statuses:
      </p>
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
      <p>
        <strong>
          A <span className="mono">left-in-place</span> is a success, not a failure.
        </strong>{' '}
        If your removal script treats any non-empty output as an error, it will flag every
        machine that also runs the <span className="mono">landfall</span> CLI. Branch on the exit
        code, or on <span className="mono">--json</span>&apos;s{' '}
        <span className="mono">exitCode</span> field.
      </p>
      <p>
        Then remove the two configuration profiles through your MDM. The package cannot remove
        them, because it did not install them.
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
        <a href="/edge">unmanaged, personally-owned Macs</a>. It <strong>disables itself</strong>{' '}
        when it detects a managed preference forcing it off, so a machine you manage does not
        update itself underneath you.
      </p>

      <h2 id="endpoint-security">For your endpoint-security team</h2>
      <p>
        Landfall Edge is a notarized Electron application with a hardened runtime. It runs a
        background process that opens outbound HTTPS connections to your Landfall control plane
        and a local Unix socket, and — for investigators who opt into the highest-fidelity
        attach mode — spawns AI-harness adapter binaries as child processes.
      </p>
      <p>
        That shape (JIT-enabled, spawns subprocesses, opens sockets) is one endpoint-detection
        products reasonably flag. It can be allowlisted deterministically rather than by hash: the
        Team Identifier and the bundle identifier{' '}
        <span className="mono">ai.landfalls.edge</span> are stable across releases, and the process
        tree below is the whole of it.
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
          harness configuration the investigator explicitly attached — each one journaled before it
          is written and reversed exactly on uninstall.
        </li>
      </ul>
    </div>
  );
}
