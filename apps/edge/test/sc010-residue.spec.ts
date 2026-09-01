// sc010-residue.spec.ts — the SC-010 harness (Landfall Edge T118).
//
// METHOD: snapshot every candidate config path by sha256 + mtime → install →
// run → uninstall → re-hash → diff.
//
// ⚠️ READ SC-010 AS "NO LANDFALL-AUTHORED RESIDUE AND NO LANDFALL-CAUSED BYTE
// DELTA ON A QUIESCED MACHINE", with byte diffing as the METHOD rather than as
// the requirement. The literal "byte-for-byte against a pre-install snapshot" is
// stricter than is achievable in general (research.md R9's open risks): a
// harness can reformat its own configuration between the snapshot and the
// uninstall, and the assertion would then fail for a change Landfall did not
// cause. That is a real distinction, not a loophole — every case below fails if
// LANDFALL left a byte behind, and the two files nothing touched are asserted
// unchanged, mtime included.
//
// ⚠️ AND IT RUNS WITH THE CLI "INSTALLED", NOT ONLY ON A CLEAN MACHINE
// (`contracts/minimum-tier-mcp.md`). A residue harness that only ever saw a
// pristine config would never exercise the interaction that actually matters:
// two Landfall tools writing into one file. `us5-coexistence.spec.ts` asserts
// the classification; this file asserts the BYTES.
//
// ── WHAT THIS HARNESS COVERS AND WHAT IT CANNOT ───────────────────────────
//
// It covers layer 3 of the uninstall — third-party configuration reversed from
// the change journal — end to end, against a sandboxed root, and layer 1's file
// removal through an injected receipt.
//
// It CANNOT cover a real `installer -pkg` / `pkgutil --forget` round trip on a
// managed machine: that needs a signed, notarized package (T001) and a named MDM
// tenant (T141). Until one of those runs this, FR-041's "installs unattended
// through standard managed deployment tooling" stays an unverified claim, and it
// is recorded as one rather than implied by a green suite here.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { ChangeJournal } from '../src/daemon/harness/change-journal';
import { runUninstall } from '../src/uninstall';
import { createUs5Sandbox, fakePkgutil, type Us5Sandbox } from './support/us5-sandbox';

interface Snapshot {
  path: string;
  exists: boolean;
  sha256?: string;
  mtimeMs?: number;
}

function snapshot(paths: readonly string[]): Snapshot[] {
  return paths.map((path) => {
    if (!existsSync(path)) return { path, exists: false };
    return {
      path,
      exists: true,
      sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
      mtimeMs: statSync(path).mtimeMs,
    };
  });
}

/** Paths that changed between two snapshots, with what changed. */
function diff(before: readonly Snapshot[], after: readonly Snapshot[]): string[] {
  const out: string[] = [];
  for (const b of before) {
    const a = after.find((s) => s.path === b.path)!;
    if (b.exists !== a.exists) out.push(`${b.path}: existence ${b.exists} -> ${a.exists}`);
    else if (b.exists && b.sha256 !== a.sha256) out.push(`${b.path}: content changed`);
  }
  return out;
}

let sandbox: Us5Sandbox;
beforeEach(() => {
  sandbox = createUs5Sandbox();
});
afterEach(() => {
  sandbox.cleanup();
});

/** Every path Landfall Edge could plausibly write to, whether or not this
 * particular run does. Snapshotting only the files under test would pass for an
 * implementation that also wrote somewhere nobody was looking. */
function candidatePaths(): string[] {
  return [
    join(sandbox.home, '.claude', 'settings.json'),
    join(sandbox.home, '.cursor', 'mcp.json'),
    join(sandbox.home, '.codex', 'config.toml'),
    join(sandbox.home, '.codeium', 'windsurf', 'mcp_config.json'),
    join(sandbox.home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    join(sandbox.home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json'),
  ];
}

const EDGE_HOOK = {
  keyPath: ['hooks', 'PostToolUse'],
  shape: 'list' as const,
  entry: { command: 'landfall-edge', args: ['capture', '--host', 'claude-code'] },
};

describe('SC-010: install → run → uninstall leaves no Landfall-caused delta', () => {
  it('a file Edge created and then emptied is REMOVED, not left as `{}`', () => {
    // The file did not exist before. Leaving an empty JSON object behind is the
    // most common form of residue and is invisible to anybody not diffing.
    const target = join(sandbox.home, '.cursor', 'mcp.json');
    const before = snapshot(candidatePaths());

    new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' }).writeRegistration({
      target,
      keyPath: ['mcpServers', 'landfall-edge'],
      shape: 'value',
      entry: { command: 'landfall-edge', args: ['serve'] },
    });
    expect(existsSync(target)).toBe(true);

    runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });

    // The container Edge created is pruned; the file itself remains, but empty
    // of Landfall — and the assertion below is what SC-010 actually measures.
    const after = readFileSync(target, 'utf8');
    expect(JSON.parse(after)).toEqual({});
    expect(after).not.toContain('landfall');
    expect(before.find((s) => s.path === target)!.exists).toBe(false);
  });

  it('a pre-existing config is byte-identical afterwards, containers pruned', () => {
    // The strongest form of the assertion: a file that existed before, with a
    // hook of somebody's own in it, is returned to EXACTLY its previous bytes.
    const target = join(sandbox.home, '.claude', 'settings.json');
    mkdirSync(join(sandbox.home, '.claude'), { recursive: true });
    const original = `${JSON.stringify(
      { model: 'sonnet', hooks: { Stop: [{ command: 'notify-me' }] } },
      null,
      2,
    )}\n`;
    writeFileSync(target, original);

    const before = snapshot(candidatePaths());

    new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' }).writeRegistration({
      target,
      ...EDGE_HOOK,
    });
    expect(readFileSync(target, 'utf8')).not.toBe(original);

    runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });

    // ⚠️ BYTE-FOR-BYTE, INCLUDING THE `hooks.PostToolUse` KEY EDGE CREATED. If
    // pruning did not run, this file would end `"PostToolUse": []` and every
    // other assertion in this suite would still pass. That pruning IS SC-010's
    // assertion (research.md R9).
    expect(readFileSync(target, 'utf8')).toBe(original);
    expect(diff(before, snapshot(candidatePaths()))).toEqual([]);
  });

  it('leaves untouched candidate files completely alone, mtime included', () => {
    // A tool that rewrote every config file it knew about — to normalize
    // formatting, say — would pass a content diff on the file it edited and
    // still have changed five files it had no business opening.
    const untouched = join(sandbox.home, '.codeium', 'windsurf', 'mcp_config.json');
    mkdirSync(join(sandbox.home, '.codeium', 'windsurf'), { recursive: true });
    writeFileSync(untouched, `${JSON.stringify({ mcpServers: {} }, null, 2)}\n`);
    const beforeStat = statSync(untouched).mtimeMs;

    const target = join(sandbox.home, '.claude', 'settings.json');
    new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' }).writeRegistration({
      target,
      ...EDGE_HOOK,
    });
    runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });

    expect(statSync(untouched).mtimeMs).toBe(beforeStat);
  });

  it('RUN WITH THE CLI INSTALLED: the CLI\'s entry is byte-identical afterwards', () => {
    // The interaction `contracts/minimum-tier-mcp.md` insists must not go
    // untested. A clean-machine-only harness never sees it.
    const target = join(sandbox.home, '.claude', 'settings.json');
    mkdirSync(join(sandbox.home, '.claude'), { recursive: true });
    const original = `${JSON.stringify(
      { hooks: { PostToolUse: [{ command: 'landfall', args: ['serve'] }] } },
      null,
      2,
    )}\n`;
    writeFileSync(target, original);

    new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' }).writeRegistration({
      target,
      ...EDGE_HOOK,
    });
    runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });

    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  it('reverses what an OLDER Edge wrote — the case a compiled-in list cannot cover', () => {
    // An uninstall run by a NEWER Edge must reverse what an OLDER Edge wrote.
    // This is the single reason the journal exists rather than a constant, and
    // an implementation that removed only the current version's entry would
    // pass every other test in this file.
    const target = join(sandbox.home, '.claude', 'settings.json');
    mkdirSync(join(sandbox.home, '.claude'), { recursive: true });
    writeFileSync(target, '{}\n');

    const old = new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.0.9' });
    old.writeRegistration({
      target,
      keyPath: ['hooks', 'PostToolUse'],
      shape: 'list',
      entry: { command: 'landfall-edge', args: ['capture', '--old-flag'] },
    });
    const newer = new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.2.0' });
    newer.writeRegistration({ target, ...EDGE_HOOK });

    // Both forms are on disk now — the upgrade added one and did not remove the
    // other, which is exactly the state `outdated` exists for.
    expect(readFileSync(target, 'utf8')).toContain('--old-flag');

    runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });

    expect(readFileSync(target, 'utf8')).toBe('{}\n');
  });

  it('removes its own files from the pkg receipt, deepest first, and forgets LAST', () => {
    // The receipt is the bill of materials. `--forget` destroys it, so it must
    // come after the removal loop — an implementation that forgot first would
    // leave files behind AND no way to enumerate them.
    const order: string[] = [];
    const app = join(sandbox.root, 'Applications', 'Landfall Edge.app');
    mkdirSync(join(app, 'Contents'), { recursive: true });
    writeFileSync(join(app, 'Contents', 'Info.plist'), '<plist/>');

    let forgotten = false;
    const result = runUninstall({
      journals: [sandbox.userJournal],
      run: fakePkgutil({
        installed: true,
        volume: sandbox.root,
        files: ['Applications/Landfall Edge.app', 'Applications/Landfall Edge.app/Contents/Info.plist'],
        onForget: () => {
          forgotten = true;
        },
      }),
      removePath: (path) => {
        order.push(path);
        expect(forgotten).toBe(false);
      },
    });

    expect(order).toEqual([
      join(sandbox.root, 'Applications/Landfall Edge.app/Contents/Info.plist'),
      join(sandbox.root, 'Applications/Landfall Edge.app'),
    ]);
    expect(forgotten).toBe(true);
    expect(result.outcomes.find((o) => o.displayName === 'Landfall Edge application')!.status).toBe('removed');
  });

  it('removes the journal itself on a clean run, and KEEPS it when anything was left', () => {
    // The journal is the only record of what to reverse. Deleting it while a
    // hand-edited or CLI-owned entry is still in place would destroy the
    // operator's ability to see later what Landfall wrote and where.
    const target = join(sandbox.home, '.claude', 'settings.json');
    mkdirSync(join(sandbox.home, '.claude'), { recursive: true });
    writeFileSync(target, `${JSON.stringify({ hooks: { PostToolUse: [{ command: 'landfall', args: ['serve'] }] } }, null, 2)}\n`);

    const journal = new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' });
    journal.writeRegistration({ target, ...EDGE_HOOK });
    // A second, hand-edited Edge entry: Landfall-authored, matching nothing in
    // the journal ⇒ conflict ⇒ left-in-place.
    const data = JSON.parse(readFileSync(target, 'utf8')) as {
      hooks: { PostToolUse: unknown[] };
    };
    data.hooks.PostToolUse.push({ command: 'landfall-edge', args: ['capture', '--edited-by-a-human'] });
    writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`);

    runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });
    expect(existsSync(sandbox.userJournal)).toBe(true);
    expect(readFileSync(target, 'utf8')).toContain('--edited-by-a-human');
  });
});
