// single-instance.spec.ts — Landfall Edge T022.
//
// The lock is not hygiene. `contracts/panel-daemon-ipc.md` DROPS the `<pid>`
// component and the union read from `EDGE_AGENT_INTEGRATION.md` §6.1.1's socket
// model, and it is allowed to do that only because Edge runs one daemon per
// workspace. The contract says so in its own words: *"Assert the invariant (a
// single-instance lock at daemon start) rather than assume it."* Two daemons on
// one workspace would be two writers to one SQLite mirror and two sockets each
// clobbering the other's file.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DaemonAlreadyRunningError,
  acquireInstanceLock,
  lockPathFor,
} from '../src/daemon/single-instance';

describe('the one-daemon-per-workspace lock', () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-lock-');
    path = join(dir, 'run', 'workspace.pid');
    // The daemon creates run/ when it takes the lock. The stale-lock cases
    // below write the file FIRST, so they need the directory already there.
    mkdirSync(join(dir, 'run'), { recursive: true, mode: 0o700 });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('grants the lock and records the owning pid', () => {
    const lock = acquireInstanceLock(path, 4242);
    expect(readFileSync(path, 'utf8').trim()).toBe('4242');
    lock.release();
  });

  it('REFUSES a second acquisition while the owner is alive', () => {
    // `process.pid` is alive by definition, which is the strongest available
    // liveness fixture.
    const first = acquireInstanceLock(path, process.pid);
    expect(() => acquireInstanceLock(path, process.pid + 1)).toThrow(DaemonAlreadyRunningError);
    first.release();
  });

  it('names the invariant in the refusal, so the reason is findable', () => {
    const first = acquireInstanceLock(path, process.pid);
    try {
      acquireInstanceLock(path, process.pid + 1);
      throw new Error('expected a refusal');
    } catch (error) {
      expect((error as Error).message).toContain('One daemon per workspace');
      expect((error as Error).message).toContain('panel-daemon-ipc.md');
    } finally {
      first.release();
    }
  });

  it('takes over a lock whose owner is GONE — a corpse must not wedge a workspace', () => {
    // A daemon killed with SIGKILL leaves its lock file behind. Without a
    // liveness probe, that workspace is unusable until somebody deletes a file
    // they do not know exists.
    const deadPid = 999_999_999; // Above the pid_max any macOS/Linux kernel uses.
    writeFileSync(path, `${deadPid}\n`, { mode: 0o600 });
    const lock = acquireInstanceLock(path, process.pid);
    expect(readFileSync(path, 'utf8').trim()).toBe(String(process.pid));
    lock.release();
  });

  it('takes over a garbage lock file rather than refusing forever', () => {
    // A truncated or half-written lock is indistinguishable from a corpse, and
    // both must be recoverable without human intervention.
    for (const junk of ['', '   ', 'not-a-pid', '-1', '0']) {
      writeFileSync(path, junk, { mode: 0o600 });
      const lock = acquireInstanceLock(path, process.pid);
      expect(readFileSync(path, 'utf8').trim()).toBe(String(process.pid));
      lock.release();
    }
  });

  it('release() removes only a lock we still own', () => {
    // A daemon killed, restarted by launchd, and now finally exiting must not
    // delete the NEW daemon's lock on its way out.
    const stale = acquireInstanceLock(path, process.pid);
    writeFileSync(path, `${process.pid + 1}\n`);
    stale.release();
    expect(readFileSync(path, 'utf8').trim()).toBe(String(process.pid + 1));
  });

  it('release() is idempotent', () => {
    const lock = acquireInstanceLock(path, process.pid);
    lock.release();
    expect(() => lock.release()).not.toThrow();
  });

  it('puts the lock beside the socket, in the same 0700 run directory', () => {
    // Same directory, same mode, same lifetime — so the two things that
    // together define "this workspace has a daemon" cannot get separated.
    expect(lockPathFor('abc0123456789def', '/state')).toBe('/state/run/abc0123456789def.pid');
  });
});
