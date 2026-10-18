// us5-uninstall-report.spec.ts — FR-045's report (Landfall Edge T119).
//
// ⚠️ THE EXIT CODE IS THE PART THAT MATTERS MOST, AND IT IS THE PART A CASUAL
// IMPLEMENTATION GETS WRONG. Nonzero ONLY on `failed`.
//
// Jamf, Kandji and Munki all treat a nonzero uninstall script as a failed
// removal: they retry it, or they flag the device. A `left-in-place` is the
// CORRECT, deliberate outcome for an entry a human edited or the `landfall` CLI
// owns — so reporting it as a failure would make every coexisting installation
// look broken to a fleet console, and would train whoever watches that console
// to ignore the signal entirely.
//
// The vocabulary is `external/landfall-cli/internal/install/report.go:17-25`
// verbatim, because two tools uninstall Landfall things from the same machine
// and an operator should not have to learn two words for one outcome.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  UNINSTALL_STATUSES,
  exitCodeFor,
  formatOutcomeLine,
  formatReport,
  reportJson,
  type UninstallOutcome,
} from '../src/uninstall/report';
import { runUninstall, userModePaths } from '../src/uninstall';
import { createUs5Sandbox, fakePkgutil, type Us5Sandbox } from './support/us5-sandbox';

const removed: UninstallOutcome = {
  displayName: '.claude/settings.json',
  status: 'removed',
  path: '/tmp/home/.claude/settings.json',
  removedEntries: 1,
};
const leftInPlace: UninstallOutcome = {
  displayName: '.cursor/mcp.json',
  status: 'left-in-place',
  detail: '1 registration(s) belong to the landfall CLI, not to Landfall Edge, and never removed by this tool',
  path: '/tmp/home/.cursor/mcp.json',
};
const notInstalled: UninstallOutcome = { displayName: '.codex/config.toml', status: 'not-installed' };
const failed: UninstallOutcome = {
  displayName: 'Landfall Edge application',
  status: 'failed',
  detail: '/Applications/Landfall Edge.app: EPERM',
};

describe('the vocabulary is the CLI\'s, verbatim', () => {
  it('is exactly the four statuses report.go enumerates, and no fifth', () => {
    expect([...UNINSTALL_STATUSES]).toEqual(['removed', 'left-in-place', 'not-installed', 'failed']);
  });
});

describe('the exit code', () => {
  it('is 0 for removed, left-in-place and not-installed', () => {
    expect(exitCodeFor([removed, leftInPlace, notInstalled])).toBe(0);
  });

  it('is 1 only when something FAILED', () => {
    expect(exitCodeFor([removed, failed])).toBe(1);
  });

  it('does NOT treat left-in-place as a failure, even when it is the only outcome', () => {
    // The regression this exists to prevent: a machine that also runs the
    // landfall CLI reports nothing but left-in-place, and an implementation
    // that exited 1 there would flag every such machine forever.
    expect(exitCodeFor([leftInPlace])).toBe(0);
  });

  it('is 0 for an empty report — nothing to remove is not a failure', () => {
    expect(exitCodeFor([])).toBe(0);
  });
});

describe('the human line', () => {
  it('is `<name>: <status> — <detail> (<path>)`, the CLI\'s shape', () => {
    expect(formatOutcomeLine(leftInPlace)).toBe(
      '.cursor/mcp.json: left-in-place — 1 registration(s) belong to the landfall CLI, ' +
        'not to Landfall Edge, and never removed by this tool (/tmp/home/.cursor/mcp.json)',
    );
  });

  it('omits detail and path when there are none, rather than printing empty brackets', () => {
    expect(formatOutcomeLine(notInstalled)).toBe('.codex/config.toml: not-installed');
  });

  it('renders one line per outcome, in the order given', () => {
    expect(formatReport([removed, notInstalled]).split('\n')).toHaveLength(2);
  });
});

describe('--json, for an MDM uninstall script', () => {
  const json = reportJson([removed, leftInPlace, notInstalled, failed]);

  it('carries the exit code IN the document, not only as a process code', () => {
    // A caller that captures stdout and not the exit status still knows what
    // happened. That caller exists — it is every "run script and post the
    // output" integration in every fleet tool.
    expect(json.exitCode).toBe(1);
    expect(json.ok).toBe(false);
  });

  it('counts every status, including the ones with zero occurrences', () => {
    // Present-with-zero rather than absent: a script that has to distinguish
    // "no key" from "zero" will eventually read one as the other.
    expect(json.counts).toEqual({ removed: 1, 'left-in-place': 1, 'not-installed': 1, failed: 1 });
    expect(reportJson([removed]).counts).toEqual({
      removed: 1,
      'left-in-place': 0,
      'not-installed': 0,
      failed: 0,
    });
  });

  it('is versioned, so a fleet script can be written against a stable shape', () => {
    expect(json.version).toBe(1);
  });

  it('does not alias the caller\'s array', () => {
    const outcomes = [removed];
    const doc = reportJson(outcomes);
    outcomes.push(failed);
    expect(doc.outcomes).toHaveLength(1);
  });
});

describe('the DMG install: no receipt, the user-mode layer (T091; self-install §4)', () => {
  let sandbox: Us5Sandbox;
  beforeEach(() => {
    sandbox = createUs5Sandbox();
  });
  afterEach(() => sandbox.cleanup());

  function recordingRunner(): { run: (argv: string[]) => { status: number; stdout: string; stderr: string }; calls: string[][] } {
    const calls: string[][] = [];
    const pkgutil = fakePkgutil({ installed: false });
    return {
      calls,
      run: (argv) => {
        calls.push(argv);
        return argv[0] === 'pkgutil' ? pkgutil(argv) : { status: 0, stdout: '', stderr: '' };
      },
    };
  }

  it('reports "no package receipt (DMG install)" and removes the per-user plist, the state and the app-support directory', () => {
    const paths = userModePaths();
    // Everything under the sandbox home: the redirect is HOME, the same seam
    // every other home-relative probe uses.
    expect(paths.perUserPlist.startsWith(sandbox.home)).toBe(true);
    expect(paths.stateDir.startsWith(sandbox.home)).toBe(true);
    expect(paths.appSupportDir.startsWith(sandbox.home)).toBe(true);
    for (const p of [paths.perUserPlist, join(paths.stateDir, 'mirror', 'k.db'), paths.managedCli]) {
      mkdirSync(join(p, '..'), { recursive: true });
      writeFileSync(p, 'x');
    }
    const runner = recordingRunner();
    const result = runUninstall({ journals: [sandbox.userJournal], run: runner.run, uid: 501 });

    const byName = new Map(result.outcomes.map((o) => [o.displayName, o]));
    expect(byName.get('Landfall Edge application')).toMatchObject({ status: 'not-installed', detail: 'no package receipt (DMG install)' });
    expect(byName.get('Landfall Edge LaunchAgent (per user)')).toMatchObject({ status: 'removed', path: paths.perUserPlist });
    expect(byName.get('Landfall Edge state (mirror, spool, sockets)')).toMatchObject({ status: 'removed', path: paths.stateDir });
    expect(byName.get('Landfall Edge application support')).toMatchObject({
      status: 'removed',
      path: paths.appSupportDir,
      detail: 'including the landfall CLI Landfall Edge installed',
    });
    for (const p of [paths.perUserPlist, paths.stateDir, paths.appSupportDir]) expect(existsSync(p)).toBe(false);
    // The job is booted out BEFORE its plist goes, for this user's domain.
    expect(runner.calls).toContainEqual(['launchctl', 'bootout', 'gui/501/ai.landfalls.edge']);
    expect(result.exitCode).toBe(0);
  });

  it('root-only artifacts are left in place, with the sudo line, when the run is not root; removed when it is', () => {
    const paths = userModePaths();
    expect(paths.rootOnly.every((p) => p.startsWith(sandbox.systemRoot))).toBe(true);
    const systemPlist = paths.rootOnly[0]!;
    mkdirSync(join(systemPlist, '..'), { recursive: true });
    writeFileSync(systemPlist, 'x');

    const user = runUninstall({ journals: [sandbox.userJournal], run: recordingRunner().run, uid: 501 });
    const left = user.outcomes.find((o) => o.path === systemPlist)!;
    expect(left).toMatchObject({ status: 'left-in-place' });
    expect(left.detail).toContain('sudo');
    expect(existsSync(systemPlist)).toBe(true);
    // Not a failure: exit 0, the CLI's own rule for left-in-place.
    expect(user.exitCode).toBe(0);

    const root = runUninstall({ journals: [sandbox.userJournal], run: recordingRunner().run, uid: 0 });
    expect(root.outcomes.find((o) => o.path === systemPlist)).toMatchObject({ status: 'removed' });
    expect(existsSync(systemPlist)).toBe(false);
  });

  it('a dry run reports the same lines and removes nothing', () => {
    const paths = userModePaths();
    mkdirSync(join(paths.perUserPlist, '..'), { recursive: true });
    writeFileSync(paths.perUserPlist, 'x');
    const runner = recordingRunner();
    const result = runUninstall({ journals: [sandbox.userJournal], run: runner.run, uid: 501, dryRun: true });
    expect(result.outcomes.find((o) => o.path === paths.perUserPlist)).toMatchObject({ status: 'removed' });
    expect(existsSync(paths.perUserPlist)).toBe(true);
    expect(runner.calls.some((c) => c[0] === 'launchctl')).toBe(false);
  });

  it('a clean machine reports every user-mode artifact not-installed', () => {
    const result = runUninstall({ journals: [sandbox.userJournal], run: recordingRunner().run, uid: 501 });
    for (const name of ['Landfall Edge LaunchAgent (per user)', 'Landfall Edge state (mirror, spool, sockets)', 'Landfall Edge application support']) {
      expect(result.outcomes.find((o) => o.displayName === name)).toMatchObject({ status: 'not-installed' });
    }
  });
});
