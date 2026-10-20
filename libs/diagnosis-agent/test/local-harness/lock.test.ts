// lock.test.ts — node:test coverage for the concurrency guard (feature 120, T003).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, acquirePidLock, orgLockPath, releaseLock, releasePidLock, LOCK_PATH } from '../../local-harness/lock';

function cleanLock(): void {
  try {
    rmSync(LOCK_PATH, { force: true });
  } catch {
    /* ignore */
  }
}

test('acquireLock: succeeds when no lock exists', () => {
  cleanLock();
  assert.doesNotThrow(() => acquireLock());
  assert.equal(existsSync(LOCK_PATH), true);
  cleanLock();
});

test('acquireLock: refuses when a live PID holds the lock', () => {
  cleanLock();
  mkdirSync(join(LOCK_PATH, '..'), { recursive: true });
  // This test process's own PID is, by definition, alive.
  writeFileSync(LOCK_PATH, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  assert.throws(() => acquireLock(), /another local-harness invocation is already running/);
  assert.match((() => {
    try {
      acquireLock();
      return '';
    } catch (e) {
      return String(e);
    }
  })(), new RegExp(String(process.pid)));
  cleanLock();
});

test('acquireLock: reclaims a stale lock (dead PID)', () => {
  cleanLock();
  mkdirSync(join(LOCK_PATH, '..'), { recursive: true });
  // PID 999999 is extremely unlikely to be a live process on any test machine.
  writeFileSync(LOCK_PATH, JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }));
  assert.doesNotThrow(() => acquireLock());
  cleanLock();
});

test('acquireLock: reclaims an unreadable/corrupt lock file', () => {
  cleanLock();
  mkdirSync(join(LOCK_PATH, '..'), { recursive: true });
  writeFileSync(LOCK_PATH, 'not json');
  assert.doesNotThrow(() => acquireLock());
  cleanLock();
});

test('releaseLock: removes a lock this process owns', () => {
  cleanLock();
  acquireLock();
  assert.equal(existsSync(LOCK_PATH), true);
  releaseLock();
  assert.equal(existsSync(LOCK_PATH), false);
});

test('releaseLock: does NOT remove a lock owned by a different (live) pid', () => {
  cleanLock();
  mkdirSync(join(LOCK_PATH, '..'), { recursive: true });
  // Simulate a lock some other real process holds — use pid 1 (init/launchd, always
  // alive on any Unix system) so this is a genuine "different, live owner" case.
  writeFileSync(LOCK_PATH, JSON.stringify({ pid: 1, startedAt: new Date().toISOString() }));
  releaseLock();
  assert.equal(existsSync(LOCK_PATH), true, 'releaseLock must not clobber a lock it does not own');
  cleanLock();
});

// The incident loop holds the lock for its whole run and names itself in
// LANDFALL_HARNESS_LOCK_PARENT so the child harnesses it starts run under that lock.
// pid 1 stands in for the live parent: always alive, never this process.
test('acquireLock: a child runs under a lock whose holder is the pid in LANDFALL_HARNESS_LOCK_PARENT', () => {
  cleanLock();
  mkdirSync(join(LOCK_PATH, '..'), { recursive: true });
  const held = JSON.stringify({ pid: 1, startedAt: '2026-10-19T10:00:00.000Z' });
  writeFileSync(LOCK_PATH, held);
  process.env.LANDFALL_HARNESS_LOCK_PARENT = '1';
  try {
    assert.doesNotThrow(() => acquireLock());
    assert.equal(JSON.parse(readFileSync(LOCK_PATH, 'utf8')).pid, 1, 'the parent still holds it; the child did not take it over');
    releaseLock();
    assert.equal(existsSync(LOCK_PATH), true, 'a child leaving must not release its parent\'s lock');
  } finally {
    delete process.env.LANDFALL_HARNESS_LOCK_PARENT;
    cleanLock();
  }
});

test('acquireLock: naming a parent does not excuse a lock held by someone else', () => {
  cleanLock();
  mkdirSync(join(LOCK_PATH, '..'), { recursive: true });
  writeFileSync(LOCK_PATH, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  process.env.LANDFALL_HARNESS_LOCK_PARENT = '1';
  try {
    assert.throws(() => acquireLock(), /another local-harness invocation is already running/);
  } finally {
    delete process.env.LANDFALL_HARNESS_LOCK_PARENT;
    cleanLock();
  }
});

test('acquireLock: a parent pid that is gone holds nothing, so its stale lock is reclaimed as before', () => {
  cleanLock();
  mkdirSync(join(LOCK_PATH, '..'), { recursive: true });
  writeFileSync(LOCK_PATH, JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }));
  process.env.LANDFALL_HARNESS_LOCK_PARENT = '999999';
  try {
    assert.doesNotThrow(() => acquireLock());
    assert.equal(JSON.parse(readFileSync(LOCK_PATH, 'utf8')).pid, process.pid);
  } finally {
    delete process.env.LANDFALL_HARNESS_LOCK_PARENT;
    cleanLock();
  }
});

// ── the path variant: the per-organization lock collab/index.ts takes ───────
// These never touch LOCK_PATH, so they are safe to run while a loop holds the model lock.

function scratchLock(): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'lf-lock-'));
  return { dir, path: join(dir, 'collab', '.lock-some-org') };
}

test('orgLockPath: one file per organization under .runs/collab, and anything that is not a slug is refused', () => {
  assert.match(orgLockPath('loop-smoke'), /\.runs[\\/]collab[\\/]\.lock-loop-smoke$/);
  assert.notEqual(orgLockPath('loop-smoke'), orgLockPath('collab-harness'));
  assert.notEqual(orgLockPath('loop-smoke'), LOCK_PATH, 'an org lock is never the model lock');
  for (const bad of ['', 'a', '../x', 'Loop-Smoke', 'a/b']) assert.throws(() => orgLockPath(bad), /not a valid organization slug/);
});

test('acquirePidLock: takes a lock at its own path (creating the directory) and releasePidLock removes it', () => {
  const { dir, path } = scratchLock();
  try {
    acquirePidLock(path);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).pid, process.pid);
    releasePidLock(path);
    assert.equal(existsSync(path), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('acquirePidLock: refuses while a live pid holds the path, in the caller\'s words when it gives them', () => {
  const { dir, path } = scratchLock();
  try {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, JSON.stringify({ pid: process.pid, startedAt: '2026-10-19T10:00:00.000Z' }));
    assert.throws(() => acquirePidLock(path), (err: Error) => err.message.includes(`holding ${path}`) && err.message.includes(`pid ${process.pid}`));
    assert.throws(() => acquirePidLock(path, (h) => `org busy: pid ${h.pid} since ${h.startedAt}`), /org busy: pid \d+ since 2026-10-19T10:00:00.000Z/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('acquirePidLock: reclaims a stale or corrupt lock at its path, as the model lock does', () => {
  const { dir, path } = scratchLock();
  try {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }));
    assert.doesNotThrow(() => acquirePidLock(path));
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).pid, process.pid);
    writeFileSync(path, 'not json');
    assert.doesNotThrow(() => acquirePidLock(path));
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).pid, process.pid);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('releasePidLock: leaves a lock a different live pid holds', () => {
  const { dir, path } = scratchLock();
  try {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, JSON.stringify({ pid: 1, startedAt: new Date().toISOString() }));
    releasePidLock(path);
    assert.equal(existsSync(path), true);
    releasePidLock(join(dir, 'never-existed')); // nothing there: no error
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('acquirePidLock: the loop\'s LANDFALL_HARNESS_LOCK_PARENT hand-off excuses the model lock only, never another path', () => {
  const { dir, path } = scratchLock();
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify({ pid: 1, startedAt: new Date().toISOString() }));
  process.env.LANDFALL_HARNESS_LOCK_PARENT = '1';
  try {
    assert.throws(() => acquirePidLock(path), /already holding/);
  } finally {
    delete process.env.LANDFALL_HARNESS_LOCK_PARENT;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('acquireLock and releaseLock still take no argument, so process.on(\'exit\', releaseLock) cannot hand them an exit code as a path', () => {
  assert.equal(acquireLock.length, 0);
  assert.equal(releaseLock.length, 0);
});
