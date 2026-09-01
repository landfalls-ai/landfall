// socket-path.spec.ts — Landfall Edge T024.
//
// The one property this file exists for: AN OVER-LENGTH SOCKET PATH SURFACES AS
// A REAL, NAMED ERROR AND NEVER AS "the daemon is not running".
//
// That distinction is the whole task. `specs/20260822-golang-cli-rewrite/
// contracts/socket-ipc.md:38-46` records what happens without it: the default
// macOS `$TMPDIR` (`/var/folders/<30-char id>/T/`) produced ~112-byte paths,
// over the 104-byte `sun_path` cap, and **14 of the Node suite's 358 tests
// failed** — with `EINVAL`, which no `EADDRINUSE` retry loop catches and which
// every diagnostic in the system reads as "nothing is listening". Somebody spent
// real time looking for a crashed process that was never started.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  SUN_PATH_MAX_BYTES,
  SocketPathTooLongError,
  assertSocketPathFits,
  edgeStateDir,
  socketPathByteLength,
  socketPathFits,
  socketPathFor,
  socketRunDir,
  workspaceKey,
} from '../src/daemon/ipc/socket-path';

describe('the sun_path length check', () => {
  it('enforces macOS 104 bytes, not Linux 108', () => {
    // FR-047 makes macOS the only v1 target, and the smaller cap is the safe
    // one to enforce on both platforms.
    expect(SUN_PATH_MAX_BYTES).toBe(104);
  });

  it('leaves room for the NUL terminator', () => {
    // `< MAX`, not `<= MAX`. An off-by-one here is a path that passes the check
    // and fails the bind, which is exactly the failure this file prevents.
    expect(socketPathFits('a'.repeat(SUN_PATH_MAX_BYTES - 1))).toBe(true);
    expect(socketPathFits('a'.repeat(SUN_PATH_MAX_BYTES))).toBe(false);
  });

  it('counts BYTES, not characters', () => {
    // A home directory with non-ASCII characters is longer in bytes than in
    // characters, and the kernel counts bytes.
    const path = 'é'.repeat(60);
    expect(path.length).toBe(60);
    expect(socketPathByteLength(path)).toBe(120);
    expect(socketPathFits(path)).toBe(false);
  });

  it('throws a NAMED error that says what is wrong and what to do', () => {
    const long = `/${'a'.repeat(200)}.sock`;
    let thrown: unknown;
    try {
      assertSocketPathFits(long);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SocketPathTooLongError);
    const message = (thrown as Error).message;
    // Names the limit, the actual length, and — the part that matters — that
    // this is CONFIGURATION and not a crashed daemon.
    expect(message).toContain(String(SUN_PATH_MAX_BYTES));
    expect(message).toContain('not a crashed daemon');
    expect(message).toContain('XDG_STATE_HOME');
  });

  it('is NOT a degradation to "daemon not running"', () => {
    // Stated as a test because the failure mode is a well-intentioned
    // `try { … } catch { return undefined }` somebody adds later. A returned
    // `undefined` here reads to the panel as "no daemon", which is the exact
    // misdiagnosis this cost the project once already.
    expect(() => socketPathFor('k'.repeat(16), `/${'x'.repeat(120)}`)).toThrow(
      SocketPathTooLongError,
    );
  });

  it('checks at CONSTRUCTION, before any listen()', () => {
    // `socketPathFor` throws rather than returning a doomed path, so there is
    // no window in which a caller holds one and has not checked it.
    const dir = mkdtempSync(join(tmpdir(), 'edge-sock-'));
    try {
      expect(() => socketPathFor('abc0123456789def', dir)).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the two deliberate narrowings from EDGE_AGENT_INTEGRATION.md 6.1.1', () => {
  it('roots under the EDGE-OWNED state dir, never XDG_RUNTIME_DIR and never the CLI directory', () => {
    // The CLI's spool "assumes a single owner per file and takes no
    // cross-process lock", so two writers in one directory is a bug.
    expect(edgeStateDir({ XDG_STATE_HOME: '/state' }, '/home/u')).toBe('/state/landfall-edge');
    expect(edgeStateDir({}, '/home/u')).toBe('/home/u/.local/state/landfall-edge');
    for (const dir of [edgeStateDir({ XDG_STATE_HOME: '/state' }, '/h'), edgeStateDir({}, '/h')]) {
      expect(dir).toContain('landfall-edge');
      expect(dir).not.toContain('XDG_RUNTIME_DIR');
      // `.landfall` (no `-edge`) is the CLI's own directory name.
      expect(dir.endsWith('/.landfall')).toBe(false);
    }
  });

  it('has NO <pid> component — one daemon per workspace, so nothing to union', () => {
    // The narrowing is only sound while the single-instance lock holds, which
    // `single-instance.spec.ts` asserts. If a `<pid>` ever reappears here, the
    // union read has to come back with it.
    const path = socketPathFor('abc0123456789def', '/state');
    expect(path).toBe('/state/run/abc0123456789def.sock');
    expect(path).not.toContain(String(process.pid));
  });

  it('reuses 6.1.1 hash derivation unchanged: sha256(realpath(cwd))[0..16]', () => {
    const key = workspaceKey(process.cwd());
    expect(key).toHaveLength(16);
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    // Stable across calls — a key that moved would give one workspace two
    // daemons and two mirrors of the same incident.
    expect(workspaceKey(process.cwd())).toBe(key);
  });

  it('resolves symlinks, so one workspace reached two ways is ONE workspace', () => {
    // `realpath`, not the raw path. Two paths differing only by a symlink are
    // the same repository, and hashing the unresolved form would split it.
    const real = realpathSync(process.cwd());
    expect(workspaceKey(process.cwd())).toBe(workspaceKey(real));
  });

  it('falls back to the absolute path rather than throwing on an unresolvable cwd', () => {
    // A stable-but-unresolved key is worse than a resolved one and far better
    // than no daemon at all.
    expect(() => workspaceKey('/definitely/does/not/exist/anywhere')).not.toThrow();
    expect(workspaceKey('/definitely/does/not/exist/anywhere')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('puts the socket in a run/ subdirectory the daemon can chmod 0700', () => {
    expect(socketRunDir('/state')).toBe('/state/run');
  });
});
