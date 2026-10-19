// lock.ts — a PID-lockfile concurrency guard for the local investigation harness
// (feature 120, T001). A real live run of feature 119 showed two concurrent harness
// invocations silently starving one shared local Ollama instance (one investigation
// that took 381s alone exceeded a 600s budget running concurrently with a second
// invocation) — this makes that refuse loudly and immediately instead.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const LOCK_PATH = join(__dirname, '.runs', '.lock');

// Same pattern as `slugPattern` in @landfall/contracts (the harness does not import contracts):
// a slug is `[a-z0-9-]`, so it is safe inside a file name.
const ORG_SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/;

/** The lock one collab-harness run takes on an ORGANIZATION when its roster has a
 * persona (collab/index.ts): the persona plays flip an org-wide setting, so a second
 * run on the same org would get spurious 409s. One file per org, so runs on different
 * orgs never wait for each other. */
export function orgLockPath(orgSlug: string): string {
  if (!ORG_SLUG.test(orgSlug)) throw new Error(`"${orgSlug}" is not a valid organization slug, so there is no lock file for it`);
  return join(__dirname, '.runs', 'collab', `.lock-${orgSlug}`);
}

export interface LockInfo {
  pid: number;
  startedAt: string;
}

/** True if a process with this pid is currently alive. `process.kill(pid, 0)` sends no
 * signal — it only checks existence/permission — and throws ESRCH if the pid is dead. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH' && (err as NodeJS.ErrnoException).code !== undefined
      ? true // some other error (e.g. EPERM — a live process we don't own) — treat as alive, don't clobber it
      : false;
  }
}

/** True if `holderPid` is the process named by LANDFALL_HARNESS_LOCK_PARENT and is still alive. */
function isHeldByParent(holderPid: number): boolean {
  const parent = Number(process.env.LANDFALL_HARNESS_LOCK_PARENT);
  return Number.isInteger(parent) && parent > 0 && parent === holderPid && isAlive(parent);
}

/**
 * Take the PID lock at `path` or throw with a clear, specific reason (FR-001). A stale
 * lock (its owning PID is no longer alive) is reclaimed rather than blocking forever
 * (FR-002): a crashed prior run must never require manual cleanup. `refusal` words the
 * error for the caller's own lock.
 *
 * The LANDFALL_HARNESS_LOCK_PARENT hand-off applies to the model lock (`acquireLock`)
 * only: it names the incident loop, which holds that one for its whole run.
 */
export function acquirePidLock(path: string, refusal?: (holder: LockInfo) => string): void {
  mkdirSync(dirname(path), { recursive: true });

  if (existsSync(path)) {
    let existing: LockInfo | null = null;
    try {
      existing = JSON.parse(readFileSync(path, 'utf8')) as LockInfo;
    } catch {
      existing = null; // an unreadable/corrupt lock file is treated as stale, not fatal
    }
    // The incident loop (loop/index.ts) holds the model lock for its whole run and starts
    // child harnesses that would otherwise refuse it. It names itself in
    // LANDFALL_HARNESS_LOCK_PARENT; a child whose parent really holds the lock runs under
    // it. releaseLock() already leaves a lock the child does not own, so nothing else changes.
    if (path === LOCK_PATH && existing && isHeldByParent(existing.pid)) return;
    if (existing && isAlive(existing.pid)) {
      throw new Error(
        refusal
          ? refusal(existing)
          : `another process is already holding ${path} (pid ${existing.pid}, started ${existing.startedAt}); wait for it to finish, or if you are sure it is dead, remove the file manually.`,
      );
    }
    // Stale (dead PID, or unreadable): reclaim silently (FR-002).
  }

  const info: LockInfo = { pid: process.pid, startedAt: new Date().toISOString() };
  writeFileSync(path, JSON.stringify(info, null, 2), 'utf8');
}

/** Release the lock at `path`, but only if it is still this process's own (never clobber
 * a lock a different, later process legitimately holds because of a race this process lost). */
export function releasePidLock(path: string): void {
  if (!existsSync(path)) return;
  try {
    const existing = JSON.parse(readFileSync(path, 'utf8')) as LockInfo;
    if (existing.pid === process.pid) unlinkSync(path);
  } catch {
    /* corrupt or unreadable: leave it for the next acquire's stale check */
  }
}

/** The model lock (one local Ollama inference at a time). It takes no parameters on
 * purpose: callers register `releaseLock` straight on `process.on('exit', ...)`, which
 * hands its listener the exit code as the first argument. */
export function acquireLock(): void {
  acquirePidLock(
    LOCK_PATH,
    (existing) =>
      `another local-harness invocation is already running (pid ${existing.pid}, started ${existing.startedAt}) — ` +
      `a local Ollama instance serves one inference at a time, so a second concurrent run would starve both ` +
      `(feature 120, FR-001; observed live in feature 119's own T038). Wait for it to finish, or if you're sure ` +
      `it's dead, remove ${LOCK_PATH} manually.`,
  );
}

export function releaseLock(): void {
  releasePidLock(LOCK_PATH);
}

export { LOCK_PATH };
