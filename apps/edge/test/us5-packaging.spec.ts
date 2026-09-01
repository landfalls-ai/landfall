// us5-packaging.spec.ts — the fleet-deployment assets (Landfall Edge
// T122-T128, T137-T139).
//
// ⚠️ NONE OF THIS CAN BE RUN END TO END TODAY (T001: no Apple Developer Program
// membership, no Team ID, no signing identity, no notarization credential). That
// is precisely why every property below is asserted STATICALLY. Each one is a
// silent, expensive failure that a review notices once and a test notices
// forever:
//
//   • a missing `BundleIsRelocatable=false` installs the app over a stray copy
//     somewhere else on disk, reports success, and leaves the LaunchAgent
//     pointing at a stale bundle;
//   • a stray `get-task-allow` fails notarization LATE, after the upload, with a
//     message that does not name the entitlement;
//   • `launchctl load` reports success for work it did not do;
//   • `KeepAlive: true` restart-loops a second daemon against the first forever,
//     because the single-instance path deliberately exits ZERO;
//   • a macOS runner reaching the per-PR verify path bills 10x against a
//     hard-capped Actions budget.
//
// What this file does NOT and cannot assert is that the pipeline PRODUCES a
// valid signed package. That needs T001 and the T141 pilot, and it is recorded
// as an open verification rather than implied by a green suite here.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { PKG_IDENTIFIER } from '../src/uninstall/receipt';
import { REPO_ROOT } from './setup/require-cli-submodule';

const EDGE = join(REPO_ROOT, 'apps', 'edge');
const BUILD = join(EDGE, 'build');
const read = (...segments: string[]): string => readFileSync(join(...segments), 'utf8');

// `plutil`/`xmllint` are macOS-only (Xcode Command Line Tools). This repo's
// own cost guardrail — asserted from the other direction by
// `ci-wiring.spec.ts`, and by `release-edge.yml`'s "the only macOS runner in
// the repository" comment below — means `verify` NEVER runs on a macOS
// runner; only the tag-triggered release workflow does, where `make-pkg.sh`
// itself refuses to run off macOS rather than half-building. So these tools
// are present when this suite runs locally on a Mac (where every one of
// these files was authored and hand-verified) and absent on Linux CI.
// Skipping there isn't a coverage hole invented by this file: on the real
// release path, `pkgbuild`/`productbuild` parse every one of these plists
// themselves and fail loudly on malformed XML — this assertion is the
// cheap, early copy of a check that already exists downstream, not the only
// copy of it.
const HAS_PLUTIL = existsSync('/usr/bin/plutil');
const HAS_XMLLINT = existsSync('/usr/bin/xmllint');
const itIfPlutil = HAS_PLUTIL ? it : it.skip;
const itIfXmllint = HAS_XMLLINT ? it : it.skip;

/** An XML/plist file with its `<!-- … -->` comments removed.
 *
 * Not cosmetic, and the same discipline `ci-wiring.spec.ts` applies to workflow
 * YAML: these files carry long prose explaining exactly WHICH keys must never
 * appear, so a raw substring check would fail on the sentence that documents the
 * rule. The rule is about what the plist DECLARES. */
function executablePlist(source: string): string {
  return source.replace(/<!--[\s\S]*?-->/g, '');
}

/** A shell script with its whole-line `#` comments removed, for the same
 * reason: `postinstall`'s header says "NEVER `launchctl load`". */
function executableShell(source: string): string {
  return source
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

/** Workflow YAML with whole-line `#` comments stripped — `ci-wiring.spec.ts`'s
 * helper, and for its reason: these files carry long prose explaining WHY a
 * thing is excluded, and a raw substring check would fail on the sentence that
 * documents the rule. */
function executableYaml(source: string): string {
  return source
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

describe('the bundle build (T122)', () => {
  const builder = read(EDGE, 'electron-builder.yml');

  it('targets `dir` and `zip`, and deliberately NOT `pkg`', () => {
    // The MDM installer is rolled by hand in make-pkg.sh, because fleet
    // distribution needs control of the postinstall script and the component
    // plist that this target does not expose.
    expect(builder).toMatch(/target:\s*dir/);
    expect(builder).toMatch(/target:\s*zip/);
    expect(builder).not.toMatch(/^\s*-\s*target:\s*pkg\s*$/m);
  });

  it('uses the hardened runtime and a secure timestamp', () => {
    // Without a secure timestamp, every already-installed copy stops launching
    // on the day the signing certificate expires.
    expect(builder).toContain('hardenedRuntime: true');
    expect(builder).toContain('timestamp: true');
  });

  it('does NOT notarize the .app — notarization happens once, on the .pkg', () => {
    // Notarizing the app and then wrapping it in an unnotarized installer is
    // the shape that passes every local check and fails on a customer's machine.
    expect(builder).toContain('notarize: false');
  });

  it('declares the same bundle identifier the receipt and the profiles use', () => {
    expect(builder).toContain(`appId: ${PKG_IDENTIFIER}`);
  });
});

describe('the entitlements (T122)', () => {
  const entitlements = executablePlist(read(BUILD, 'entitlements.mac.plist'));

  it('does NOT carry get-task-allow', () => {
    // The debug entitlement. It lets another process read this one's memory,
    // and notarization refuses a submission carrying it — late, with an error
    // that does not name it.
    expect(entitlements).not.toContain('get-task-allow');
  });

  it('carries allow-jit, which Electron cannot start without', () => {
    expect(entitlements).toContain('com.apple.security.cs.allow-jit');
  });

  it('does not disable executable page protection wholesale', () => {
    // The narrower `allow-unsigned-executable-memory` is what Electron needs;
    // the broad one is a strictly larger hole for no gain.
    expect(entitlements).not.toContain('disable-executable-page-protection');
  });

  itIfPlutil('is a valid plist', () => {
    expect(() => execFileSync('/usr/bin/plutil', ['-lint', join(BUILD, 'entitlements.mac.plist')])).not.toThrow();
  });
});

describe('the component plist (T124)', () => {
  const component = executablePlist(read(BUILD, 'component.plist'));

  it('sets BundleIsRelocatable to FALSE — the non-negotiable key', () => {
    // Without it the installer looks for an existing copy of the bundle
    // ANYWHERE on the volume and installs over THAT: the install reports
    // success, the receipt records the new version, the LaunchAgent points at a
    // stale bundle, and nothing is visible until an incident starts.
    expect(component).toMatch(/<key>BundleIsRelocatable<\/key>\s*<false\/>/);
  });

  it('uses a strict identifier, so it will not adopt a foreign bundle', () => {
    expect(component).toMatch(/<key>BundleHasStrictIdentifier<\/key>\s*<true\/>/);
  });

  itIfPlutil('is a valid plist', () => {
    expect(() => execFileSync('/usr/bin/plutil', ['-lint', join(BUILD, 'component.plist')])).not.toThrow();
  });
});

describe('the distribution definition (T124)', () => {
  const distribution = read(BUILD, 'distribution.xml');

  it('installs to the local system domain ONLY', () => {
    // A user-domain install produces a working-looking installation whose
    // auto-start silently does not apply to anyone else on the machine.
    expect(distribution).toContain('enable_localSystem="true"');
    expect(distribution).toContain('enable_currentUserHome="false"');
  });

  it('presents no choices — SC-009 is zero interactive input', () => {
    // A choice the installer can present is a choice an unattended install has
    // to be told how to answer.
    expect(distribution).toContain('customize="never"');
  });

  it('floors at macOS 13, where ServiceManagementManagedLoginItems exists', () => {
    expect(distribution).toContain('<os-version min="13.0"/>');
  });

  itIfXmllint('is well-formed XML', () => {
    expect(() => execFileSync('/usr/bin/xmllint', ['--noout', join(BUILD, 'distribution.xml')])).not.toThrow();
  });
});

describe('the postinstall script (T125)', () => {
  const raw = read(BUILD, 'scripts', 'postinstall');
  const postinstall = executableShell(raw);

  it('is executable', () => {
    // A non-executable postinstall is skipped by the installer without an error.
    expect(statSync(join(BUILD, 'scripts', 'postinstall')).mode & 0o111).not.toBe(0);
  });

  it('uses `launchctl bootstrap`, never the deprecated `launchctl load`', () => {
    // `load` is deprecated, reports success for work it did not do, and fails
    // silently.
    expect(postinstall).toContain('launchctl bootstrap');
    expect(postinstall).not.toContain('launchctl load');
  });

  it('boots out an existing agent first, so an upgrade replaces rather than collides', () => {
    expect(postinstall).toContain('launchctl bootout');
  });

  it('exits 0 when there is no console user', () => {
    // A machine being imaged, or sitting at the login window, has no GUI session
    // to bootstrap into. Failing there would fail the install on every machine
    // provisioned before its first login — most of a fleet.
    expect(postinstall).toMatch(/CONSOLE_UID.*stat -f %u \/dev\/console/s);
    expect(postinstall).toMatch(/no console user[\s\S]*exit 0/);
  });

  it('never writes into $HOME', () => {
    // It runs as root. A root-owned file in a user's home is a support ticket at
    // best and a privilege-escalation shape at worst.
    expect(postinstall).not.toMatch(/>\s*"?\$HOME/);
    expect(postinstall).not.toContain('~/Library/LaunchAgents');
  });

  it('creates the uninstaller symlink at the known path FR-045 promises', () => {
    expect(postinstall).toContain('/usr/local/bin/landfall-edge-uninstall');
  });

  it('is syntactically valid bash', () => {
    expect(() => execFileSync('/bin/bash', ['-n', join(BUILD, 'scripts', 'postinstall')])).not.toThrow();
  });
});

describe('the LaunchAgent (T126)', () => {
  const plist = executablePlist(read(BUILD, 'ai.landfalls.edge.plist'));

  it('runs at load, in the Aqua session only', () => {
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toContain('<string>Aqua</string>');
  });

  it('restarts on failure only, never unconditionally', () => {
    // `main.ts`'s single-instance path exits ZERO on purpose, so a plain
    // KeepAlive would restart a second daemon against the first forever.
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<dict>\s*<key>SuccessfulExit<\/key>\s*<false\/>/);
  });

  it('throttles hard enough that a crash loop cannot hot-spin', () => {
    const throttle = /<key>ThrottleInterval<\/key>\s*<integer>(\d+)<\/integer>/.exec(plist);
    expect(Number(throttle?.[1])).toBeGreaterThanOrEqual(10);
  });

  it('runs the daemon headless under ELECTRON_RUN_AS_NODE', () => {
    expect(plist).toContain('ELECTRON_RUN_AS_NODE');
  });
});

describe('the MDM profiles (T127/T128) — templates, blocked on T001', () => {
  const loginItemsRaw = read(BUILD, 'profiles', 'managed-login-items.mobileconfig');
  const pppcRaw = read(BUILD, 'profiles', 'pppc.mobileconfig');
  const loginItems = executablePlist(loginItemsRaw);
  const pppc = executablePlist(pppcRaw);

  itIfPlutil('are valid plists despite carrying placeholders', () => {
    for (const name of ['managed-login-items', 'pppc']) {
      expect(() =>
        execFileSync('/usr/bin/plutil', ['-lint', join(BUILD, 'profiles', `${name}.mobileconfig`)]),
      ).not.toThrow();
    }
  });

  it('still carry their placeholders, and the renderer REFUSES to emit one that does', () => {
    // ⚠️ A PROFILE DEPLOYED WITH `__TEAM_ID__` STILL IN IT DOES NOT ERROR. It
    // matches no application, so managed login items quietly do not apply and
    // PPPC quietly grants nothing. The placeholder is the safety mechanism and
    // the renderer's refusal is what stops it reaching a fleet.
    expect(loginItemsRaw).toContain('__TEAM_ID__');
    expect(pppcRaw).toContain('__DESIGNATED_REQUIREMENT__');
    const render = read(BUILD, 'profiles', 'render.sh');
    expect(render).toContain("grep -q '__[A-Z_]*__'");
    expect(render).toContain('APPLE_TEAM_ID is not set');
  });

  it('the login-items payload is keyed on the TEAM identifier', () => {
    // A Team-Identifier rule covers the daemon, the app and any helper the
    // bundle grows, so adding a helper later does not silently fall outside the
    // approval.
    expect(loginItems).toContain('com.apple.servicemanagement');
    expect(loginItems).toContain('<string>TeamIdentifier</string>');
  });

  it('the PPPC payload asks for App Data and NOT for Full Disk Access', () => {
    // T128's settled TCC surface. Full Disk Access would cover it and a great
    // deal more, and asking a regulated buyer to grant an incident-response
    // agent unrestricted read of a responder's laptop is how this gets refused
    // at review.
    expect(pppc).toContain('com.apple.TCC.configuration-profile-policy');
    expect(pppc).toContain('SystemPolicyAppData');
    // ⚠️ `Authorization`, NOT the older `Allowed` boolean. Verified against
    // apple/device-management's current TCC schema (T142): `Allowed` is
    // deprecated from macOS 11 in favour of `Authorization`, and FR-047's whole
    // supported window is macOS 13+. A profile using the deprecated key is not
    // an error anyone sees — it is a grant that may simply not apply.
    expect(pppc).toMatch(/<key>Authorization<\/key>\s*<string>Allow<\/string>/);
    expect(pppc).not.toContain('<key>Allowed</key>');
    expect(pppc).not.toContain('<key>SystemPolicyAllFiles</key>');
    expect(pppc).not.toContain('<key>AppleEvents</key>');
    // Screen Recording cannot be ALLOWED by PPPC at all (deny-only), so a
    // design depending on it makes SC-009 unachievable. Recorded in the file.
    expect(pppc).not.toContain('<key>ScreenCapture</key>');
  });

  it('neither profile is marked non-removable', () => {
    // IT must be able to take Landfall off a machine without a support call.
    for (const profile of [loginItems, pppc]) {
      expect(profile).toMatch(/<key>PayloadRemovalDisallowed<\/key>\s*<false\/>/);
    }
  });
});

describe('the pkg pipeline (T123)', () => {
  const raw = read(BUILD, 'make-pkg.sh');
  const script = executableShell(raw);

  it('is the four-step hand-rolled pipeline, in order', () => {
    const order = ['pkgbuild', 'productbuild', 'productsign', 'notarytool submit', 'stapler staple'];
    let cursor = -1;
    for (const step of order) {
      const at = script.indexOf(step);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
  });

  it('passes the component plist — the reason it is hand-rolled', () => {
    expect(script).toContain('--component-plist');
  });

  it('waits for notarization, so the ticket can be stapled', () => {
    // A submission that is not waited on cannot be stapled, which produces a
    // package that validates on the build machine and fails on a customer's.
    expect(script).toContain('--wait');
  });

  it('refuses to run off macOS rather than half-building', () => {
    expect(script).toContain('this script builds a macOS installer and must run on macOS');
  });

  it('says loudly that an unsigned package cannot be MDM-deployed', () => {
    expect(script).toContain('UNSIGNED PACKAGE');
    expect(script).toContain('T001');
  });

  it('signs the pkg with the INSTALLER certificate, not the Application one', () => {
    // Two different certificates, issued separately, not interchangeable. Using
    // the wrong one produces a package Gatekeeper rejects with a message that
    // names neither.
    expect(script).toContain('APPLE_INSTALLER_IDENTITY');
    expect(script).toContain('productsign --sign');
  });

  it('is syntactically valid bash', () => {
    expect(() => execFileSync('/bin/bash', ['-n', join(BUILD, 'make-pkg.sh')])).not.toThrow();
  });
});

describe('the release workflow (T137)', () => {
  const workflow = read(REPO_ROOT, '.github', 'workflows', 'release-edge.yml');
  const yaml = executableYaml(workflow);

  it('is tag-triggered (plus manual dispatch) and NEVER on a PR or a branch push', () => {
    // macOS bills 10x against a hard-capped Actions budget. This is the only
    // macOS runner in the repository, and ci-wiring.spec.ts asserts that from
    // the other direction.
    expect(yaml).toContain("tags:");
    expect(yaml).toContain("- 'edge-v*'");
    expect(yaml).not.toMatch(/^\s*pull_request:/m);
    expect(yaml).not.toMatch(/push:\s*\n\s*branches:/);
  });

  it('gates signing on secrets rather than assuming them, release.yml-style', () => {
    // `secrets` is not available in a step-level `if:`; referencing it there is
    // an invalid expression that fails the whole workflow at startup with zero
    // jobs and no logs. So it is read into an output and steps branch on that.
    expect(yaml).toContain('id: signing');
    expect(yaml).toContain("steps.signing.outputs.can_sign == 'true'");
    expect(yaml).not.toMatch(/if:\s*secrets\./);
  });

  it('checks out submodules, since apps/edge\'s suite requires the CLI', () => {
    expect(yaml).toContain('submodules: recursive');
  });

  it('VERIFIES the signature and the staple rather than assuming them', () => {
    // A notarization that silently did not happen produces a package that
    // installs on the machine that built it and is refused everywhere else.
    expect(yaml).toContain('pkgutil --check-signature');
    expect(yaml).toContain('stapler validate');
  });

  it('says in the job summary when the artifact is NOT deployable', () => {
    expect(workflow).toContain('This artifact is NOT deployable');
  });
});

describe('the update path (T139)', () => {
  it('the version manifest is valid JSON with null hashes, not fake ones', () => {
    // A consumer that checks a hash gets an obviously-absent value rather than
    // one that looks real and never matches.
    const manifest = JSON.parse(read(BUILD, 'version-manifest.json')) as {
      current: { pkg: { sha256: string | null; notarized: boolean } };
      uninstall: { command: string; exitCodes: Record<string, string> };
    };
    expect(manifest.current.pkg.sha256).toBeNull();
    expect(manifest.current.pkg.notarized).toBe(false);
  });

  it('the manifest documents that a left-in-place is NOT a failure', () => {
    // The most likely way a fleet operator misreads the uninstaller.
    expect(read(BUILD, 'version-manifest.json')).toContain('left-in-place is NOT a failure');
  });

  it('the appcast ships with an EMPTY signature, which Sparkle rejects rather than installs', () => {
    // The correct failure direction, and why committing this file is safe.
    const appcast = read(BUILD, 'appcast', 'appcast.xml');
    expect(appcast).toContain('sparkle:edSignature=""');
  });

  itIfXmllint('the appcast is well-formed XML', () => {
    expect(() => execFileSync('/usr/bin/xmllint', ['--noout', join(BUILD, 'appcast', 'appcast.xml')])).not.toThrow();
  });

  it('documents the managed-preference kill switch that hands version control back to IT', () => {
    // An app that updates itself underneath a fleet owner is how a product gets
    // removed from a fleet.
    expect(read(BUILD, 'appcast', 'README.md')).toContain('CFPreferencesAppValueIsForced');
  });

  it('the AutoPkg recipe verifies the signature it downloads', () => {
    // Otherwise a compromised URL becomes a signed-by-somebody-else package
    // pushed to every machine in the fleet.
    const recipe = read(BUILD, 'autopkg', 'LandfallEdge.download.recipe');
    expect(recipe).toContain('CodeSignatureVerifier');
    expect(recipe).toContain('Developer ID Installer');
  });

  itIfPlutil('the AutoPkg recipe is a valid plist', () => {
    expect(() =>
      execFileSync('/usr/bin/plutil', ['-lint', join(BUILD, 'autopkg', 'LandfallEdge.download.recipe')]),
    ).not.toThrow();
  });
});

describe('the download origin (T138)', () => {
  const tf = read(REPO_ROOT, 'deploy', 'aws', 'envs', 'dev', 'main.tf');

  it('instantiates a static_site for edge-dl.landfalls.ai', () => {
    expect(tf).toContain('module "static_site_edge_dl"');
    expect(tf).toContain('edge-dl.landfalls.ai');
  });

  it('grants the deploy role in the SAME change as the bucket', () => {
    // CLAUDE.md records the marketing site shipping behind a feature flag until
    // exactly this grant was applied: a bucket and a distribution existed and
    // the pipeline that was supposed to publish to them could not.
    expect(tf).toContain('edge_bucket_arn');
    expect(tf).toContain('edge_cloudfront_distribution_id');
    const policy = read(REPO_ROOT, 'deploy', 'aws', 'modules', 'deploy_role', 'main.tf');
    expect(policy).toContain('S3SyncEdgeDownloads');
    expect(policy).toContain('CloudFrontInvalidateEdgeDownloads');
  });

  it('uses an environment-neutral hostname', () => {
    // The URL is baked into MDM configuration on every managed machine in a
    // customer's fleet; a name a later promotion would change strands them.
    expect(tf).not.toContain('edge-dl-dev.landfalls.ai');
  });
});
