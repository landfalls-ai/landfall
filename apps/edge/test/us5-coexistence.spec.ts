// us5-coexistence.spec.ts — the two Landfall tools share a machine, and neither
// touches the other's registration (Landfall Edge T120; FR-032,
// `contracts/minimum-tier-mcp.md`, `contracts/registration-marker.md`).
//
// ⚠️ THIS IS THE FAILURE NOBODY WOULD NOTICE FOR WEEKS. `landfall-cli` is the
// Minimum attach tier and stays UNMODIFIED (FR-032). Both tools may register
// with the same harness, in the same file. If Edge's uninstall removed the CLI's
// entry, the symptom is not an error: it is an investigator's agent quietly
// losing its Landfall tools, at some later date, with the removal attributed to
// whichever tool they happen to blame.
//
// The rule, from `contracts/minimum-tier-mcp.md`: a CLI-owned registration
// classifies as `conflict` and is reported `left-in-place` — never `removed`.
// And it falls out of feature 049's four states with no special case, which is
// the design: a branch on `tool === 'cli'` is exactly what would drift.
//
// The CLI submodule is a hard precondition (T008); against an empty directory
// the fixture below would be meaningless and this file would pass vacuously.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ChangeJournal, readJournalFile } from '../src/daemon/harness/change-journal';
import { landfallOwnerOf } from '../src/uninstall/marker';
import { classify, planReversal, registrationsFromJournal, STATE_CONFLICT } from '../src/uninstall/reverse';
import { readJsonOrEmpty } from '../src/uninstall/json-merge';
import { runUninstall } from '../src/uninstall';
import { assertCliSubmoduleAtPin, CLI_SUBMODULE_PATH } from './setup/require-cli-submodule';
import { createUs5Sandbox, fakePkgutil, type Us5Sandbox } from './support/us5-sandbox';

/** The entry `landfall-cli` actually writes, read from its own source rather
 * than retyped. A transcription drifts silently; a derivation fails the moment
 * the CLI's constant moves. */
function cliEntryFromSource(): { command: string; args: string[] } {
  assertCliSubmoduleAtPin();
  const source = readFileSync(join(CLI_SUBMODULE_PATH, 'internal', 'install', 'jsonmerge.go'), 'utf8');
  const match = /map\[string\]any\{"command": "([^"]+)", "args": \[\]any\{"([^"]+)"\}\}/.exec(source);
  if (!match) {
    throw new Error(
      'could not read LandfallEntry() out of the CLI submodule — the CLI\'s entry shape moved, and this ' +
        'feature\'s coexistence rule is written against it (contracts/registration-marker.md)',
    );
  }
  return { command: match[1]!, args: [match[2]!] };
}

let sandbox: Us5Sandbox;
beforeEach(() => {
  sandbox = createUs5Sandbox();
});
afterEach(() => {
  sandbox.cleanup();
});

const EDGE_HOOK = {
  keyPath: ['hooks', 'PostToolUse'],
  shape: 'list' as const,
  entry: { command: 'landfall-edge', args: ['capture', '--host', 'claude-code'] },
};

describe('recognizing the CLI\'s entry', () => {
  it('reads the CLI\'s real entry shape out of the submodule, not a hardcoded copy', () => {
    expect(cliEntryFromSource()).toEqual({ command: 'landfall', args: ['serve'] });
  });

  it('classifies it as cli-owned even though the shipped CLI writes NO marker', () => {
    // Rule 2 of contracts/registration-marker.md, and it is permanent rather
    // than transitional: entries written by already-installed CLI versions stay
    // on disk for years.
    expect(landfallOwnerOf(cliEntryFromSource() as never)).toBe('cli');
  });

  it('does not confuse `landfall-edge` with `landfall` — exact equality, never a prefix', () => {
    // `landfall-edge` starts with `landfall`. A prefix match would make every
    // Edge entry look CLI-owned and invert the whole coexistence rule.
    expect(landfallOwnerOf({ command: 'landfall-edge', args: [] } as never)).toBe('edge');
    expect(landfallOwnerOf({ command: 'landfallish', args: [] } as never)).toBeUndefined();
  });
});

describe('a CLI-owned registration is left-in-place, never removed', () => {
  it('classifies as `conflict` with the CLI named as its owner', () => {
    const cliEntry = cliEntryFromSource();
    const target = sandbox.writeHome(
      '.claude/settings.json',
      `${JSON.stringify({ hooks: { PostToolUse: [cliEntry] } }, null, 2)}\n`,
    );

    const journal = new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' });
    journal.writeRegistration({ target, ...EDGE_HOOK });

    const { registrations } = registrationsFromJournal(readJournalFile(sandbox.userJournal).records);
    // Edge's own entry is present; the CLI's is in the same list and is not it.
    const data = readJsonOrEmpty(target);
    expect(classify(data, registrations[0]!).state).toBe('present');

    // A registration Edge never wrote, in a file holding only the CLI's entry:
    // Landfall-authored, matching nothing in Edge's journal ⇒ conflict.
    const foreign = classify({ hooks: { PostToolUse: [cliEntry] } }, {
      target,
      keyPath: ['hooks', 'PostToolUse'],
      shape: 'list',
      entry: { command: 'landfall-edge', args: ['something-else'] },
      superseded: [],
      writtenBy: ['0.1.0'],
    });
    expect(foreign.state).toBe(STATE_CONFLICT);
    expect(foreign.conflictOwner).toBe('cli');
  });

  it('survives Edge\'s uninstall BYTE-IDENTICALLY, and is reported rather than silently kept', () => {
    const cliEntry = cliEntryFromSource();
    const somebodyElse = { command: 'my-own-hook.sh' };
    const target = sandbox.writeHome(
      '.claude/settings.json',
      `${JSON.stringify({ hooks: { PostToolUse: [cliEntry, somebodyElse] } }, null, 2)}\n`,
    );

    new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' }).writeRegistration({
      target,
      ...EDGE_HOOK,
    });

    const result = runUninstall({
      journals: [sandbox.userJournal],
      run: fakePkgutil({ installed: false }),
    });

    const after = readJsonOrEmpty(target) as { hooks: { PostToolUse: unknown[] } };
    // Edge's entry is gone; the CLI's and the human's are exactly as they were,
    // in their original order — position is preserved, so a user reading their
    // own config does not find their hooks rearranged.
    expect(after.hooks.PostToolUse).toEqual([cliEntry, somebodyElse]);

    const line = result.outcomes.find((o) => o.path === target)!;
    expect(line.status).toBe('removed');
    expect(line.detail).toContain('belong to the landfall CLI');
  });

  it('reports `left-in-place` — not `removed` — when the CLI\'s is the ONLY Landfall entry left', () => {
    const cliEntry = cliEntryFromSource();
    const target = sandbox.writeHome(
      '.claude/settings.json',
      `${JSON.stringify({ hooks: { PostToolUse: [cliEntry] } }, null, 2)}\n`,
    );
    const before = readFileSync(target, 'utf8');

    // A journal recording an Edge registration that is no longer on disk — an
    // upgrade removed it, or a user deleted it by hand. The only Landfall thing
    // in the file now belongs to the CLI.
    const journal = new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' });
    journal.append({
      v: 1,
      changeId: 'gone',
      edgeVersion: '0.1.0',
      at: new Date().toISOString(),
      target,
      keyPath: ['hooks', 'PostToolUse'],
      shape: 'list',
      value: { command: 'landfall-edge', args: ['capture', '--landfall-marker=lf1:edge:gone'] },
      marker: 'lf1:edge:gone',
      sha256Before: null,
      phase: 'confirmed',
      sha256After: 'x',
    });

    const plan = planReversal(readJournalFile(sandbox.userJournal).records);
    expect(plan.files[0]!.action).toBe('left-in-place');

    const result = runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });
    expect(result.outcomes.find((o) => o.path === target)!.status).toBe('left-in-place');
    // ⚠️ AND THE EXIT CODE IS STILL 0. See us5-uninstall-report.spec.ts: a
    // left-in-place is the correct outcome, and an MDM that saw a failure here
    // would flag every machine that also runs the CLI.
    expect(result.exitCode).toBe(0);
    expect(readFileSync(target, 'utf8')).toBe(before);
  });
});

describe('Edge never writes into the CLI\'s own state', () => {
  it('journals to its own directory, not to the CLI\'s', () => {
    // `contracts/minimum-tier-mcp.md`: the CLI's spool "assumes a single owner
    // per file and takes no cross-process lock", so two writers in one directory
    // is a bug rather than a style question.
    const target = sandbox.writeHome('.claude/settings.json', '{}\n');
    new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' }).writeRegistration({
      target,
      ...EDGE_HOOK,
    });
    expect(sandbox.userJournal).toContain('Landfall/edge-changes.jsonl');
    expect(sandbox.userJournal).not.toContain('.landfall');
  });
});
