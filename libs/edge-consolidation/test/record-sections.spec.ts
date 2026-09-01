// record-sections.spec.ts — Landfall Edge T182/T183/T184 (US7 AS1/AS3, FR-006).
//
// FR-006's failure is the quietest one in US7. A fact that was true for twenty
// minutes of a four-hour incident, recorded as if it were true throughout, does
// not look wrong — it looks like a finding. It is how a postmortem concludes
// that somebody should have known something they could not have known yet, and
// nothing in the record contradicts it.
import {
  LINE_EVENT_TYPES,
  buildOwnershipSection,
  buildRuledOutSection,
  validityWindow,
  windowHeldAt,
  type EdgeTimelineEvent,
} from '../src';

function ev(seq: number, type: string, payload: Record<string, unknown>): EdgeTimelineEvent {
  return { seq, type, occurredAt: `2026-07-23T10:${String(seq).padStart(2, '0')}:00.000Z`, payload };
}

const claimed = (seq: number, claimId: string, lineKey: string, holder: string, label = lineKey) =>
  ev(seq, LINE_EVENT_TYPES.claimed, { claimId, lineKey, label, humanActorId: `u-${holder}`, displayName: holder, kind: 'member' });

describe('validityWindow (T184) — FR-006’s mechanism', () => {
  it('states openness rather than leaving it to be inferred from a missing field', () => {
    expect(validityWindow({ seq: 3, at: 't3' })).toEqual({ fromSeq: 3, from: 't3', open: true });
    expect(validityWindow({ seq: 3 }, { seq: 9, at: 't9' })).toEqual({ fromSeq: 3, toSeq: 9, to: 't9', open: false });
  });

  it('treats an unknown close as NO close rather than as a close at seq 0', () => {
    // A fabricated boundary at the very start of the incident would invert the
    // window it was meant to describe.
    expect(validityWindow({ seq: 4 }, { seq: undefined }).open).toBe(true);
    expect(validityWindow({ seq: 4 }, { seq: -1 }).open).toBe(true);
  });

  it('is HALF-OPEN: the event that closes a window is not inside it', () => {
    const w = validityWindow({ seq: 3 }, { seq: 9 });
    expect(windowHeldAt(w, 2)).toBe(false);
    expect(windowHeldAt(w, 3)).toBe(true);
    expect(windowHeldAt(w, 8)).toBe(true);
    // Two consecutive owners of one line must not overlap by one event — that
    // reads as a double-claim in the record arbitration exists to prevent.
    expect(windowHeldAt(w, 9)).toBe(false);
    expect(windowHeldAt(validityWindow({ seq: 9 }), 9)).toBe(true);
  });
});

describe('buildRuledOutSection (T182)', () => {
  const timeline = [
    claimed(2, 'lc-1', 'cdn/cache', 'Dana Ops', 'CDN cache config'),
    ev(6, LINE_EVENT_TYPES.ruledOut, { lineKey: 'cdn/cache', claimId: 'lc-1', statement: 'the CDN cache config is not implicated', displayName: 'Ravi IC', basis: 'human' }),
  ];

  it('carries the window during which the line was an OPEN line of investigation', () => {
    const [e] = buildRuledOutSection(timeline).entries;
    expect(e.pursued).toEqual({ fromSeq: 2, from: '2026-07-23T10:02:00.000Z', toSeq: 6, to: '2026-07-23T10:06:00.000Z', open: false });
    expect(e.label).toBe('CDN cache config');
    expect(e.ruledOutBy).toBe('Ravi IC');
  });

  it('reports the RULING as open-ended rather than dressing it up as bounded', () => {
    // Nothing in this codebase retracts a `line.ruled_out` —
    // `projectRuledOutLines` is first-wins on purpose. Claiming a closed window
    // here would be asserting a retraction nobody made.
    const [e] = buildRuledOutSection(timeline).entries;
    expect(e.ruling).toMatchObject({ fromSeq: 6, open: true });
  });

  it('records a RE-CLAIM after a rule-out without interpreting it as a retraction', () => {
    const [e] = buildRuledOutSection([...timeline, claimed(9, 'lc-2', 'cdn/cache', 'Sam')]).entries;
    expect(e.reclaimedAtSeq).toBe(9);
    expect(e.ruling.open).toBe(true); // still not retracted
    // and the PURSUED window still ends at the rule-out, not at the re-claim
    expect(e.pursued).toMatchObject({ toSeq: 6 });
  });

  it('omits the pursued window entirely for a line nobody ever claimed', () => {
    const [e] = buildRuledOutSection([
      ev(1, LINE_EVENT_TYPES.ruledOut, { lineKey: 'dns/resolver', statement: 'DNS is not implicated', displayName: 'Beacon', basis: 'proposal-rejected' }),
    ]).entries;
    expect(e.pursued).toBeUndefined();
    expect(e.basis).toBe('proposal-rejected');
  });

  it('is total, explicit when empty, and deterministic', () => {
    expect(buildRuledOutSection([])).toEqual({ entries: [], note: 'Nothing was ruled out.' });
    expect(buildRuledOutSection(timeline)).toEqual(buildRuledOutSection(timeline));
  });
});

describe('buildOwnershipSection (T183)', () => {
  const timeline = [
    claimed(1, 'lc-1', 'cloudfront/origin', 'Dana Ops', 'CloudFront origin rollback'),
    ev(4, LINE_EVENT_TYPES.transferred, { claimId: 'lc-1', toHumanActorId: 'u-ravi', toDisplayName: 'Ravi IC' }),
    claimed(5, 'lc-2', 'cloudfront/origin', 'Ravi IC', 'CloudFront origin rollback'),
    ev(8, LINE_EVENT_TYPES.released, { claimId: 'lc-2', reason: 'lease-expired' }),
    claimed(9, 'lc-3', 'db/replica', 'Sam', 'replica lag'),
  ];

  it('gives each holder ONE window, and the windows do not overlap', () => {
    const { entries } = buildOwnershipSection(timeline);
    expect(entries.map((e) => [e.holder, e.window.fromSeq, e.window.toSeq])).toEqual([
      ['Dana Ops', 1, 4],
      ['Ravi IC', 5, 8],
      ['Sam', 9, undefined],
    ]);
    expect(windowHeldAt(entries[0].window, 4)).toBe(false);
    expect(windowHeldAt(entries[1].window, 5)).toBe(true);
  });

  it('keeps "they handed it over" apart from "their laptop slept"', () => {
    // `line-claims.ts` states why the two release reasons exist. Collapsing them
    // here would throw the distinction away one layer after it was preserved.
    const { entries, leaseExpiredCount } = buildOwnershipSection(timeline);
    expect(entries.map((e) => e.outcome)).toEqual(['transferred', 'lease-expired', 'held']);
    expect(entries[0].transferredTo).toBe('Ravi IC');
    expect(leaseExpiredCount).toBe(1);
  });

  it('a line still held at close has an OPEN window, not one closed at the last event', () => {
    const { entries } = buildOwnershipSection(timeline);
    expect(entries[2].window.open).toBe(true);
    expect(entries[2].outcome).toBe('held');
  });

  it('never emits a raw actor id', () => {
    expect(JSON.stringify(buildOwnershipSection(timeline))).not.toContain('u-ravi');
  });

  it('is total, explicit when empty, and deterministic', () => {
    expect(buildOwnershipSection([])).toEqual({ entries: [], leaseExpiredCount: 0, note: 'No lines of investigation were claimed.' });
    expect(buildOwnershipSection(timeline)).toEqual(buildOwnershipSection(timeline));
  });
});
