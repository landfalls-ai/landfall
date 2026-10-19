// lock.test.ts — node:test coverage for the concurrency guard (feature 120, T003).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { acquireLock, releaseLock, LOCK_PATH } from '../../local-harness/lock';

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
