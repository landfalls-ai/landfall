// us2-spool-refuses.spec.ts — the outbound queue is bounded and REFUSES rather
// than drops (Landfall Edge T062; SC-011, FR-012).
//
// ⚠️ THE BOUND IS NOT THE CLI'S `Max = 50`, AND THAT IS THE POINT OF THIS FILE.
// `internal/spool/spool.go`'s fifty was sized for MANUAL hand-off publishes,
// where fifty queued items is a lot of unpublished human writing. FR-008's
// automatic capture runs continuously, and plan.md's own datapoint is 2,034
// timeline events in a single real incident with three agents. A 50-entry spool
// would exhaust inside the first minutes of an offline stretch and start
// refusing findings — precisely the stretch SC-011 promises it survives. So the
// entry bound is an order of magnitude above that datapoint, with a companion
// byte cap so a few pathological entries cannot consume the disk while the entry
// count still looks healthy. BOTH bounds are asserted here, and so is the
// refusal behaviour at each.
//
// ⚠️ REFUSES, DOES NOT DROP. `spool.go`'s own comment says why, and it transfers
// verbatim: this queue holds OUTGOING findings, "where the oldest is the
// responder's earliest work — dropping it destroys something a human wrote and
// cannot get back." Silently discarding is the quiet failure FR-012 exists to
// prevent. A full spool refuses the NEW entry, loudly, and the caller surfaces
// it.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import {
  MAX_SPOOL_BYTES,
  MAX_UNRESOLVED_ENTRIES,
  Spool,
  SpoolFullError,
} from '../src/daemon/spool/spool';
import { CapturePipeline } from '../src/daemon/capture/pipeline';
import { MirrorStore } from '../src/daemon/mirror/store';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';

describe('US2: the outbound spool is bounded and refuses rather than drops (SC-011, FR-012)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-us2-spool-');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe('the shipped bounds', () => {
    it('sizes the entry bound an order of magnitude above one real incident, not at the CLI 50', () => {
      // 2,034 is plan.md's measured single-incident event count with three
      // agents. The bound has to hold a whole incident's capture volume through
      // one offline stretch, which is what SC-011 promises.
      expect(MAX_UNRESOLVED_ENTRIES).toBeGreaterThanOrEqual(20_000);
      expect(MAX_UNRESOLVED_ENTRIES).not.toBe(50);
    });

    it('carries a companion BYTE bound, so pathological entries cannot fill the disk', () => {
      // Without this, 20,000 entries of a few megabytes each is a healthy-looking
      // entry count and a full laptop.
      expect(MAX_SPOOL_BYTES).toBeGreaterThan(0);
      expect(MAX_SPOOL_BYTES).toBeLessThanOrEqual(256 * 1024 * 1024);
    });
  });

  describe('the entry bound', () => {
    it('refuses the new entry with a NAMED error rather than discarding the oldest', () => {
      const small = new Spool({ dir: join(dir, 'small'), maxUnresolvedEntries: 3 });
      for (let i = 0; i < 3; i += 1) {
        small.accept({ incidentId: INCIDENT, kind: 'capture', body: { summary: `e${i}` } });
      }

      let thrown: unknown;
      try {
        small.accept({ incidentId: INCIDENT, kind: 'capture', body: { summary: 'e3' } });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(SpoolFullError);
      // WHICH bound refused matters: "you have been offline a very long time"
      // and "something is producing enormous entries" need different actions
      // from whoever reads it.
      expect((thrown as SpoolFullError).reason).toBe('entry-bound');
      expect((thrown as SpoolFullError).limit).toBe(3);

      // ⚠️ AND THE RESPONDER'S EARLIEST WORK IS STILL THERE. This is the whole
      // difference between refusing and dropping, and it is the assertion a
      // "queue is full" implementation that evicts the head would fail.
      const pending = small.pending(INCIDENT);
      expect(pending).toHaveLength(3);
      expect(pending[0]!.body.summary).toBe('e0');
    });

    it('counts only UNRESOLVED entries, so a drained-and-compacted queue is empty again', () => {
      const small = new Spool({ dir: join(dir, 'drained'), maxUnresolvedEntries: 2 });
      const first = small.accept({ incidentId: INCIDENT, kind: 'capture', body: { s: 1 } });
      small.accept({ incidentId: INCIDENT, kind: 'capture', body: { s: 2 } });
      expect(() => small.accept({ incidentId: INCIDENT, kind: 'capture', body: { s: 3 } })).toThrow(
        SpoolFullError,
      );

      // Publish one. The bound is on OUTSTANDING work, not on lifetime volume —
      // bounding the file would refuse work for a queue that owes nothing.
      small.ack(INCIDENT, first.id);
      expect(() => small.accept({ incidentId: INCIDENT, kind: 'capture', body: { s: 3 } })).not.toThrow();
    });
  });

  describe('the byte bound', () => {
    it('refuses on bytes even when the entry count is comfortably under its bound', () => {
      const tiny = new Spool({
        dir: join(dir, 'tiny'),
        maxUnresolvedEntries: 10_000,
        maxBytes: 2_000,
      });

      const big = 'x'.repeat(700);
      let thrown: unknown;
      try {
        for (let i = 0; i < 20; i += 1) {
          tiny.accept({ incidentId: INCIDENT, kind: 'capture', body: { summary: big } });
        }
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(SpoolFullError);
      expect((thrown as SpoolFullError).reason).toBe('byte-bound');
      // Well under the entry bound — proving the two bounds are genuinely
      // independent rather than the byte one being unreachable in practice.
      expect(tiny.pending(INCIDENT).length).toBeLessThan(10);
    });
  });

  describe('what the investigator is told', () => {
    it('counts the refusal on the capture pipeline instead of swallowing it', async () => {
      const store = new MirrorStore({
        dbPath: join(dir, 'mirror', 't.db'),
        keyStore: new InMemoryMirrorKeyStore(),
      });
      try {
        const full = new Spool({ dir: join(dir, 'full'), maxUnresolvedEntries: 1 });
        const pipeline = new CapturePipeline({ store, spool: full, incidentId: () => INCIDENT });

        for (let i = 0; i < 3; i += 1) {
          pipeline.offer({
            host: 'claude-code',
            event: 'PostToolUse',
            toolName: 'Bash',
            command: `kubectl describe pod api-${i}`,
            output: 'ok',
          });
        }
        await pipeline.drain();

        expect(pipeline.stats.spooled).toBe(1);
        expect(pipeline.stats.refusedSpoolFull).toBe(2);
        // ⚠️ AND THE RAW ENTRIES ARE STILL RETAINED LOCALLY. A refused publish is
        // not a lost investigation: the raw rows live out FR-014's window on the
        // machine that produced them, which is what makes the refusal survivable.
        expect(store.captureCount()).toBe(3);
      } finally {
        store.close();
      }
    });
  });
});
