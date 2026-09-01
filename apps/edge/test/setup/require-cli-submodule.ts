// T008 — `external/landfall-cli` is a git SUBMODULE, and an uninitialized
// submodule is a directory that EXISTS and is EMPTY.
//
// `git submodule status external/landfall-cli` prints a leading `-` in that
// state (quickstart.md §0, CLAUDE.md). It is the common state in a throwaway
// worktree or a fresh clone that skipped `git submodule update --init`, and it
// is dangerous here for one specific reason: every Minimum-tier coexistence
// assertion this feature makes is a statement ABOUT the CLI's shipped
// behaviour. A test that globs an empty directory and finds nothing to
// contradict it passes VACUOUSLY — it reports green while having checked
// nothing at all.
//
// So the precondition is enforced, not documented: `assertCliSubmoduleReady()`
// throws a named, actionable error naming the exact command to run.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** Repo root, derived from this file's location rather than from `cwd`. */
export const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');

/** The submodule's working-tree path. */
export const CLI_SUBMODULE_PATH = resolve(REPO_ROOT, 'external', 'landfall-cli');

/**
 * The pin every Minimum-tier claim in this feature is anchored to.
 * `contracts/minimum-tier-mcp.md` enumerates the tool surface "at pin
 * 6d8c3ba"; `research.md` R6 records the hook vocabulary at the same pin. A
 * fixture diffed against a DIFFERENT commit is not the regression check it
 * claims to be, so the pin is asserted alongside the presence check.
 */
export const CLI_PINNED_COMMIT = '6d8c3ba66d5b96c0c6f0d0f0866ac94f8c9d6e8c';

/** A file that only exists when the submodule is genuinely checked out. */
const SENTINEL = resolve(CLI_SUBMODULE_PATH, 'internal', 'tools', 'tools.go');

export class CliSubmoduleNotInitializedError extends Error {
  constructor(detail: string) {
    super(
      `external/landfall-cli is not usable: ${detail}\n\n` +
        'Run:  git submodule update --init external/landfall-cli\n\n' +
        'Why this is fatal rather than a skip: every Minimum-tier coexistence ' +
        'assertion is a claim about the shipped CLI. Against an empty directory ' +
        'those assertions pass without checking anything (T008).',
    );
    this.name = 'CliSubmoduleNotInitializedError';
  }
}

/**
 * Throws unless `external/landfall-cli` is checked out. Returns nothing on
 * success — the point is the throw, and a boolean would invite a caller to
 * ignore it.
 */
export function assertCliSubmoduleReady(): void {
  if (!existsSync(CLI_SUBMODULE_PATH)) {
    throw new CliSubmoduleNotInitializedError('the directory does not exist');
  }
  if (readdirSync(CLI_SUBMODULE_PATH).length === 0) {
    throw new CliSubmoduleNotInitializedError(
      'the directory exists but is EMPTY — the submodule was never initialized',
    );
  }
  if (!existsSync(SENTINEL)) {
    throw new CliSubmoduleNotInitializedError(
      'internal/tools/tools.go is missing — the checkout is partial or points at an unexpected tree',
    );
  }
}

/** The submodule's currently checked-out commit, or `null` if git cannot say. */
export function currentCliSubmoduleCommit(): string | null {
  try {
    return execFileSync('git', ['-C', CLI_SUBMODULE_PATH, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
  } catch {
    return null;
  }
}

/**
 * Throws unless the submodule is checked out AT the pin the fixtures were read
 * from. Separate from `assertCliSubmoduleReady` because "the code is here" and
 * "the code is the version we measured" are different failures with different
 * fixes, and a test that conflates them reports the wrong one.
 */
export function assertCliSubmoduleAtPin(): void {
  assertCliSubmoduleReady();
  const head = currentCliSubmoduleCommit();
  if (head !== CLI_PINNED_COMMIT) {
    throw new Error(
      `external/landfall-cli is checked out at ${head ?? '<unknown>'}, but this feature's ` +
        `Minimum-tier fixtures were read from ${CLI_PINNED_COMMIT}.\n` +
        'Run:  git submodule update --init external/landfall-cli\n' +
        'If the pin moved deliberately, re-derive apps/edge/test/fixtures/' +
        'minimum-tier-tool-surface.json from the new tree and say so in the fixture (T009).',
    );
  }
}
