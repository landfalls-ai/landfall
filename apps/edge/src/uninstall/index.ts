// index.ts — `landfall-edge-uninstall` (Landfall Edge T132; FR-045, SC-010).
//
// Installed as a symlink at `/usr/local/bin/landfall-edge-uninstall` pointing at
// this script inside the app bundle's `Contents/Resources/`. The known path is
// the requirement, not a convenience: Jamf, Kandji and Munki all remove software
// by RUNNING A COMMAND, and a removal tool that only exists inside a bundle the
// operator has to locate is one that fleets cannot use. The bundle holds the
// implementation so an upgrade replaces it; the symlink holds the address so
// automation can be written once.
//
// ── THREE LAYERS, IN THIS ORDER, FOR STATED REASONS ───────────────────────
//
//   1. THIRD-PARTY CONFIG (the change journal). FIRST, because it is the layer
//      that needs Edge's own files to still be there: the journal lives outside
//      the bundle, but a failure here should leave the machine in a state where
//      the operator can still run this same command again. Removing the app
//      first and then failing to reverse a hook leaves a hook pointing at a
//      binary that no longer exists — the exact "error dialog in the harness"
//      SC-012 forbids.
//   2. EDGE'S OWN FILES (the pkg receipt). The bill of materials, never a
//      hardcoded list — see `receipt.ts`.
//   3. THE USER-MODE LAYER (specs/20260914-090029-edge-desktop-parity, T091;
//      self-install §4). A DMG install has NO receipt: `self-register.ts`
//      wrote a per-user LaunchAgent, the daemon wrote its state directory
//      (mirror, spool, run sockets), and the one-click install may have put
//      the `landfall` CLI under Edge's Application Support directory. None of
//      those are in a receipt and all of them are the user's own to remove
//      without privilege. Root-owned artifacts of a `.pkg` install (the
//      system LaunchAgent, the `/usr/local/bin` symlinks) are reported
//      `left-in-place` when this process is not root, never attempted.
//   4. THE REPORT. FR-045 requires the user be shown exactly what was removed,
//      and an uninstaller that removes correctly and reports nothing fails the
//      requirement as written.
//
// ⚠️ THE JOURNAL FILES THEMSELVES ARE REMOVED LAST, AND ONLY ON A CLEAN RUN.
// They are the only record of what to reverse. Deleting them while anything is
// still `left-in-place` — a hand-edited entry, a CLI-owned one — would destroy
// the operator's ability to see, later, what Landfall wrote and where.
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { journalPaths, readJournalFile, type ChangeRecord } from '../daemon/harness/change-journal';
import { edgeAppSupportDir, managedCliPath } from '../daemon/harness/managed-paths';
import { edgeStateDir } from '../daemon/ipc/socket-path';
import { applyReversal, planReversal, type ClassifiedRegistration } from './reverse';
import { PKG_IDENTIFIER, readPkgReceipt, receiptPaths, spawnRunner, type CommandRunner } from './receipt';
import {
  exitCodeFor,
  formatReport,
  reportJson,
  type UninstallOutcome,
  type UninstallReportJson,
} from './report';

export interface UninstallOptions {
  /** Report what would happen and change nothing. */
  dryRun?: boolean;
  /** Both journal locations by default; overridden by the SC-010 harness. */
  journals?: string[];
  identifier?: string;
  run?: CommandRunner;
  /** Injected so a test can drive the receipt layer against a sandbox without
   * deleting anything on the machine running the suite. */
  removePath?: (path: string) => void;
  /** Layer 3's privilege check: `process.getuid()` unless injected. Root
   * removes the `.pkg`'s root-owned artifacts; anyone else gets them
   * reported `left-in-place`. */
  uid?: number;
}

/** The user-mode artifacts (layer 3), re-read per call the way
 * `journalPaths()` is so the SC-010 harness can redirect them. */
export function userModePaths(): {
  perUserPlist: string;
  stateDir: string;
  appSupportDir: string;
  managedCli: string;
  rootOnly: string[];
} {
  const home = process.env.HOME || homedir();
  const systemRoot = process.env.LANDFALL_TEST_SYSTEM_ROOT || '/';
  return {
    perUserPlist: join(home, 'Library', 'LaunchAgents', `${PKG_IDENTIFIER}.plist`),
    stateDir: edgeStateDir(process.env, home),
    appSupportDir: edgeAppSupportDir(home),
    managedCli: managedCliPath(home),
    rootOnly: [
      join(systemRoot, 'Library', 'LaunchAgents', `${PKG_IDENTIFIER}.plist`),
      join(systemRoot, 'usr', 'local', 'bin', 'landfall-edge'),
      join(systemRoot, 'usr', 'local', 'bin', 'landfall-edge-uninstall'),
    ],
  };
}

export interface UninstallResult {
  outcomes: UninstallOutcome[];
  exitCode: 0 | 1;
  json: UninstallReportJson;
}

/** The whole uninstall, as a value rather than as process side effects — so it
 * is testable, and so `main` below is only argument parsing and printing. */
export function runUninstall(options: UninstallOptions = {}): UninstallResult {
  const outcomes: UninstallOutcome[] = [];
  const journals = options.journals ?? [journalPaths().user, journalPaths().system];
  const dryRun = options.dryRun ?? false;

  // ---- Layer 1: third-party configuration, reversed from the journal --------
  const records: ChangeRecord[] = [];
  let unreadableLines = 0;
  for (const path of journals) {
    const read = readJournalFile(path);
    records.push(...read.records);
    unreadableLines += read.unreadableLines;
  }

  if (unreadableLines > 0) {
    // Surfaced rather than swallowed. A damaged journal means the reversal below
    // is best-effort over what survived, and an operator who is not told that
    // will read a clean report as a complete one.
    outcomes.push({
      displayName: 'Change journal',
      status: 'left-in-place',
      detail:
        `${unreadableLines} unreadable journal line(s) were skipped. Any change they recorded ` +
        'is still identifiable by its inline marker but was not reversed automatically',
    });
  }

  const { files, unsupported } = planReversal(records);
  if (unsupported.length > 0) {
    outcomes.push({
      displayName: 'Change journal',
      status: 'failed',
      detail:
        `${unsupported.length} record(s) were written by a NEWER Landfall Edge and cannot be ` +
        'interpreted by this build. Run the uninstaller shipped with that version',
    });
  }

  for (const plan of files) {
    if (plan.action === 'not-installed') {
      outcomes.push({ displayName: describeTarget(plan.target), status: 'not-installed', path: plan.target });
      continue;
    }
    if (plan.action === 'left-in-place') {
      outcomes.push({
        displayName: describeTarget(plan.target),
        status: 'left-in-place',
        detail: conflictDetail(plan.registrations),
        path: plan.target,
      });
      continue;
    }
    if (dryRun) {
      outcomes.push({ displayName: describeTarget(plan.target), status: 'removed', path: plan.target });
      continue;
    }
    const applied = applyReversal(plan);
    if (applied.error) {
      outcomes.push({
        displayName: describeTarget(plan.target),
        status: 'failed',
        detail: applied.error,
        path: plan.target,
      });
      continue;
    }
    outcomes.push({
      displayName: describeTarget(plan.target),
      status: 'removed',
      path: plan.target,
      removedEntries: applied.removed,
      // ⚠️ A FILE THAT HELD BOTH A REMOVABLE ENTRY AND AN UNTOUCHABLE ONE IS
      // REPORTED AS `removed` AND SAYS WHAT STAYED. One line, both facts. This
      // reads `untouched` rather than `state`, and it has to: `state` is a
      // single value per registration, so a removable entry wins it and the
      // CLI's entry beside it would be invisible — swept correctly, reported as
      // a clean sweep, and the operator never told a Landfall entry is still in
      // their configuration.
      ...(untouchedIn(plan.registrations) ? { detail: conflictDetail(plan.registrations) } : {}),
    });
  }

  // ---- Layer 2: Edge's own files, from the pkg receipt ----------------------
  const run = options.run ?? spawnRunner;
  const identifier = options.identifier ?? PKG_IDENTIFIER;
  const receipt = readPkgReceipt(identifier, run);
  if (!receipt.installed) {
    // A DMG install: the bundle is wherever the person dragged it, and
    // removing it is their drag to the Trash (the Settings sheet says so).
    outcomes.push({
      displayName: 'Landfall Edge application',
      status: 'not-installed',
      detail: 'no package receipt (DMG install)',
      path: identifier,
    });
  } else {
    const paths = receiptPaths(receipt);
    const remove = options.removePath ?? defaultRemovePath;
    let removed = 0;
    let failure: string | undefined;
    for (const path of paths) {
      if (dryRun) {
        removed += 1;
        continue;
      }
      try {
        remove(path);
        removed += 1;
      } catch (error) {
        // Keep going. Stopping at the first undeletable path would leave the
        // rest of the bundle behind for a reason unrelated to it, and the report
        // is what tells the operator which path needs attention.
        failure = failure ?? `${path}: ${String(error)}`;
      }
    }
    outcomes.push({
      displayName: 'Landfall Edge application',
      status: failure ? 'failed' : 'removed',
      path: identifier,
      removedEntries: removed,
      ...(failure ? { detail: failure } : {}),
    });
    // `--forget` LAST: it destroys the bill of materials the loop above needs.
    if (!dryRun && !failure) run(['pkgutil', '--forget', identifier]);
  }

  // "Nothing left behind" for the journal decision below is judged on layers
  // 1 and 2 plus layer 3's FAILURES: a root-owned artifact reported
  // `left-in-place` by an unprivileged run is not a change the journal
  // records, so keeping the journal for it would help nobody.
  const anythingLeftBeforeUserMode =
    outcomes.some((o) => o.status === 'left-in-place' || o.status === 'failed') ||
    files.some((f) => untouchedIn(f.registrations) > 0);

  // ---- Layer 3: the user-mode install (T091; self-install §4) --------------
  const uid = options.uid ?? process.getuid?.() ?? -1;
  const user = userModePaths();
  const rmTree = (path: string): void => {
    if (!dryRun) rmSync(path, { recursive: true, force: true });
  };

  // The per-user LaunchAgent: bootout first (a plist removed under a loaded
  // job leaves the job running until logout), then the file.
  if (existsSync(user.perUserPlist)) {
    if (!dryRun) run(['launchctl', 'bootout', `gui/${uid}/${identifier}`]);
    try {
      rmTree(user.perUserPlist);
      outcomes.push({ displayName: 'Landfall Edge LaunchAgent (per user)', status: 'removed', path: user.perUserPlist, removedEntries: 1 });
    } catch (error) {
      outcomes.push({ displayName: 'Landfall Edge LaunchAgent (per user)', status: 'failed', detail: String(error), path: user.perUserPlist });
    }
  } else {
    outcomes.push({ displayName: 'Landfall Edge LaunchAgent (per user)', status: 'not-installed', path: user.perUserPlist });
  }

  // Edge's own state: the mirror, the spool, the run directory.
  for (const [displayName, path, detail] of [
    ['Landfall Edge state (mirror, spool, sockets)', user.stateDir, undefined],
    [
      'Landfall Edge application support',
      user.appSupportDir,
      existsSync(user.managedCli) ? 'including the landfall CLI Landfall Edge installed' : undefined,
    ],
  ] as const) {
    if (!existsSync(path)) {
      outcomes.push({ displayName, status: 'not-installed', path });
      continue;
    }
    try {
      rmTree(path);
      outcomes.push({ displayName, status: 'removed', path, ...(detail ? { detail } : {}) });
    } catch (error) {
      outcomes.push({ displayName, status: 'failed', detail: String(error), path });
    }
  }

  // Root-owned artifacts of a `.pkg` install. The receipt layer above
  // already removed them when it could; anything still here without a
  // receipt was left by hand or by a receipt this build cannot read.
  for (const path of user.rootOnly) {
    let present: boolean;
    try {
      lstatSync(path);
      present = true;
    } catch {
      present = false;
    }
    if (!present) continue;
    if (uid !== 0) {
      outcomes.push({
        displayName: describeTarget(path),
        status: 'left-in-place',
        detail: 'root-owned; run landfall-edge-uninstall with sudo to remove it',
        path,
      });
      continue;
    }
    try {
      if (!dryRun) rmSync(path, { force: true });
      outcomes.push({ displayName: describeTarget(path), status: 'removed', path, removedEntries: 1 });
    } catch (error) {
      outcomes.push({ displayName: describeTarget(path), status: 'failed', detail: String(error), path });
    }
  }

  // ---- The journal itself, only when nothing was left behind ----------------
  //
  // "Nothing left behind" includes a Landfall entry that survived INSIDE a file
  // reported `removed` — the CLI's, or one a human edited. `outcomes` alone
  // would miss it, because that file's status is `removed`.
  const anythingLeft = anythingLeftBeforeUserMode || outcomes.some((o) => o.status === 'failed');
  if (!dryRun && !anythingLeft) {
    for (const path of journals) {
      try {
        rmSync(path, { force: true });
      } catch {
        // A journal that cannot be removed is not a failed uninstall — every
        // change it records has already been reversed. It is a stale file, and
        // failing the run over it would make an MDM console show a red device
        // for a machine that is clean.
      }
    }
  }

  return { outcomes, exitCode: exitCodeFor(outcomes), json: reportJson(outcomes) };
}

/**
 * Remove one path from a receipt.
 *
 * NON-RECURSIVE FOR DIRECTORIES, and that is the safety property: the receipt
 * lists every directory it created, deepest-first ordering means each is empty
 * by the time it is reached, and a directory that is NOT empty holds something
 * the receipt did not install — a file the user or another tool put there. It is
 * left, and the resulting `failed` line names it.
 */
function defaultRemovePath(path: string): void {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (stat.isDirectory() && !stat.isSymbolicLink()) {
    if (readdirSync(path).length > 0) return;
    rmSync(path, { recursive: false });
    return;
  }
  rmSync(path, { force: true });
}

/** Anything Landfall-authored this pass is leaving behind, across a file's
 * registrations. */
function untouchedIn(registrations: readonly ClassifiedRegistration[]): number {
  return registrations.reduce((n, r) => n + r.untouched.length, 0);
}

function conflictDetail(registrations: readonly ClassifiedRegistration[]): string {
  const untouched = registrations.flatMap((r) => r.untouched);
  if (untouched.length === 0) return '';
  const cliOwned = untouched.filter((u) => u.owner === 'cli').length;
  const parts: string[] = [];
  if (cliOwned > 0) {
    parts.push(
      `${cliOwned} registration(s) belong to the landfall CLI, not to Landfall Edge, and never removed by this tool`,
    );
  }
  const handEdited = untouched.length - cliOwned;
  if (handEdited > 0) {
    parts.push(`${handEdited} Landfall entr(y|ies) were edited after Edge wrote them and are left untouched`);
  }
  return parts.join('; ');
}

/** A short human name for a config file. Deliberately derived from the path
 * rather than from a harness registry: the journal records paths, and a registry
 * lookup here would be a second place that has to know every harness — and would
 * print "unknown" for anything a NEWER Edge registered. */
function describeTarget(target: string): string {
  const parts = target.split('/');
  const file = parts.at(-1) ?? target;
  const dir = parts.at(-2) ?? '';
  return dir ? `${dir}/${file}` : file;
}

/** Argument parsing and printing, and nothing else. */
export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const json = argv.includes('--json');
  const dryRun = argv.includes('--dry-run');
  const result = runUninstall({ dryRun });
  process.stdout.write(json ? `${JSON.stringify(result.json, null, 2)}\n` : `${formatReport(result.outcomes)}\n`);
  return result.exitCode;
}

// Run only when executed directly, never on import — the same rule
// `daemon/main.ts` follows, and it is what lets the suite import `runUninstall`
// without a test run uninstalling Landfall Edge from the machine running it.
if (require.main === module) {
  process.exitCode = main();
}
