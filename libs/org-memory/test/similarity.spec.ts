// similarity.spec.ts: specs/20261002-second-brain-learning-cycle, review round
// 2026-10-02 (L3). The host's own check for "this lesson says what an existing
// one says", over hand-made vectors: no model, no embedder, fully
// deterministic.
import { TOKEN_OVERLAP_MATCH, automaticMatchReason, compareTexts, cosineDistance, lessonText, relateDraft, tokenOverlap, type MatchCandidate } from '../src/similarity';
import type { ValidatedLearningDraft, ValidatedLesson } from '../src/learning';

const OPTS = { maxDistance: 0.25, evidenceCap: 6 };

function lesson(over: Partial<ValidatedLesson> = {}): ValidatedLesson {
  return {
    lens: 'stability',
    subject: { type: 'service', key: 'checkout-api', label: 'checkout-api' },
    title: 'A database pool size of zero crash-loops checkout-api',
    statement: 'When the database pool size is set to zero, checkout-api fails its startup check and crash-loops.',
    reasoning: 'r',
    evidence: [{ seq: 3, quote: 'q3' }],
    ...over,
  };
}
function draft(lessons: ValidatedLesson[], recommendations: ValidatedLearningDraft['recommendations'] = []): ValidatedLearningDraft {
  return { narrative: [], contributingFactors: [], wentWell: [], lessons, elements: [], relationships: [], recommendations, dropped: 0 };
}
function candidate(entryId: string, vector: number[] | null, over: Partial<MatchCandidate> = {}): MatchCandidate {
  return { entryId, title: `belief ${entryId}`, subjectKey: 'checkout-api', text: 'A zero database pool size crash-loops checkout-api\nSetting the pool size to zero makes checkout-api crash-loop.', vector, ...over };
}

describe('cosineDistance', () => {
  it('is 0 for the same direction, 1 for unrelated, 2 for opposite', () => {
    expect(cosineDistance([1, 0], [2, 0])).toBeCloseTo(0);
    expect(cosineDistance([1, 0], [0, 1])).toBeCloseTo(1);
    expect(cosineDistance([1, 0], [-1, 0])).toBeCloseTo(2);
  });

  it('treats vectors that cannot be compared as unrelated', () => {
    expect(cosineDistance([1, 0], [1, 0, 0])).toBe(1);
    expect(cosineDistance([0, 0], [1, 0])).toBe(1);
    expect(cosineDistance([], [])).toBe(1);
  });
});

describe('tokenOverlap (the fallback when a text could not be embedded)', () => {
  it('is 1 for the same words in another order and case, 0 for nothing shared', () => {
    expect(tokenOverlap('Zero pool size crash-loops checkout', 'checkout crash loops: pool size ZERO')).toBe(1);
    expect(tokenOverlap('zero pool size', 'paging reached the wrong rotation')).toBe(0);
    expect(tokenOverlap('', 'anything')).toBe(0);
  });

  it('ignores stopwords and very short words', () => {
    expect(tokenOverlap('the pool is at zero', 'a pool of zero')).toBe(1);
  });
});

describe('compareTexts', () => {
  it('uses the embeddings when both exist, and the threshold decides', () => {
    expect(compareTexts({ text: 'a', vector: [1, 0] }, { text: 'totally different words', vector: [0.98, 0.2] }, OPTS)).toMatchObject({ near: true, method: 'embedding' });
    expect(compareTexts({ text: 'same words here', vector: [1, 0] }, { text: 'same words here', vector: [0, 1] }, OPTS)).toMatchObject({ near: false, method: 'embedding' });
  });

  it('falls back to shared wording when either side has no embedding', () => {
    const near = compareTexts({ text: 'zero pool size crash loops checkout', vector: null }, { text: 'checkout crash loops zero pool size', vector: [1, 0] }, OPTS);
    expect(near).toEqual({ near: true, distance: 0, method: 'wording' });
    expect(compareTexts({ text: 'zero pool size', vector: null }, { text: 'wrong rotation paged', vector: null }, OPTS).near).toBe(false);
    expect(TOKEN_OVERLAP_MATCH).toBeGreaterThanOrEqual(0.5);
  });
});

describe('relateDraft: a lesson that says what an existing belief says confirms it', () => {
  it('relates a lesson with no relation to the nearest belief about the same subject within the threshold, and says it was automatic', () => {
    const out = relateDraft(draft([lesson()]), [[1, 0]], [candidate('far', [0, 1]), candidate('near', [0.97, 0.24])], OPTS);
    expect(out.lessons[0].relatesTo).toEqual({
      entryId: 'near',
      title: 'belief near',
      relation: 'confirms',
      reason: 'Matched automatically to an existing lesson about the same subject (distance 0.03).',
    });
  });

  it('relates nothing beyond the threshold, and nothing about another subject however close', () => {
    const out = relateDraft(draft([lesson()]), [[1, 0]], [candidate('beyond', [0.7, 0.7]), candidate('other-subject', [1, 0], { subjectKey: 'orders-db' })], OPTS);
    expect(out.lessons[0].relatesTo).toBeUndefined();
  });

  it('never overrides a relation the model named', () => {
    const named = lesson({ relatesTo: { entryId: 'chosen', title: 't', relation: 'contradicts', reason: 'the model said so' } });
    const out = relateDraft(draft([named]), [[1, 0]], [candidate('near', [1, 0])], OPTS);
    expect(out.lessons[0].relatesTo).toMatchObject({ entryId: 'chosen', relation: 'contradicts' });
  });

  it('is deterministic: the closest wins, and a tie goes to the smaller id', () => {
    const cands = [candidate('b', [1, 0]), candidate('a', [1, 0]), candidate('c', [0.99, 0.1])];
    expect(relateDraft(draft([lesson()]), [[1, 0]], cands, OPTS).lessons[0].relatesTo?.entryId).toBe('a');
    expect(relateDraft(draft([lesson()]), [[1, 0]], [...cands].reverse(), OPTS).lessons[0].relatesTo?.entryId).toBe('a');
  });

  it('with no embedding, matches by shared wording and says so', () => {
    const out = relateDraft(
      draft([lesson({ title: 'A zero database pool size crash-loops checkout-api', statement: 'Setting the pool size to zero makes checkout-api crash-loop.' })]),
      [null],
      [candidate('worded', null)],
      OPTS,
    );
    expect(out.lessons[0].relatesTo).toMatchObject({ entryId: 'worded', relation: 'confirms' });
    expect(out.lessons[0].relatesTo?.reason).toMatch(/^Matched automatically .* by shared wording \(distance 0\.\d\d\)\.$/);
  });

  it('matches the same subject however its key is spelled', () => {
    const out = relateDraft(draft([lesson({ subject: { type: 'service', key: 'Checkout API', label: 'x' } })]), [[1, 0]], [candidate('near', [1, 0], { subjectKey: 'checkout_api' })], OPTS);
    expect(out.lessons[0].relatesTo?.entryId).toBe('near');
  });
});

describe('relateDraft: near-identical lessons within one draft', () => {
  const again = lesson({ title: 'checkout-api crash-loops when the pool size is zero', evidence: [{ seq: 5, quote: 'q5' }, { seq: 3, quote: 'q3' }] });
  const different = lesson({ lens: 'response', title: 'Pages for checkout-api reach the wrong rotation', statement: 'The alert routes to the platform rotation.', evidence: [{ seq: 7, quote: 'q7' }] });

  it('keeps the first, folds the later one\'s findings into it, and remaps recommendations', () => {
    const out = relateDraft(
      draft([lesson(), again, different], [
        { kind: 'prevent', title: 'follows the repeat', endState: 'e', priority: 'p1', lessonIndex: 1 },
        { kind: 'detect', title: 'follows the different one', endState: 'e', priority: 'p2', lessonIndex: 2 },
        { kind: 'repair', title: 'follows nothing', endState: 'e', priority: 'p3' },
      ]),
      [[1, 0], [0.99, 0.1], [0, 1]],
      [],
      OPTS,
    );
    expect(out.lessons.map((l) => l.title)).toEqual(['A database pool size of zero crash-loops checkout-api', 'Pages for checkout-api reach the wrong rotation']);
    expect(out.lessons[0].evidence.map((e) => e.seq)).toEqual([3, 5]);
    expect(out.recommendations).toEqual([
      { kind: 'prevent', title: 'follows the repeat', endState: 'e', priority: 'p1', lessonIndex: 0 },
      { kind: 'detect', title: 'follows the different one', endState: 'e', priority: 'p2', lessonIndex: 1 },
      { kind: 'repair', title: 'follows nothing', endState: 'e', priority: 'p3' },
    ]);
  });

  it('two different lessons about the same subject through the same lens both stay (the live-run shape)', () => {
    const a = lesson({ lens: 'response', title: 'The canary gate passes a config that crash-loops checkout-api', statement: 'The canary gate does not exercise the database pool.', evidence: [{ seq: 3, quote: 'q3' }, { seq: 5, quote: 'q5' }] });
    const b = lesson({ lens: 'response', title: 'Pages for checkout-api reach the wrong rotation', statement: 'The alert routes to the platform rotation.', evidence: [{ seq: 5, quote: 'q5' }] });
    expect(relateDraft(draft([a, b]), [[1, 0], [0, 1]], [], OPTS).lessons).toHaveLength(2);
    expect(relateDraft(draft([a, b]), [null, null], [], OPTS).lessons).toHaveLength(2);
  });

  it('a repeat about ANOTHER subject is not a repeat', () => {
    const elsewhere = lesson({ subject: { type: 'service', key: 'orders-db', label: 'orders-db' } });
    expect(relateDraft(draft([lesson(), elsewhere]), [[1, 0], [1, 0]], [], OPTS).lessons).toHaveLength(2);
  });

  it('respects the evidence cap when folding', () => {
    const many = lesson({ evidence: [1, 2, 3, 4, 5, 6].map((seq) => ({ seq, quote: `q${seq}` })) });
    const more = lesson({ title: 'again', evidence: [{ seq: 9, quote: 'q9' }] });
    expect(relateDraft(draft([many, more]), [[1, 0], [1, 0]], [], OPTS).lessons[0].evidence).toHaveLength(6);
  });
});

describe('helpers', () => {
  it('a lesson is compared and embedded as its title, a newline, its statement: what the store embeds for an entry', () => {
    expect(lessonText({ title: 't', statement: 's' })).toBe('t\ns');
  });

  it('the automatic reason carries the distance to two places', () => {
    expect(automaticMatchReason({ near: true, distance: 0.1234, method: 'embedding' })).toBe('Matched automatically to an existing lesson about the same subject (distance 0.12).');
  });
});
