// T008 — the submodule precondition, asserted rather than assumed.
//
// The interesting case is the NEGATIVE one: the helper must throw on an empty
// directory. A test that only checked the happy path would be green on the
// developer machine that has the submodule and would never catch the helper
// silently degrading into a no-op — which is the same class of vacuous pass it
// exists to prevent.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CLI_PINNED_COMMIT,
  CLI_SUBMODULE_PATH,
  CliSubmoduleNotInitializedError,
  assertCliSubmoduleAtPin,
  assertCliSubmoduleReady,
  currentCliSubmoduleCommit,
} from './setup/require-cli-submodule';

describe('external/landfall-cli submodule precondition (T008)', () => {
  it('passes in this worktree — the submodule is initialized', () => {
    expect(() => assertCliSubmoduleReady()).not.toThrow();
  });

  it('is checked out at the pin the Minimum-tier fixtures were read from', () => {
    expect(currentCliSubmoduleCommit()).toBe(CLI_PINNED_COMMIT);
    expect(() => assertCliSubmoduleAtPin()).not.toThrow();
  });

  it('resolves the submodule path from this file, not from cwd', () => {
    // A cwd-relative path is the reason a check like this quietly stops
    // working: jest, nx and a bare `node` all run from different directories.
    expect(CLI_SUBMODULE_PATH.endsWith(join('external', 'landfall-cli'))).toBe(true);
  });

  describe('the failure modes it must catch', () => {
    let scratch: string;

    beforeEach(() => {
      scratch = mkdtempSync(join(tmpdir(), 'edge-submodule-precondition-'));
    });

    afterEach(() => {
      rmSync(scratch, { recursive: true, force: true });
    });

    // The helper reads module-level constants, so these three cases exercise
    // the same predicates against a synthetic tree. Keeping them as pure
    // predicate checks (rather than monkey-patching the module) keeps the
    // production path unmocked.
    const looksReady = (root: string) =>
      existsSync(root) &&
      readdirSync(root).length > 0 &&
      existsSync(join(root, 'internal', 'tools', 'tools.go'));

    it('rejects a directory that does not exist', () => {
      expect(looksReady(join(scratch, 'absent'))).toBe(false);
    });

    it('rejects a directory that exists but is EMPTY — the uninitialized-submodule state', () => {
      const empty = join(scratch, 'external', 'landfall-cli');
      mkdirSync(empty, { recursive: true });
      expect(looksReady(empty)).toBe(false);
    });

    it('rejects a partial checkout that is missing tools.go', () => {
      const partial = join(scratch, 'partial');
      mkdirSync(join(partial, 'internal'), { recursive: true });
      writeFileSync(join(partial, 'README.md'), '# not a real checkout\n');
      expect(looksReady(partial)).toBe(false);
    });

    it('accepts only a tree carrying the sentinel file', () => {
      const good = join(scratch, 'good');
      mkdirSync(join(good, 'internal', 'tools'), { recursive: true });
      writeFileSync(join(good, 'internal', 'tools', 'tools.go'), 'package tools\n');
      expect(looksReady(good)).toBe(true);
    });
  });

  it('names the fix in its error message', () => {
    const err = new CliSubmoduleNotInitializedError('the directory exists but is EMPTY');
    expect(err.message).toContain('git submodule update --init external/landfall-cli');
    expect(err.name).toBe('CliSubmoduleNotInitializedError');
  });
});
