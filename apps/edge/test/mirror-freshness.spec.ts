// mirror-freshness.spec.ts — Landfall Edge T049 (FR-004).
//
// ⚠️ THE TWO AGES ARE DIFFERENT AND CONFLATING THEM IS THE BUG. The frame's own
// `freshnessMs`, computed server-side, is the age of the NEWEST TIMELINE EVENT
// (`room-state.port.ts`'s `lastOccurredMs`) — a quiet incident with no new
// events for ten minutes has a large one and is perfectly current. The MIRROR's
// age is how long since this daemon last heard from the control plane. During a
// partition the second grows without bound while the first is FROZEN at whatever
// it was when the connection died, so serving the frame's number as though it
// were the mirror's would show a confidently small, permanently wrong age at
// exactly the moment an investigator is deciding whether to trust the screen.
import { aged, describeAge, mirrorAgeMs } from '../src/daemon/mirror/freshness';

const NOW = Date.parse('2026-08-31T14:30:00.000Z');

describe('mirror freshness (FR-004)', () => {
  it('reports the age since the last successful sync', () => {
    const result = aged('value', {
      asOfSeq: 12,
      lastSyncedAtMs: NOW - 90_000,
      connected: false,
      now: NOW,
    });
    expect(result.freshnessMs).toBe(90_000);
    expect(result.asOfSeq).toBe(12);
    expect(result.value).toBe('value');
  });

  it('reports a NEVER-synced mirror as infinitely old, not as fresh', () => {
    // ⚠️ EVERY TEMPTING ALTERNATIVE READS AS "CURRENT" SOMEWHERE DOWNSTREAM.
    // `0` says fresh — the single most dangerous answer. `-1` sorts ahead of
    // every real age. The process start time is a claim about the daemon, not
    // about the data. Infinity is the only value that cannot be mistaken.
    expect(mirrorAgeMs({ now: NOW })).toBe(Number.POSITIVE_INFINITY);
    expect(describeAge(Number.POSITIVE_INFINITY)).toBe('never synced');
  });

  it('is STALE the instant push drops, at age zero', () => {
    // Staleness is a statement about whether something is KEEPING this current,
    // not about how old it is. A value nothing is updating any more is stale
    // immediately, and a flag that waited for elapsed time would be false during
    // exactly the window somebody is most likely to act on what they see.
    const result = aged(null, { asOfSeq: 3, lastSyncedAtMs: NOW, connected: false, now: NOW });
    expect(result.freshnessMs).toBe(0);
    expect(result.stale).toBe(true);
  });

  it('is not stale while connected', () => {
    const result = aged(null, { asOfSeq: 3, lastSyncedAtMs: NOW - 500, connected: true, now: NOW });
    expect(result.stale).toBe(false);
  });

  it('clamps a BACKWARD clock jump to zero rather than reporting a negative age', () => {
    // A timezone fix, an NTP correction, a VM restore. The retention reaper
    // takes the same asymmetry — a backward jump means "do not purge", never
    // "purge everything" — because a wrong clock must never produce a confident
    // wrong action. Here the honest answer is "very fresh", which at least
    // agrees with what the `stale` flag beside it is already saying.
    const result = aged(null, {
      asOfSeq: 1,
      lastSyncedAtMs: NOW + 3_600_000,
      connected: false,
      now: NOW,
    });
    expect(result.freshnessMs).toBe(0);
    expect(result.stale).toBe(true);
  });

  it('describes an age the way the badge reads it', () => {
    expect(describeAge(1_000)).toBe('just now');
    expect(describeAge(30_000)).toBe('30s ago');
    expect(describeAge(12 * 60_000)).toBe('12m ago');
    expect(describeAge(3 * 3_600_000)).toBe('3h ago');
    expect(describeAge(2 * 86_400_000)).toBe('2d ago');
  });
});
