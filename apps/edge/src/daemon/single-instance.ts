// single-instance.ts — the one-daemon-per-workspace lock (Landfall Edge T022).
//
// ⚠️ THIS IS AN INVARIANT SOMETHING ELSE DEPENDS ON, NOT HYGIENE.
// `contracts/panel-daemon-ipc.md` narrows `EDGE_AGENT_INTEGRATION.md` §6.1.1's
// socket model by DROPPING the `<pid>` component and the union read, and it says
// exactly why that is allowed: §6.1.1 has one socket per `landfall serve`
// process because two agent windows on one repository are two processes with two
// cursors, whereas Edge is one launchd-supervised daemon per user session. That
// narrowing is only sound while the invariant holds. The contract's own words:
// *"Assert the invariant (a single-instance lock at daemon start) rather than
// assume it."* Two daemons on one workspace would mean two writers to one SQLite
// mirror and one socket file each stealing from the other.
//
// MECHANISM: an exclusive `open(O_CREAT|O_EXCL)` lock file holding the owner's
// pid, plus a liveness probe so a lock left behind by a killed daemon does not
// wedge the workspace forever. `flock(2)` would be the textbook answer and is
// not reachable: Node exposes no `flock`, and macOS ships no `flock(1)` — the
// same gap `.specify/autopilot/local-loop.sh` hit and solved with `shlock`.
//
// THE STALE-LOCK PROBE IS `kill(pid, 0)`, and its two failure directions are
// deliberately asymmetric:
//   - pid gone  -> the lock is a corpse; take it. A false "gone" is impossible:
//     the kernel does not report a live process as missing.
//   - pid alive -> refuse, ALWAYS. A pid can be recycled, so "alive" does not
//     prove it is our daemon — but refusing is the safe direction, and the
//     alternative (probing what the process IS) races with everything.
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { edgeStateDir, workspaceKey } from './ipc/socket-path';

export const LOCK_DIR_MODE = 0o700;
export const LOCK_FILE_MODE = 0o600;

/** Thrown when another daemon already owns this workspace. */
export class DaemonAlreadyRunningError extends Error {
  constructor(readonly lockPath: string, readonly ownerPid: number) {
    super(
      `Landfall Edge is already running for this workspace (pid ${ownerPid}). ` +
        `One daemon per workspace is an invariant the socket layout depends on — ` +
        `see contracts/panel-daemon-ipc.md. Lock: ${lockPath}`,
    );
    this.name = 'DaemonAlreadyRunningError';
  }
}

export function lockPathFor(
  key: string = workspaceKey(),
  stateDir: string = edgeStateDir(),
): string {
  return join(stateDir, 'run', `${key}.pid`);
}

/** Is a pid a live process this user can signal? */
function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    // Signal 0 performs the permission and existence checks without delivering
    // anything.
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means it exists and belongs to somebody else — still alive.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** A held lock. `release()` is idempotent. */
export interface InstanceLock {
  readonly path: string;
  release(): void;
}

/**
 * Acquire the workspace's daemon lock, or throw
 * {@link DaemonAlreadyRunningError}.
 *
 * Deliberately NOT "acquire or wait": a second daemon has nothing useful to do
 * once the first holds the workspace, and a queued second process that wakes up
 * when the first dies is a supervisor — which launchd already is.
 */
export function acquireInstanceLock(
  path: string = lockPathFor(),
  pid: number = process.pid,
): InstanceLock {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: LOCK_DIR_MODE });

  const take = (): number => {
    // `wx` is O_CREAT|O_EXCL — the atomic part. Two daemons racing here have
    // exactly one winner, decided by the filesystem rather than by a
    // read-then-write we would lose.
    const fd = openSync(path, 'wx', LOCK_FILE_MODE);
    try {
      writeSync(fd, `${pid}\n`);
    } finally {
      closeSync(fd);
    }
    return pid;
  };

  try {
    take();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;

    const owner = readOwnerPid(path);
    if (owner !== undefined && isAlive(owner)) {
      throw new DaemonAlreadyRunningError(path, owner);
    }
    // A corpse, or an unreadable/garbage lock file. Clear it and retry ONCE.
    // A retry loop here would be a spin against whoever is actually racing us;
    // one attempt plus a refusal is the honest outcome.
    rmSync(path, { force: true });
    try {
      take();
    } catch (retryError) {
      if ((retryError as NodeJS.ErrnoException).code === 'EEXIST') {
        const winner = readOwnerPid(path) ?? -1;
        throw new DaemonAlreadyRunningError(path, winner);
      }
      throw retryError;
    }
  }

  let released = false;
  return {
    path,
    release(): void {
      if (released) return;
      released = true;
      // Only remove a lock we still own. A daemon that was killed, restarted by
      // launchd, and is now exiting must not delete the NEW daemon's lock.
      if (readOwnerPid(path) === pid) rmSync(path, { force: true });
    },
  };
}

function readOwnerPid(path: string): number | undefined {
  try {
    const parsed = Number.parseInt(readFileSync(path, 'utf8').trim(), 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}
