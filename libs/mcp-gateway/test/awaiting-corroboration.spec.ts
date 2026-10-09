// awaiting-corroboration.spec.ts — the brief's "awaiting your corroboration"
// section (story #203 / task #252).
//
// The section is the one part of the brief addressed to the READER rather than
// about the incident, which is exactly why it needs its own suite: it carries
// unestablished statements, and the brief's whole contract is that unestablished
// material stays out of the parts a manager forwards. Half of what follows
// therefore tests what the section must NOT reach.
import {
  AWAITING_MAX,
  GATE_DISABLED_AWAITS,
  NOTHING_AWAITS,
  buildAwaitingCorroboration,
  buildManagerBrief,
  formatDurationMs,
} from '../src/brief';
import { serializeToolResult } from '../src/redact';
import type { AttentionLike, GovernanceItemLike, GovernanceLike } from '../src/types';
import { briefInput, claim, confidenceInputs } from './fixtures';

/** One staged claim awaiting the reader's position. */
function awaited(over: Partial<AttentionLike['votesAwaited'][number]> = {}): AttentionLike['votesAwaited'][number] {
  return {
    claimSeq: 12,
    class: 'causal',
    statement: 'The 13:58 origin rollback is what started the 5xx wave.',
    authoredBy: 'Priya',
    authorIsAgent: false,
    positionsSoFar: 1,
    stale: false,
    ...over,
  };
}

function flagged(over: Partial<AttentionLike['flaggedOwnContext'][number]> = {}): AttentionLike['flaggedOwnContext'][number] {
  return {
    targetSeq: 7,
    targetKind: 'finding',
    state: 'flagged',
    relation: 'authored',
    reason: 'that dashboard is the staging cluster',
    concur: 2,
    dissent: 0,
    ...over,
  };
}

function attention(over: Partial<AttentionLike> = {}): AttentionLike {
  return { votesAwaited: [], flaggedOwnContext: [], ...over };
}

describe('the empty case says WHY it is empty', () => {
  it('reports nothing awaited when the gate is enforcing and nobody is waiting', () => {
    const s = buildAwaitingCorroboration(attention(), true);
    expect(s).toEqual({
      claims: [],
      flaggedYourContext: [],
      omitted: 0,
      note: NOTHING_AWAITS,
      actionableIn: 'war-room',
    });
  });

  it('says the organization does not require corroboration when the gate is off', () => {
    // The shipped default. `projectClaims` admits everything, so `votesAwaited`
    // is empty for a STRUCTURAL reason — "nothing is waiting on you" alone
    // would be true and misleading, and a manager acts differently on each.
    expect(buildAwaitingCorroboration(attention(), false).note).toBe(GATE_DISABLED_AWAITS);
  });

  it('treats a missing projection as nothing awaited rather than an error', () => {
    // A brief that fails to load because its notification section could not be
    // computed is worse than a brief reporting one fewer thing.
    expect(buildAwaitingCorroboration(null, true).note).toBe(NOTHING_AWAITS);
    expect(buildAwaitingCorroboration(undefined, true).claims).toEqual([]);
  });

  it('drops the note the moment there is something to show', () => {
    expect(buildAwaitingCorroboration(attention({ votesAwaited: [awaited()] }), true).note).toBeNull();
    expect(buildAwaitingCorroboration(attention({ flaggedOwnContext: [flagged()] }), true).note).toBeNull();
  });
});

describe('every item is labelled unestablished, on every render', () => {
  const s = buildAwaitingCorroboration(
    attention({ votesAwaited: [awaited({ shortfall: { text: 'Needs 1 more corroboration from a member.' } })] }),
    true,
  );

  it('carries working-theory / staged-claim explicitly', () => {
    expect(s.claims[0].confidence).toBe('working-theory');
    expect(s.claims[0].basis).toBe('staged-claim');
  });

  it('carries the shortfall verbatim — what would actually settle it', () => {
    expect(s.claims[0].shortfall).toBe('Needs 1 more corroboration from a member.');
  });

  it('omits shortfall rather than inventing one when the projection has none', () => {
    const none = buildAwaitingCorroboration(attention({ votesAwaited: [awaited()] }), true);
    expect(none.claims[0]).not.toHaveProperty('shortfall');
  });

  it('always says a position is taken in the war room, not here', () => {
    // This connector reports a request for a vote; it has no tool that casts one.
    expect(s.actionableIn).toBe('war-room');
    expect(buildAwaitingCorroboration(attention(), false).actionableIn).toBe('war-room');
  });
});

describe('what the section carries, and what it refuses to', () => {
  it('carries a staged claim’s statement — you cannot vote on what you cannot read', () => {
    const s = buildAwaitingCorroboration(attention({ votesAwaited: [awaited()] }), true);
    expect(s.claims[0].statement).toContain('origin rollback');
    expect(s.claims[0].authoredBy).toBe('Priya');
    expect(s.claims[0].positionsSoFar).toBe(1);
  });

  it('carries a flagged item’s REASON and never a field that could hold its content', () => {
    // 029/034 hide flagged material from agent context; echoing it back to the
    // reader most likely to act on it would reopen exactly that hole. The
    // guarantee is the key set, not a filter over the values.
    const s = buildAwaitingCorroboration(attention({ flaggedOwnContext: [flagged()] }), true);
    expect(Object.keys(s.flaggedYourContext[0]).sort()).toEqual(
      ['concur', 'dissent', 'reason', 'relation', 'state', 'targetKind', 'targetSeq'].sort(),
    );
    expect(s.flaggedYourContext[0].reason).toBe('that dashboard is the staging cluster');
  });

  it('bounds a long statement to one line', () => {
    const s = buildAwaitingCorroboration(
      attention({ votesAwaited: [awaited({ statement: `${'x'.repeat(400)}\n\nsecond paragraph` })] }),
      true,
    );
    expect(s.claims[0].statement.length).toBeLessThanOrEqual(160);
    expect(s.claims[0].statement).not.toContain('\n');
  });

  it('drops a restored item — a settled outcome awaits nothing', () => {
    const s = buildAwaitingCorroboration(
      attention({ flaggedOwnContext: [flagged({ state: 'restored' }), flagged({ targetSeq: 9, state: 'quarantined' })] }),
      true,
    );
    expect(s.flaggedYourContext.map((f) => f.targetSeq)).toEqual([9]);
    expect(s.omitted).toBe(0); // a filtered item is not "omitted for space"
  });
});

describe('deadlines', () => {
  it('renders the remaining window in the brief’s own vocabulary', () => {
    const s = buildAwaitingCorroboration(
      attention({ votesAwaited: [awaited({ expiresInMs: 8_100_000 })] }), // 2h 15m
      true,
    );
    expect(s.claims[0].expiresIn).toBe('2h 15m');
  });

  it('omits expiresIn entirely when the policy has no decay window', () => {
    const s = buildAwaitingCorroboration(attention({ votesAwaited: [awaited()] }), true);
    expect(s.claims[0]).not.toHaveProperty('expiresIn');
  });

  it('reports a lapsed claim as stale rather than as a negative duration', () => {
    const s = buildAwaitingCorroboration(
      attention({ votesAwaited: [awaited({ expiresInMs: -60_000, stale: true })] }),
      true,
    );
    expect(s.claims[0].expiresIn).toBe('0m');
    expect(s.claims[0].stale).toBe(true);
  });

  it('formats durations without a locale', () => {
    expect(formatDurationMs(0)).toBe('0m');
    expect(formatDurationMs(12 * 60_000)).toBe('12m');
    expect(formatDurationMs(107 * 60_000)).toBe('1h 47m');
    expect(formatDurationMs(4 * 1440 * 60_000 + 5 * 3_600_000)).toBe('4d 5h');
    expect(formatDurationMs(Number.NaN)).toBe('0m');
  });
});

describe('bounded, and honest about it', () => {
  const many = attention({
    votesAwaited: Array.from({ length: 8 }, (_, i) => awaited({ claimSeq: i, statement: `claim ${i}` })),
    flaggedOwnContext: Array.from({ length: 7 }, (_, i) => flagged({ targetSeq: 100 + i })),
  });
  const s = buildAwaitingCorroboration(many, true);

  it('renders at most the cap from each list', () => {
    expect(s.claims).toHaveLength(AWAITING_MAX);
    expect(s.flaggedYourContext).toHaveLength(AWAITING_MAX);
  });

  it('counts everything it left out across BOTH lists', () => {
    expect(s.omitted).toBe(8 - AWAITING_MAX + (7 - AWAITING_MAX));
  });

  it('keeps the head of each list — the projection already sorted by urgency', () => {
    expect(s.claims.map((c) => c.claimSeq)).toEqual([0, 1, 2, 3, 4]);
    expect(s.flaggedYourContext.map((f) => f.targetSeq)).toEqual([100, 101, 102, 103, 104]);
  });
});

describe('the section never leaks into the established half of the brief', () => {
  const view = buildManagerBrief(
    briefInput({
      confidence: confidenceInputs({ gateEnabled: true }),
      claims: [claim({ seq: 5, claimClass: 'causal', statement: 'A CDN origin change is causing the 5xx errors.' })],
      attention: attention({
        votesAwaited: [
          awaited({ claimSeq: 5, statement: 'ZZQ-UNIQUE the database failover is the real cause' }),
        ],
        flaggedOwnContext: [flagged({ reason: 'WWQ-UNIQUE wrong cluster' })],
      }),
    }),
  );

  it('keeps every awaiting statement out of the forwardable paragraph', () => {
    // The structural reason: `buildStakeholderUpdate` is not passed the section
    // at all. This asserts the consequence, so a future refactor that threads it
    // in has to fail a test rather than merely look tidy.
    expect(view.stakeholderUpdate).not.toContain('ZZQ-UNIQUE');
    expect(view.stakeholderUpdate).not.toContain('WWQ-UNIQUE');
  });

  it('does not let an awaited claim populate impact, containment or unknowns', () => {
    expect(view.impact).toEqual({ unknown: true });
    expect(view.containment.detail ?? '').not.toContain('ZZQ-UNIQUE');
    expect(view.unknowns.join(' ')).not.toContain('ZZQ-UNIQUE');
  });

  it('does not duplicate the awaiting claim into workingTheories', () => {
    // workingTheories is projected from `claims`, not from attention — invariant
    // 1 still has exactly one source.
    expect(view.workingTheories.every((t) => !t.statement.includes('ZZQ-UNIQUE'))).toBe(true);
  });

  it('states the reading rule in presentationRules', () => {
    expect(view.presentationRules.some((r) => r.includes('awaitingYourCorroboration'))).toBe(true);
  });

  it('survives the no-raw-identifier serialization gate', () => {
    expect(() => serializeToolResult(view)).not.toThrow();
  });
});

describe('determinism (SC-006)', () => {
  it('yields a byte-identical section for identical state', () => {
    const input = attention({ votesAwaited: [awaited(), awaited({ claimSeq: 13 })], flaggedOwnContext: [flagged()] });
    const a = JSON.stringify(buildAwaitingCorroboration(input, true));
    const b = JSON.stringify(buildAwaitingCorroboration(input, true));
    expect(a).toBe(b);
  });

  it('reads no clock — the same projection renders the same deadline forever', () => {
    // `expiresInMs` arrives already computed against the caller's injected
    // clock; nothing here re-derives it, which is what keeps the brief replayable.
    const input = attention({ votesAwaited: [awaited({ expiresInMs: 900_000 })] });
    expect(buildAwaitingCorroboration(input, true).claims[0].expiresIn).toBe('15m');
  });
});

describe('repointed at the governance projection (Main-Context Governance T029): one tally, the widget’s', () => {
  type Item = GovernanceItemLike;
  const finding = (over: Partial<Item> & { seq: number }): Item => ({
    kind: 'finding',
    state: 'waiting',
    ref: { kind: 'finding', seq: over.seq },
    statement: `claim ${over.seq}`,
    claimClass: 'causal',
    proposer: { displayName: 'Priya', kind: 'member', humanActorId: 'u-priya' },
    positions: [],
    tally: { for: 1, against: 0, required: 2 },
    bar: { kind: 'corroboration', corroborators: 2, requireMember: true, requireHuman: true, contradictions: 0 },
    ...over,
  });
  const governance = (items: Item[], readerHumanActorId = 'u-reader'): GovernanceLike => ({ items, readerHumanActorId });

  it('carries the widget’s tally verbatim, and positionsSoFar is that tally', () => {
    const s = buildAwaitingCorroboration(attention(), true, governance([finding({ seq: 12, tally: { for: 1, against: 1, required: 2 } })]));
    expect(s.claims).toHaveLength(1);
    expect(s.claims[0]).toMatchObject({
      claimSeq: 12,
      tally: { for: 1, against: 1, required: 2 },
      positionsSoFar: 2,
      bar: "needs 2 votes besides the author's, incl. a member",
      confidence: 'working-theory',
      basis: 'staged-claim',
      authoredBy: 'Priya',
      authorIsAgent: false,
    });
  });

  it('lists only what is WAITING on this reader: not their own claim, not one they already positioned on, not an admitted one', () => {
    const s = buildAwaitingCorroboration(
      attention(),
      true,
      governance([
        finding({ seq: 1 }),
        finding({ seq: 2, proposer: { displayName: 'Me', kind: 'member', humanActorId: 'u-reader' } }),
        finding({ seq: 3, positions: [{ by: { humanActorId: 'u-reader', kind: 'member' }, position: 'support' }] }),
        finding({ seq: 4, state: 'in-context' }),
        { ...finding({ seq: 5 }), kind: 'proposal', ref: { kind: 'proposal', proposalId: 'p', openedAtSeq: 5 } },
      ]),
    );
    expect(s.claims.map((c) => c.claimSeq)).toEqual([1]);
  });

  it('keeps what only the attention projection knows — deadline, staleness, shortfall — joined by seq', () => {
    const s = buildAwaitingCorroboration(
      attention({ votesAwaited: [awaited({ claimSeq: 12, expiresInMs: 8_100_000, stale: false, shortfall: { text: 'Needs 1 more corroboration from a member.' } })] }),
      true,
      governance([finding({ seq: 12 })]),
    );
    expect(s.claims[0].expiresIn).toBe('2h 15m');
    expect(s.claims[0].shortfall).toBe('Needs 1 more corroboration from a member.');
    expect(s.claims[0].stale).toBe(false);
  });

  it('the governance fold is the source of membership — an attention-only entry with no waiting item is not listed', () => {
    // The two folds cannot disagree in the connector because only one of them
    // decides what is on the list.
    const s = buildAwaitingCorroboration(attention({ votesAwaited: [awaited({ claimSeq: 99 })] }), true, governance([finding({ seq: 12 })]));
    expect(s.claims.map((c) => c.claimSeq)).toEqual([12]);
  });

  it('keeps the projection’s own order (closest to a decision first) and stays bounded', () => {
    const items = [finding({ seq: 30 }), finding({ seq: 10 }), finding({ seq: 20 }), finding({ seq: 40 }), finding({ seq: 50 }), finding({ seq: 60 })];
    const s = buildAwaitingCorroboration(attention(), true, governance(items));
    expect(s.claims.map((c) => c.claimSeq)).toEqual([30, 10, 20, 40, 50]);
    expect(s.omitted).toBe(1);
  });

  it('without a governance projection the attention-only path is unchanged', () => {
    const legacy = buildAwaitingCorroboration(attention({ votesAwaited: [awaited()] }), true);
    expect(legacy.claims[0]).not.toHaveProperty('tally');
    expect(legacy.claims[0].positionsSoFar).toBe(1);
    expect(buildAwaitingCorroboration(attention({ votesAwaited: [awaited()] }), true, null).claims).toHaveLength(1);
  });

  it('flows through buildManagerBrief and survives the no-raw-identifier gate', () => {
    const view = buildManagerBrief(
      briefInput({
        confidence: confidenceInputs({ gateEnabled: true }),
        governance: governance([finding({ seq: 12, statement: 'ZZQ-UNIQUE the failover is the real cause' })]),
      }),
    );
    expect(view.awaitingYourCorroboration.claims[0].tally).toEqual({ for: 1, against: 0, required: 2 });
    expect(view.stakeholderUpdate).not.toContain('ZZQ-UNIQUE');
    expect(() => serializeToolResult(view)).not.toThrow();
  });
});
