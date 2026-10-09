// state-dir-separation.spec.ts — Landfall Edge T030.
//
// ASSERTED, NOT INSPECTED (`contracts/minimum-tier-mcp.md`, research.md R6's
// open risks). Edge and the `landfall` CLI coexist on the same machine by
// design — FR-032 keeps the CLI as the unmodified Minimum tier — and the CLI's
// spool is explicit that it *"assumes a single owner per file and takes no
// cross-process lock"* (`internal/spool/spool.go`, "the drain loop assumes a
// single owner per file"). Two writers in one directory is therefore not a
// tidiness question; it is a corruption bug that only shows up when both tools
// happen to be running — which, since Edge starts at LOGIN and the CLI starts
// with an agent session, is the normal case rather than the rare one.
//
// The check runs on BOTH sides: Edge's own derivation from its source, and the
// CLI's derivation read out of the shipped Go at pin `6d8c3ba`. Comparing Edge
// against a path this test hard-codes would prove only that this test agrees
// with itself.
import { readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

import { CLI_SUBMODULE_PATH, assertCliSubmoduleReady } from './setup/require-cli-submodule';
import { edgeStateDir, socketPathFor, socketRunDir } from '../src/daemon/ipc/socket-path';
import { mirrorDbPath } from '../src/daemon/mirror/store';
import { lockPathFor } from '../src/daemon/single-instance';

/** The CLI's own state directory, READ OUT OF ITS SOURCE rather than assumed.
 * `internal/spool/spool.go`'s `stateDir()` is the definition; if the CLI ever
 * moves it, this test starts failing instead of silently comparing Edge against
 * a path that no longer exists. */
function cliStateDirLeafFromSource(): string {
  const source = readFileSync(join(CLI_SUBMODULE_PATH, 'internal', 'spool', 'spool.go'), 'utf8');
  const match = /filepath\.Join\(base,\s*"([^"]+)"\)/.exec(source);
  if (!match) throw new Error('could not read the CLI state-dir leaf from spool.go');
  return match[1];
}

describe('Edge and the CLI never write into each other state directories', () => {
  beforeAll(() => {
    // Against an EMPTY submodule directory every assertion below would pass
    // vacuously — the exact failure T008 exists to prevent.
    assertCliSubmoduleReady();
  });

  it('reads the CLI leaf from its shipped source, and it is `landfall`', () => {
    expect(cliStateDirLeafFromSource()).toBe('landfall');
  });

  it('gives Edge a DIFFERENT leaf under the same XDG root', () => {
    const cliLeaf = cliStateDirLeafFromSource();
    const edge = edgeStateDir({ XDG_STATE_HOME: '/state' }, '/home/u');
    expect(edge).toBe('/state/landfall-edge');
    expect(edge).not.toBe(join('/state', cliLeaf));
  });

  it('is a DIRECTORY boundary, not a string prefix — `landfall-edge` is not inside `landfall`', () => {
    // The subtle one. `landfall-edge`.startsWith(`landfall`) is true, so a
    // naive prefix check would either wrongly report a collision or, worse,
    // wrongly report containment. Containment is about path SEGMENTS.
    const cli = join('/state', cliStateDirLeafFromSource());
    const edge = edgeStateDir({ XDG_STATE_HOME: '/state' }, '/home/u');
    const isInside = (child: string, parent: string): boolean =>
      resolve(child) === resolve(parent) || resolve(child).startsWith(resolve(parent) + sep);
    expect(isInside(edge, cli)).toBe(false);
    expect(isInside(cli, edge)).toBe(false);
  });

  it('holds for the HOME fallback too, not just the XDG_STATE_HOME branch', () => {
    // Both tools fall back to `~/.local/state/...` when XDG_STATE_HOME is
    // unset, which on macOS — the only FR-047 target — is the DEFAULT path, not
    // an edge case.
    const edge = edgeStateDir({}, '/home/u');
    expect(edge).toBe('/home/u/.local/state/landfall-edge');
    expect(edge).not.toBe(`/home/u/.local/state/${cliStateDirLeafFromSource()}`);
  });

  it('keeps every Edge artifact — socket, lock and mirror — under the Edge leaf', () => {
    // One escaped path is enough to put a second writer in the CLI's spool
    // directory, so this enumerates all three rather than spot-checking one.
    const stateDir = edgeStateDir({ XDG_STATE_HOME: '/state' }, '/home/u');
    const artifacts = [
      socketPathFor('abc0123456789def', stateDir),
      socketRunDir(stateDir),
      lockPathFor('abc0123456789def', stateDir),
      mirrorDbPath('abc0123456789def', stateDir),
    ];
    for (const path of artifacts) {
      expect(path.startsWith(`${stateDir}${sep}`)).toBe(true);
      expect(path).not.toContain(`${sep}landfall${sep}`);
    }
  });

  it('does not use XDG_RUNTIME_DIR, which is where the CLI puts its sockets', () => {
    // The CLI's `runtimeDir` prefers `$XDG_RUNTIME_DIR/landfall`. Edge does not
    // read that variable at all — a shared runtime root would collide on
    // exactly the directory whose 0700 mode is the whole access-control story.
    const source = readFileSync(
      join(__dirname, '..', 'src', 'daemon', 'ipc', 'socket-path.ts'),
      'utf8',
    );
    // It is NAMED in the header (explaining why it is not used) and never read.
    expect(source).not.toMatch(/env\.XDG_RUNTIME_DIR|getenv\(['"]XDG_RUNTIME_DIR/);
  });

  it('and the CLI, for its part, writes nothing under `landfall-edge`', () => {
    // The other direction. A grep over the shipped Go: if a future CLI release
    // starts writing here, this fails on the submodule bump rather than in
    // production.
    const files = ['internal/spool/spool.go', 'internal/hooks/socket.go'];
    for (const file of files) {
      const source = readFileSync(join(CLI_SUBMODULE_PATH, file), 'utf8');
      expect(source).not.toContain('landfall-edge');
    }
  });
});
