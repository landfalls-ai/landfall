// us2-retention.spec.ts — FR-014's 7-day purge over both local stores, and the
// backward-clock guard (Landfall Edge T061; quickstart.md §9).
//
// ⚠️ THE BACKWARD-CLOCK CASE IS THE ONE THAT MATTERS, and it is asymmetric on
// purpose. A clock that jumps FORWARD deletes nothing it should have kept — the
// worst it does is purge early. A clock that jumps BACKWARD computes a cutoff in
// the future and takes the entire store with it: a timezone fix, an NTP
// correction or a VM restore would silently destroy a responder's whole local
// record of an incident. So "a backward clock jump means DO NOT PURGE, never
// PURGE EVERYTHING" is an explicit guard with an explicit test, and the guard
// covers BOTH stores together — one wrong clock must not purge one store and
// spare the other, which would leave the two disagreeing about what the
// responder still has.
//
// ⚠️ AND THE SPOOL IS PURGED TOO (T010(a), T072). FR-010 ("retain until
// connectivity returns") and FR-014 ("unconditional 7-day purge") collide for a
// responder offline more than seven days, and FR-014 wins — because a retention
// promise any offline stretch can extend indefinitely is "7 days, unless", with
// an unbounded and invisible *unless*. What the purge takes while it was still
// awaiting publication MUST be reported: silently dropping a responder's
// findings is the quiet failure FR-012 exists to prevent.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { MirrorStore, RETENTION_MS } from '../src/daemon/mirror/store';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { Spool } from '../src/daemon/spool/spool';
import { runRetentionPass } from '../src/daemon/retention/reaper';
import { describeSpoolPurge, purgeSpool } from '../src/daemon/retention/spool-purge';
import { EdgeDaemon } from '../src/daemon/main';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';
const DAY_MS = 24 * 60 * 60 * 1000;

describe('US2: 7-day local retention (FR-014, T010(a))', () => {
  let dir: string;
  let now: Date;
  let store: MirrorStore;
  let spool: Spool;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-us2-retention-');
    now = new Date('2026-08-31T12:00:00.000Z');
    store = new MirrorStore({
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
      now: () => now,
    });
    spool = new Spool({ dir: join(dir, 'spool'), now: () => now });
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const putCaptureAgedDays = (id: string, days: number): void => {
    store.putCapture({
      id,
      incidentId: INCIDENT,
      kind: 'command',
      // WALL-CLOCK `created_at`, which is what the reaper decides on. A laptop
      // closed for ten days runs no timers, so an uptime-based reaper never
      // fires at all — which is why this is the field under test.
      createdAt: new Date(now.getTime() - days * DAY_MS).toISOString(),
      redactionCount: 0,
      payload: { command: `kubectl get pods # ${id}` },
    });
  };

  describe('the capture store', () => {
    it('purges rows older than 7 days and touches nothing newer', () => {
      putCaptureAgedDays('old-8d', 8);
      putCaptureAgedDays('old-30d', 30);
      putCaptureAgedDays('fresh-6d', 6);
      putCaptureAgedDays('fresh-now', 0);
      expect(store.captureCount()).toBe(4);

      const report = store.purgeExpiredCaptures(RETENTION_MS);

      expect(report.capturesPurged).toBe(2);
      expect(store.captureCount()).toBe(2);
      expect(store.getCapture('fresh-6d')).toBeDefined();
      expect(store.getCapture('fresh-now')).toBeDefined();
      expect(store.getCapture('old-8d')).toBeUndefined();
      expect(store.getCapture('old-30d')).toBeUndefined();
    });

    it('records the purge, with the window it covered', () => {
      putCaptureAgedDays('old-8d', 8);
      putCaptureAgedDays('old-30d', 30);

      const report = store.purgeExpiredCaptures(RETENTION_MS);

      expect(report.oldestPurgedAt).toBe(new Date(now.getTime() - 30 * DAY_MS).toISOString());
      expect(report.newestPurgedAt).toBe(new Date(now.getTime() - 8 * DAY_MS).toISOString());
      // Recorded AFTER the delete, so a crash between them re-purges (harmless)
      // rather than claiming a purge that did not happen.
      expect(store.getMeta('lastPurgeAt')).toBe(now.toISOString());
    });

    it('survives a daemon restart — the window is on the data, not on the process', () => {
      putCaptureAgedDays('old-8d', 8);
      putCaptureAgedDays('fresh-1d', 1);
      store.close();

      // A NEW store object on the SAME database, with the same key — the
      // reopened-laptop case. An uptime-based implementation passes every test
      // that never restarts.
      const reopened = new MirrorStore({
        dbPath: join(dir, 'mirror', 't.db'),
        keyStore: new InMemoryMirrorKeyStore(),
        now: () => now,
      });
      try {
        expect(reopened.captureCount()).toBe(2);
        expect(reopened.purgeExpiredCaptures(RETENTION_MS).capturesPurged).toBe(1);
        expect(reopened.captureCount()).toBe(1);
      } finally {
        reopened.close();
        // Reopened with a different in-memory key, so the surviving row is not
        // readable here — which is itself the encryption story and is asserted
        // properly in `mirror-encryption.spec.ts`.
        store = new MirrorStore({
          dbPath: join(dir, 'mirror', 't2.db'),
          keyStore: new InMemoryMirrorKeyStore(),
          now: () => now,
        });
      }
    });
  });

  describe('the BACKWARD clock jump', () => {
    it('purges NOTHING, rather than everything', () => {
      putCaptureAgedDays('old-8d', 8);
      putCaptureAgedDays('fresh-now', 0);

      // The clock moves back a year: a timezone fix, an NTP correction, a VM
      // restore. A naive cutoff computation now lands in the future and takes
      // the whole store.
      now = new Date('2025-08-31T12:00:00.000Z');

      const report = store.purgeExpiredCaptures(RETENTION_MS);

      expect(report.skippedForClockJump).toBe(true);
      expect(report.capturesPurged).toBe(0);
      expect(store.captureCount()).toBe(2);
    });

    it('spares the SPOOL on the same jump — one wrong clock must not purge one store and not the other', () => {
      spool.accept({ incidentId: INCIDENT, kind: 'capture', body: { summary: 'ran kubectl' } });
      putCaptureAgedDays('old-8d', 8);
      now = new Date('2025-08-31T12:00:00.000Z');

      const report = runRetentionPass({ store, spool, incidentIds: () => [INCIDENT], now: () => now });

      expect(report.captures.skippedForClockJump).toBe(true);
      expect(report.spools).toHaveLength(0);
      expect(spool.pending(INCIDENT)).toHaveLength(1);
      expect(store.captureCount()).toBe(1);
    });
  });

  describe('the outbound spool (T010(a): FR-014 wins, and it takes the spool with it)', () => {
    it('drops unpublished entries older than the window, and says how many and over what span', () => {
      // Two entries queued eight and nine days ago and never published — the
      // responder-offline-for-more-than-a-week case FR-010 and FR-014 collide on.
      now = new Date('2026-08-22T12:00:00.000Z');
      spool.accept({ incidentId: INCIDENT, kind: 'finding', body: { text: 'origin rolled back' } });
      now = new Date('2026-08-23T12:00:00.000Z');
      spool.accept({ incidentId: INCIDENT, kind: 'capture', body: { summary: 'ran kubectl' } });
      now = new Date('2026-08-31T12:00:00.000Z');
      spool.accept({ incidentId: INCIDENT, kind: 'capture', body: { summary: 'ran psql' } });

      const report = purgeSpool(spool, INCIDENT, now, RETENTION_MS);

      expect(report.unpublishedDropped).toBe(2);
      expect(report.oldestDroppedAt).toBe('2026-08-22T12:00:00.000Z');
      expect(report.newestDroppedAt).toBe('2026-08-23T12:00:00.000Z');
      // The recent one is untouched.
      expect(spool.pending(INCIDENT)).toHaveLength(1);
      expect(spool.pending(INCIDENT)[0]!.body.summary).toBe('ran psql');

      // FR-010's requirement is specifically HOW MANY and WHAT WINDOW — a
      // message that said only "some entries were dropped" would not satisfy it.
      const message = describeSpoolPurge(report)!;
      expect(message).toContain('2 captured entries');
      expect(message).toContain('2026-08-22T12:00:00.000Z');
      expect(message).toContain('2026-08-23T12:00:00.000Z');
    });

    it('says nothing when nothing unpublished was dropped', () => {
      const report = purgeSpool(spool, INCIDENT, now, RETENTION_MS);
      expect(report.unpublishedDropped).toBe(0);
      expect(describeSpoolPurge(report)).toBeUndefined();
    });

    it('does NOT extend the window for a spooled entry — there is no pending-publication exemption', () => {
      now = new Date('2026-08-20T12:00:00.000Z');
      spool.accept({ incidentId: INCIDENT, kind: 'finding', body: { text: 'still unpublished' } });
      now = new Date('2026-08-31T12:00:00.000Z');

      // ⚠️ THE ENTRY IS STILL AWAITING PUBLICATION, and it is purged anyway.
      // That is the recorded decision, not an oversight: exempting the spool
      // would put un-redacted-window material outside the one mechanism that
      // bounds it, on the machine of somebody who by definition is not looking
      // at it.
      expect(purgeSpool(spool, INCIDENT, now, RETENTION_MS).unpublishedDropped).toBe(1);
      expect(spool.pending(INCIDENT)).toHaveLength(0);
      // And it is not copied anywhere: the file itself no longer holds it.
      expect(spool.all(INCIDENT)).toHaveLength(0);
    });
  });

  describe('through the real daemon', () => {
    it('purges on START, not only on an interval — a laptop closed for ten days runs no timers', async () => {
      const daemon = new EdgeDaemon({
        socketPath: join(dir, 'run', 'd.sock'),
        lockPath: join(dir, 'run', 'd.pid'),
        dbPath: join(dir, 'mirror', 'd.db'),
        spoolDir: join(dir, 'spool-d'),
        keyStore: new InMemoryMirrorKeyStore(),
        now: () => now,
        // Deliberately longer than this test's lifetime: if the purge only
        // happened on the interval, nothing would ever be purged here.
        reaperIntervalMs: 60 * 60 * 1000,
      });
      daemon.store.putCapture({
        id: 'stale',
        incidentId: INCIDENT,
        kind: 'command',
        createdAt: new Date(now.getTime() - 10 * DAY_MS).toISOString(),
        redactionCount: 0,
        payload: { command: 'kubectl get pods' },
      });
      expect(daemon.store.captureCount()).toBe(1);

      await daemon.start();
      try {
        expect(daemon.store.captureCount()).toBe(0);
      } finally {
        await daemon.stop();
      }
    });

    it('surfaces what the purge dropped unpublished through `status`', async () => {
      const daemon = new EdgeDaemon({
        socketPath: join(dir, 'run', 'e.sock'),
        lockPath: join(dir, 'run', 'e.pid'),
        dbPath: join(dir, 'mirror', 'e.db'),
        spoolDir: join(dir, 'spool-e'),
        keyStore: new InMemoryMirrorKeyStore(),
        now: () => now,
      });
      try {
        await daemon.start();
        await daemon.joinRoom({
          apiBase: 'http://127.0.0.1:1',
          slug: 'stub-org',
          incidentId: INCIDENT,
          accessToken: 't',
          agentInstanceId: 'agent-1',
        });

        // An entry queued nine days ago and never published.
        const queuedAt = now;
        now = new Date(queuedAt.getTime() - 9 * DAY_MS);
        daemon.spool.accept({ incidentId: INCIDENT, kind: 'finding', body: { text: 'lost work' } });
        now = queuedAt;

        daemon.runReaper();

        const status = daemon.status();
        expect(status.retention?.unpublishedDropped).toBe(1);
        expect(status.retention?.message).toContain('1 captured entry');
      } finally {
        await daemon.stop();
      }
    });
  });
});
