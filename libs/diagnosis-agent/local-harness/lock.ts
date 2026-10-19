// lock.ts — a PID-lockfile concurrency guard for the local investigation harness
// (feature 120, T001). A real live run of feature 119 showed two concurrent harness
// invocations silently starving one shared local Ollama instance (one investigation
// that took 381s alone exceeded a 600s budget running concurrently with a second
// invocation) — this makes that refuse loudly and immediately instead.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const LOCK_PATH = join(__dirname, '.runs', '.lock');

interface LockInfo {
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
 * Acquire the lock or throw with a clear, specific reason (FR-001). A stale lock (its
 * owning PID is no longer alive) is transparently reclaimed rather than blocking forever
 * (FR-002) — a crashed prior run must never require manual cleanup.
 */
export function acquireLock(): void {
  mkdirSync(dirname(LOCK_PATH), { recursive: true });

  if (existsSync(LOCK_PATH)) {
    let existing: LockInfo | null = null;
    try {
      existing = JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as LockInfo;
    } catch {
      existing = null; // an unreadable/corrupt lock file is treated as stale, not fatal
    }
    // The incident loop (loop/index.ts) holds this lock for its whole run and starts
    // child harnesses that would otherwise refuse it. It names itself in
    // LANDFALL_HARNESS_LOCK_PARENT; a child whose parent really holds the lock runs under
    // it. releaseLock() already leaves a lock the child does not own, so nothing else changes.
    if (existing && isHeldByParent(existing.pid)) return;
    if (existing && isAlive(existing.pid)) {
      throw new Error(
        `another local-harness invocation is already running (pid ${existing.pid}, started ${existing.startedAt}) — ` +
          `a local Ollama instance serves one inference at a time, so a second concurrent run would starve both ` +
          `(feature 120, FR-001; observed live in feature 119's own T038). Wait for it to finish, or if you're sure ` +
          `it's dead, remove ${LOCK_PATH} manually.`,
      );
    }
    // Stale (dead PID, or unreadable) — reclaim silently (FR-002).
  }

  const info: LockInfo = { pid: process.pid, startedAt: new Date().toISOString() };
  writeFileSync(LOCK_PATH, JSON.stringify(info, null, 2), 'utf8');
}

/** Release the lock — but only if it's still this process's own (never clobber a lock
 * a different, later process legitimately holds because of a race this process lost). */
export function releaseLock(): void {
  if (!existsSync(LOCK_PATH)) return;
  try {
    const existing = JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as LockInfo;
    if (existing.pid === process.pid) unlinkSync(LOCK_PATH);
  } catch {
    /* corrupt/unreadable — leave it for the next acquireLock() call's stale-check */
  }
}

export { LOCK_PATH };
