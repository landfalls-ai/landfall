// self-register.ts — per-user LaunchAgent registration for a DMG-dragged
// install (Landfall Edge, operator directive 2026-09-11: "the installation of
// Landfall should also follow best practices", pointing at Buzz's
// drag-to-Applications DMG).
//
// ⚠️ WHY THIS EXISTS AT ALL. A DMG has no postinstall script — that is an OS
// limitation, not a configuration choice — so `build/ai.landfalls.edge.plist`'s
// root-owned, MDM-oriented `/Library/LaunchAgents` install
// (`build/postinstall.sh`, run by `make-pkg.sh`'s `.pkg`) never runs for
// someone who just dragged the app into Applications from the DMG this file
// exists because of. Without something registering the daemon, a DMG install
// would be a menu-bar app that only ever runs while its own panel process
// happens to be open — precisely the panel/daemon coupling FR-040/SC-012
// exist to avoid. This is the same pattern Rectangle, Bartender and most
// consumer menu-bar utilities use: register a PER-USER LaunchAgent on first
// launch, no root required, because `~/Library/LaunchAgents` (unlike
// `/Library/LaunchAgents`) is the user's own to write.
//
// ⚠️ NEVER DOUBLE-REGISTERS, AND NEVER FIGHTS AN MDM INSTALL. If
// `/Library/LaunchAgents/ai.landfalls.edge.plist` already exists (the
// pkg/MDM path), this does nothing — that plist is root-owned and
// authoritative for the machine, and bootstrapping a second, per-user one
// alongside it would race it for the same Unix socket
// (`single-instance.spec.ts`'s lock is what keeps a duplicate daemon
// non-catastrophic, not a reason to create one on purpose). If Edge has
// already self-registered once, this is a no-op too — checked by FILE
// EXISTENCE rather than by asking launchd, so a machine that is asleep or
// between logins at the moment this runs still gets the right answer, and a
// person who unloads the agent by hand (`launchctl bootout`) without deleting
// the plist is respected rather than silently re-registered every launch.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const LABEL = 'ai.landfalls.edge';

/** The MDM/pkg path (`build/postinstall.sh`'s target) — its presence means
 * this machine is already covered and this file has nothing to do. */
export function systemPlistPath(): string {
  return `/Library/LaunchAgents/${LABEL}.plist`;
}

export function perUserPlistPath(): string {
  return join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
}

/**
 * Mirrors `build/ai.landfalls.edge.plist` (RunAtLoad, `KeepAlive
 * {SuccessfulExit: false}`, a 30s `ThrottleInterval` — see that file for why
 * each exists) with two differences: no `<!-- root:wheel 0644 -->` ownership
 * note, because a per-user plist is owned by the user who wrote it; and the
 * app path is READ FROM THE RUNNING PROCESS (`process.execPath`) rather than
 * hardcoded to `/Applications/Landfall Edge.app` — a DMG drag can land
 * anywhere the person chooses, unlike the `.pkg`'s fixed destination.
 */
function plistXml(appExecutablePath: string, daemonScriptPath: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Self-registered by self-register.ts on first launch (no MDM/.pkg install
     found on this machine). Mirrors build/ai.landfalls.edge.plist. -->
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${appExecutablePath}</string>
        <string>${daemonScriptPath}</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
        <key>ELECTRON_RUN_AS_NODE</key>
        <string>1</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>LimitLoadToSessionType</key>
    <string>Aqua</string>
    <key>KeepAlive</key>
    <dict>
        <key>SuccessfulExit</key>
        <false/>
    </dict>
    <key>ThrottleInterval</key>
    <integer>30</integer>
    <key>ProcessType</key>
    <string>Interactive</string>
    <key>StandardOutPath</key>
    <string>/tmp/${LABEL}.out.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/${LABEL}.err.log</string>
</dict>
</plist>
`;
}

export interface SelfRegisterDeps {
  appExecutablePath: string;
  daemonScriptPath: string;
  /** Test seams. Production uses the real fs/launchctl; a test supplies fakes
   * so this is exercised without touching a real user's `~/Library` or a
   * real launchd domain. */
  exists?: typeof existsSync;
  mkdir?: typeof mkdirSync;
  writeFile?: typeof writeFileSync;
  execFn?: typeof execFileSync;
  uid?: number;
}

/**
 * Registers the per-user LaunchAgent if, and only if, nothing already covers
 * it. Fail-soft throughout, and deliberately not `async`/awaited by its
 * caller: a permission error, a launchctl failure, or a read-only home
 * directory here must never block the panel from opening — the whole point
 * of a menu-bar app is that it opens — so every failure is caught and
 * swallowed rather than thrown past `bootstrapPanel`.
 */
export function selfRegisterLaunchAgentIfNeeded(deps: SelfRegisterDeps): void {
  const exists = deps.exists ?? existsSync;
  const mkdir = deps.mkdir ?? mkdirSync;
  const writeFile = deps.writeFile ?? writeFileSync;
  const execFn = deps.execFn ?? execFileSync;
  try {
    if (exists(systemPlistPath())) return; // MDM/pkg owns this machine.
    const target = perUserPlistPath();
    if (exists(target)) return; // Already self-registered.
    mkdir(dirname(target), { recursive: true });
    writeFile(target, plistXml(deps.appExecutablePath, deps.daemonScriptPath), { mode: 0o644 });
    const uid = deps.uid ?? process.getuid?.() ?? 0;
    execFn('launchctl', ['bootstrap', `gui/${uid}`, target], { timeout: 5000, stdio: 'ignore' });
  } catch {
    // Deliberately swallowed — see this function's own doc comment.
  }
}
