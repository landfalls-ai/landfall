// line-claims.spec.ts — the LineClaim fold (Landfall Edge T051/T052/T220).
//
// This fold has TWO consumers that must never disagree — `LineClaimsService`,
// which arbitrates and needs to know the current holder to decide a race, and
// the Edge panel, which renders "who owns which line" from the local mirror
// while possibly offline. A second answer to "who holds this line" defeats the
// point of arbitrating at all, which is why the fold lives in a lib and why its
// edge cases are asserted here rather than through either consumer.
import {
  LINE_CLAIM_STATES,
  LINE_EVENT_TYPES,
  RELEASE_REASONS,
  heldLines,
  linesHeldBy,
  projectLineClaims,
  projectRuledOutLines,
  ruledOutLineKeys,
  type EdgeTimelineEvent,
} from '../src';
import {
  LINE_CLAIM_STATES as WIRE_STATES,
  RELEASE_REASONS as WIRE_REASONS,
} from '@landfall/contracts';

const RAE = '0199a0f0-0000-7000-8000-0000000000aa';
const SAM = '0199a0f0-0000-7000-8000-0000000000bb';

function claimed(
  seq: number,
  claimId: string,
  lineKey: string,
  who: { id: string; name: string },
  occurredAt = '2026-08-31T14:00:00.000Z',
): EdgeTimelineEvent {
  return {
    seq,
    type: LINE_EVENT_TYPES.claimed,
    occurredAt,
    payload: {
      claimId,
      lineKey,
      label: lineKey,
      humanActorId: who.id,
      displayName: who.name,
      kind: 'member',
    },
  };
}

function released(
  seq: number,
  claimId: string,
  reason: 'voluntary' | 'lease-expired',
  occurredAt = '2026-08-31T14:05:00.000Z',
): EdgeTimelineEvent {
  return {
    seq,
    type: LINE_EVENT_TYPES.released,
    occurredAt,
    payload: { claimId, reason },
  };
}

describe('projectLineClaims', () => {
  it('folds a claim into a held entry with the holder’s NAME, never a raw id', () => {
    const claims = projectLineClaims([claimed(0, 'c1', 'cloudfront.origin', { id: RAE, name: 'Rae' })]);
    expect(claims).toHaveLength(1);
    expect(claims[0]!.state).toBe('held');
    expect(claims[0]!.holder.displayName).toBe('Rae');
    // The id IS carried — the arbitration and T220's release both need it — but
    // the display path has a name so no reader ever has to render the id.
    expect(claims[0]!.holder.humanActorId).toBe(RAE);
  });

  it('releases a claim and RECORDS WHY', () => {
    // ⚠️ The reason is not cosmetic. The post-incident record's `ownership`
    // section has to tell "they handed it over" from "their laptop slept", and
    // without this field those are the same event.
    const voluntary = projectLineClaims([
      claimed(0, 'c1', 'a', { id: RAE, name: 'Rae' }),
      released(1, 'c1', 'voluntary'),
    ]);
    const expired = projectLineClaims([
      claimed(0, 'c2', 'b', { id: SAM, name: 'Sam' }),
      released(1, 'c2', 'lease-expired'),
    ]);
    expect(voluntary[0]!.releaseReason).toBe('voluntary');
    expect(expired[0]!.releaseReason).toBe('lease-expired');
  });

  it('is re-entrant: a lease that expires twice produces ONE release, with the first reason', () => {
    // T220's explicit requirement. A lease can expire while a voluntary release
    // is in flight, or a sweep can run twice over the same window; neither may
    // rewrite the release that actually happened.
    const claims = projectLineClaims([
      claimed(0, 'c1', 'a', { id: RAE, name: 'Rae' }),
      released(1, 'c1', 'voluntary'),
      released(2, 'c1', 'lease-expired'),
    ]);
    expect(claims).toHaveLength(1);
    expect(claims[0]!.state).toBe('released');
    expect(claims[0]!.releasedAtSeq).toBe(1);
    expect(claims[0]!.releaseReason).toBe('voluntary');
  });

  it('ignores a release for a claim it has never seen rather than synthesizing one', () => {
    // The alternative — inventing a `held` claim so the release has something to
    // apply to — would put a claim on the permanent record that nobody made.
    expect(projectLineClaims([released(0, 'ghost', 'voluntary')])).toEqual([]);
  });

  it('ignores a replayed claim rather than reopening a released one', () => {
    const claims = projectLineClaims([
      claimed(0, 'c1', 'a', { id: RAE, name: 'Rae' }),
      released(1, 'c1', 'voluntary'),
      claimed(2, 'c1', 'a', { id: RAE, name: 'Rae' }),
    ]);
    expect(claims).toHaveLength(1);
    expect(claims[0]!.state).toBe('released');
  });

  it('orders by seq, NOT by occurredAt (Appendix A7)', () => {
    // ⚠️ A FAST HAND-OFF LOOKS EXACTLY LIKE THIS: a release and a re-claim of
    // the same line within one second, from two machines whose clocks disagree.
    // `projectPresence`'s own `ts()` helper is deliberately NOT reused for this
    // reason — presence is about recency and tolerates skew, ownership is about
    // order and does not.
    const claims = projectLineClaims([
      // The claim carries a LATER wall clock than the release that follows it.
      claimed(0, 'c1', 'a', { id: RAE, name: 'Rae' }, '2026-08-31T14:00:09.000Z'),
      released(1, 'c1', 'voluntary', '2026-08-31T14:00:01.000Z'),
    ]);
    expect(claims[0]!.state).toBe('released');
    expect(claims[0]!.releasedAtSeq).toBe(1);
  });

  it('skips an event with no claimId rather than folding a nameless claim', () => {
    expect(
      projectLineClaims([{ seq: 0, type: LINE_EVENT_TYPES.claimed, payload: { lineKey: 'a' } }]),
    ).toEqual([]);
  });

  it('records a transfer distinctly from a release', () => {
    const claims = projectLineClaims([
      claimed(0, 'c1', 'a', { id: RAE, name: 'Rae' }),
      {
        seq: 1,
        type: LINE_EVENT_TYPES.transferred,
        payload: { claimId: 'c1', toHumanActorId: SAM, toDisplayName: 'Sam' },
      },
    ]);
    expect(claims[0]!.state).toBe('transferred');
    expect(claims[0]!.transferredTo?.displayName).toBe('Sam');
  });
});

describe('heldLines / linesHeldBy — FR-029’s arbitration primitives', () => {
  const timeline: EdgeTimelineEvent[] = [
    claimed(0, 'c1', 'cloudfront.origin', { id: RAE, name: 'Rae' }),
    claimed(1, 'c2', 'waf.rules', { id: SAM, name: 'Sam' }),
    claimed(2, 'c3', 'cache.keys', { id: RAE, name: 'Rae' }),
    released(3, 'c2', 'voluntary'),
  ];

  it('returns the HOLDER, not a boolean — "both parties are informed" needs a name', () => {
    const held = heldLines(timeline);
    expect(held.get('cloudfront.origin')!.holder.displayName).toBe('Rae');
    // A released line is free, and a map that still listed it would make two
    // people work one line.
    expect(held.has('waf.rules')).toBe(false);
  });

  it('lists exactly what one human holds — T220’s input on a lease expiry', () => {
    expect(linesHeldBy(timeline, RAE).map((c) => c.lineKey)).toEqual([
      'cloudfront.origin',
      'cache.keys',
    ]);
    expect(linesHeldBy(timeline, SAM)).toEqual([]);
  });
});

describe('the projection vocabulary and the WIRE vocabulary agree', () => {
  // ⚠️ THESE ARE TWO DECLARATIONS OF ONE RULE, AND THE DUPLICATION IS
  // DELIBERATE: `libs/contracts`' copies are zod enums the server validates a
  // request body against, and these are the projection's own vocabulary — the
  // two libs are leaves with no dependency between them, and adding one to make
  // them share a constant would couple the wire contract to a projection.
  // Asserting they agree is the cheaper half of that trade, and it fails the
  // moment somebody adds a state to one and not the other.
  it('has the same claim states', () => {
    expect([...LINE_CLAIM_STATES]).toEqual([...WIRE_STATES]);
  });

  it('has the same release reasons', () => {
    expect([...RELEASE_REASONS]).toEqual([...WIRE_REASONS]);
  });
});

describe('line.ruled_out — the event this codebase did not have (T083)', () => {
  const ruledOut = (seq: number, lineKey: string, over: Record<string, unknown> = {}): EdgeTimelineEvent => ({
    seq,
    type: LINE_EVENT_TYPES.ruledOut,
    payload: {
      claimId: `claim-${lineKey}`,
      lineKey,
      statement: `${lineKey} ruled out — the 5xx predates it`,
      humanActorId: 'u-oncall',
      displayName: 'On-call',
      basis: 'human',
      ...over,
    },
  });

  it('folds a ruled-out line, by display name and with the words that were used', () => {
    const [entry] = projectRuledOutLines([ruledOut(4, 'origin-rollback')]);
    expect(entry).toMatchObject({
      seq: 4,
      lineKey: 'origin-rollback',
      claimId: 'claim-origin-rollback',
      by: 'On-call',
      basis: 'human',
    });
    // The STATEMENT, never the bare key: `FrameBrief.disproved` exists so a
    // teammate can stop re-deriving what the room settled, and a key settles
    // nothing they can check.
    expect(entry!.statement).toContain('predates');
  });

  it('is FIRST-WINS on a repeated line, unlike every other fold in this file', () => {
    // Being ruled out is not a state a line moves in and out of. The moment the
    // room learned it is the fact worth keeping, and a replay — or two people
    // concluding the same thing — must not rewrite when that was.
    const entries = projectRuledOutLines([
      ruledOut(4, 'origin-rollback', { statement: 'first conclusion' }),
      ruledOut(9, 'origin-rollback', { statement: 'said again later' }),
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.seq).toBe(4);
    expect(entries[0]!.statement).toBe('first conclusion');
  });

  it('distinguishes a human conclusion from a rejected proposal', () => {
    // Kept apart for the same reason `RELEASE_REASONS` are: the post-incident
    // record has to say whether a person concluded it or a vote did. Phase 6's
    // T102 emits the second form.
    const entries = projectRuledOutLines([
      ruledOut(4, 'a'),
      ruledOut(5, 'b', { basis: 'proposal-rejected', proposalId: 'p-1' }),
    ]);
    expect(entries.map((e) => e.basis)).toEqual(['human', 'proposal-rejected']);
  });

  it('does NOT terminate the claim — ruling out and releasing are different facts', () => {
    const timeline: EdgeTimelineEvent[] = [
      {
        seq: 0,
        type: LINE_EVENT_TYPES.claimed,
        payload: { claimId: 'c1', lineKey: 'origin-rollback', label: 'Origin', humanActorId: 'u-rae', displayName: 'Rae' },
      },
      ruledOut(1, 'origin-rollback'),
    ];
    expect(projectLineClaims(timeline)[0]!.state).toBe('held');
    expect(heldLines(timeline).has('origin-rollback')).toBe(true);
    expect(ruledOutLineKeys(timeline).has('origin-rollback')).toBe(true);
  });

  it('ignores a rule-out with no line key rather than inventing one', () => {
    expect(projectRuledOutLines([{ seq: 3, type: LINE_EVENT_TYPES.ruledOut, payload: {} }])).toEqual([]);
  });
});
