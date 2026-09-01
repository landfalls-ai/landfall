// mirror-store.spec.ts — Landfall Edge T027.
//
// The store's job is three properties, and the third is the one with a history:
//
//   1. entries dedupe by the CONTROL PLANE's `seq` (FR-003, Appendix A7);
//   2. the plaintext columns work WITHOUT the key, so the reaper and the queue
//      keep working while the Keychain is unavailable;
//   3. the 7-day purge decides on WALL-CLOCK `created_at`, and a BACKWARD clock
//      jump means "do not purge", never "purge everything".
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import {
  MirrorStore,
  RETENTION_MS,
  STATE_DIR_MODE,
  STATE_FILE_MODE,
  mirrorDbPath,
} from '../src/daemon/mirror/store';

const INCIDENT = '0199a0f0-0000-7000-8000-000000000001';

function makeStore(dir: string, now?: () => Date): MirrorStore {
  return new MirrorStore({
    dbPath: join(dir, 'mirror', 'workspace.db'),
    keyStore: new InMemoryMirrorKeyStore(),
    ...(now ? { now } : {}),
  });
}

describe('the local mirror', () => {
  let dir: string;
  let store: MirrorStore;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-mirror-');
    store = makeStore(dir);
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates its directory 0700 and its database 0600', () => {
    // `mkdirSync`'s mode is masked by the umask, so a umask of 022 silently
    // yields 0755. These assert the RESULT, not the request.
    expect(statSync(join(dir, 'mirror')).mode & 0o777).toBe(STATE_DIR_MODE);
    expect(statSync(store.path).mode & 0o777).toBe(STATE_FILE_MODE);
  });

  it('sets the three load-bearing pragmas', () => {
    // Not tuning. WAL because the daemon writes capture while the panel reads;
    // secure_delete because otherwise a purged row's bytes stay in the file and
    // FR-014 is a promise the file does not keep.
    const db = store as unknown as { db: { prepare(sql: string): { get(): unknown } } };
    const journal = db.db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    const secure = db.db.prepare('PRAGMA secure_delete').get() as { secure_delete: number };
    expect(String(journal.journal_mode).toLowerCase()).toBe('wal');
    expect(Number(secure.secure_delete)).toBe(1);
  });

  it('round-trips an entry through the encrypted payload column', () => {
    const entry = {
      seq: 41,
      incidentId: INCIDENT,
      type: 'edge.finding',
      actor: { displayName: 'Dana', kind: 'member' },
      payload: { text: 'checkout-api 5xx is flat over the last hour' },
      createdAt: '2026-08-31T10:00:00.000Z',
    };
    store.putEntry(entry);
    expect(store.entriesSince(INCIDENT, 40)).toEqual([entry]);
    expect(store.headSeq(INCIDENT)).toBe(41);
  });

  it('DEDUPES by seq, which is what makes FR-003 structural rather than defensive', () => {
    // A reconnect replays events. "No missing and no duplicated entries" is a
    // property of the primary key here, not of a filter somebody has to
    // remember to write on the read side.
    const base = {
      seq: 7,
      incidentId: INCIDENT,
      type: 'edge.finding',
      actor: {},
      payload: { text: 'first' },
      createdAt: '2026-08-31T10:00:00.000Z',
    };
    store.putEntry(base);
    store.putEntry({ ...base, payload: { text: 'replayed' } });
    const rows = store.entriesSince(INCIDENT, -1);
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toEqual({ text: 'replayed' });
  });

  it('keeps a durable cursor so a reconnect resumes rather than refetches', () => {
    store.setCursor({ incidentId: INCIDENT, asOfSeq: 120, fetchedAt: '2026-08-31T10:00:00.000Z' });
    expect(store.getCursor(INCIDENT)).toEqual({
      incidentId: INCIDENT,
      asOfSeq: 120,
      fetchedAt: '2026-08-31T10:00:00.000Z',
    });
  });

  it('stores raw capture and reads it back', () => {
    const row = {
      id: '0199a0f0-0000-7000-8000-00000000000a',
      incidentId: INCIDENT,
      kind: 'command',
      createdAt: '2026-08-31T10:00:00.000Z',
      redactionCount: 2,
      payload: { summary: 'ran a query against the orders table' },
    };
    store.putCapture(row);
    expect(store.getCapture(row.id)).toEqual(row);
  });

  it('counts captures from PLAINTEXT columns, so it works without the key', () => {
    // The reaper and the offline queue must keep working during a Keychain
    // prompt, on a locked keychain, after a rotation. A design where the purge
    // cannot run unless the key is available is one where raw capture outlives
    // its window exactly when that matters most.
    store.putCapture({
      id: '0199a0f0-0000-7000-8000-00000000000b',
      incidentId: INCIDENT,
      kind: 'command',
      createdAt: '2026-08-31T10:00:00.000Z',
      redactionCount: 0,
      payload: { summary: 'x' },
    });
    const keyless = new MirrorStore({
      dbPath: store.path,
      // A DIFFERENT key: reads of the payload would fail, and the count must
      // not.
      keyStore: new InMemoryMirrorKeyStore(),
    });
    try {
      expect(keyless.captureCount()).toBe(1);
    } finally {
      keyless.close();
    }
  });

  it('records confirmed change-journal rows for the uninstaller', () => {
    const change = {
      changeId: 'edge-hook-claude-1',
      targetPath: '/Users/x/.claude/settings.json',
      keyPath: 'hooks.PostToolUse[0]',
      writtenValue: '{"landfall":true}',
      sha256Before: 'a'.repeat(64),
      sha256After: 'b'.repeat(64),
      at: '2026-08-31T10:00:00.000Z',
      edgeVersion: '0.1.0',
    };
    store.recordConfirmedChange(change);
    // Idempotent: a retried write after a crash must not double the record the
    // uninstaller reverses.
    store.recordConfirmedChange(change);
    expect(store.listConfirmedChanges()).toEqual([change]);
  });

  it('places one database per workspace under the Edge state dir', () => {
    expect(mirrorDbPath('abc0123456789def', '/state')).toBe('/state/mirror/abc0123456789def.db');
  });
});

describe('FR-014 retention', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-retention-');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function seed(store: MirrorStore, id: string, createdAt: string): void {
    store.putCapture({
      id,
      incidentId: INCIDENT,
      kind: 'command',
      createdAt,
      redactionCount: 0,
      payload: { summary: 'x' },
    });
  }

  it('purges on WALL-CLOCK created_at, not on elapsed process uptime', () => {
    // A laptop closed for ten days runs no timers. If the reaper measured
    // uptime, a machine that is asleep most of the time would never purge at
    // all — and this store is on exactly that kind of machine.
    const now = new Date('2026-09-15T00:00:00.000Z');
    const store = makeStore(dir, () => now);
    try {
      seed(store, 'old-1', '2026-09-01T00:00:00.000Z'); // 14 days old
      seed(store, 'new-1', '2026-09-14T00:00:00.000Z'); // 1 day old
      const report = store.purgeExpiredCaptures(RETENTION_MS);
      expect(report.capturesPurged).toBe(1);
      expect(report.oldestPurgedAt).toBe('2026-09-01T00:00:00.000Z');
      expect(store.getCapture('old-1')).toBeUndefined();
      expect(store.getCapture('new-1')).toBeDefined();
    } finally {
      store.close();
    }
  });

  it('reports the WINDOW it dropped, so FR-010 can tell the participant', () => {
    // "Silently dropping a responder's findings is the quiet failure FR-012
    // exists to prevent" — so the purge has to be able to say how many and
    // over what window, not just that it ran.
    const now = new Date('2026-09-15T00:00:00.000Z');
    const store = makeStore(dir, () => now);
    try {
      seed(store, 'a', '2026-09-01T00:00:00.000Z');
      seed(store, 'b', '2026-09-03T00:00:00.000Z');
      const report = store.purgeExpiredCaptures(RETENTION_MS);
      expect(report.capturesPurged).toBe(2);
      expect(report.oldestPurgedAt).toBe('2026-09-01T00:00:00.000Z');
      expect(report.newestPurgedAt).toBe('2026-09-03T00:00:00.000Z');
    } finally {
      store.close();
    }
  });

  it('a BACKWARD clock jump means DO NOT PURGE, never purge everything', () => {
    // The failure that matters. A forward jump deletes nothing it should have
    // kept; a backward jump — a timezone fix, an NTP correction, a VM restore —
    // computes a cutoff in the future and takes the entire store with it.
    const store = makeStore(dir, () => new Date('2026-08-01T00:00:00.000Z'));
    try {
      seed(store, 'a', '2026-09-01T00:00:00.000Z'); // newer than "now"
      seed(store, 'b', '2020-01-01T00:00:00.000Z'); // ancient, would normally go
      const report = store.purgeExpiredCaptures(RETENTION_MS);
      expect(report.skippedForClockJump).toBe(true);
      expect(report.capturesPurged).toBe(0);
      // BOTH rows survive. A "purge only the safe ones" compromise would still
      // be acting on a clock it has just proven it cannot trust.
      expect(store.captureCount()).toBe(2);
    } finally {
      store.close();
    }
  });

  it('records the purge only AFTER the delete, so a crash between them converges', () => {
    // Ordering copied from voice-retention.service.ts: bytes, then the row,
    // then the record. A crash mid-purge re-purges (harmless); the opposite
    // order claims data is gone while it still exists.
    const now = new Date('2026-09-15T00:00:00.000Z');
    const store = makeStore(dir, () => now);
    try {
      expect(store.getMeta('lastPurgeAt')).toBeUndefined();
      seed(store, 'a', '2026-09-01T00:00:00.000Z');
      store.purgeExpiredCaptures(RETENTION_MS);
      expect(store.getMeta('lastPurgeAt')).toBe(now.toISOString());
    } finally {
      store.close();
    }
  });

  it('is a no-op when nothing has expired', () => {
    const now = new Date('2026-09-15T00:00:00.000Z');
    const store = makeStore(dir, () => now);
    try {
      seed(store, 'a', '2026-09-14T00:00:00.000Z');
      const report = store.purgeExpiredCaptures(RETENTION_MS);
      expect(report).toEqual({ capturesPurged: 0, skippedForClockJump: false });
      expect(store.getMeta('lastPurgeAt')).toBeUndefined();
    } finally {
      store.close();
    }
  });
});
