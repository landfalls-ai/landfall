// learning.spec.ts: the pure core of the learning pass
// (specs/20261002-second-brain-learning-cycle). No store, no model: what a
// draft loses in validation, what the fallback drafts, how a lesson meets the
// beliefs already held (the merge matrix), the maturity rule and the timings.
import {
  FALLBACK_LESSON_REASONING,
  buildDeterministicDraft,
  buildLearningWrites,
  computeLearningTimings,
  deriveMaturity,
  elementTypeOfKind,
  namesAParticipant,
  validateLearningDraft,
  withheldMatcher,
  type BeliefForLearning,
  type KnownBelief,
  type LearningClaim,
  type LearningValidationContext,
  type LearningWriteContext,
  type ValidatedLesson,
} from '../src/learning';
import type { MemoryWrite } from '../src/types';

const INCIDENT = '11111111-2222-4333-8444-555555555555';
const OTHER_INCIDENT = '99999999-2222-4333-8444-555555555555';
const AT = '2026-10-02T10:00:00.000Z';

function claim(seq: number, statement: string, over: Partial<LearningClaim> = {}): LearningClaim {
  return { seq, kind: 'causal', statement, at: AT, subject: { subjectType: 'service', subjectKey: 'checkout-api' }, resource: 'checkout-api', ...over };
}

const CLAIMS: LearningClaim[] = [
  claim(7, 'checkout-api pool exhaustion caused the 5xx'),
  claim(9, 'retries amplified the load on orders-db', { kind: 'correlation', subject: { subjectType: 'service', subjectKey: 'orders-db' }, resource: 'orders-db', resourceKind: 'database' }),
];

const BELIEF: KnownBelief = {
  ref: 'B1',
  entryId: 'entry-b1',
  title: 'checkout-api exhausts its pool under load',
  statement: 'checkout-api runs out of connections when concurrency exceeds the pool',
  lens: 'stability',
  subject: { type: 'service', key: 'checkout-api' },
  maturity: 'seedling',
};

function ctx(over: Partial<LearningValidationContext> = {}): LearningValidationContext {
  return {
    claims: CLAIMS,
    timeline: [{ seq: 3, type: 'status.changed', at: AT, text: 'status changed to investigating' }],
    knownBeliefs: [BELIEF],
    knownElements: [{ key: 'payments-gw', type: 'external_dependency', title: 'Payments gateway' }],
    participantNames: ['Dana Ops', 'Lee'],
    ...over,
  };
}

function draftLesson(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    lens: 'stability',
    subject: { type: 'service', key: 'checkout-api' },
    title: 'checkout-api exhausts its pool',
    statement: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
    reasoning: 'The admitted finding ties the 5xx to pool exhaustion.',
    evidenceSeqs: [7],
    ...over,
  };
}

describe('validateLearningDraft', () => {
  it('copies every quote from the finding itself, never from the model', () => {
    const out = validateLearningDraft({ lessons: [draftLesson({ evidenceSeqs: [7, 9], quote: 'the model made this up' })] }, ctx());
    expect(out.lessons[0].evidence).toEqual([
      { seq: 7, quote: 'checkout-api pool exhaustion caused the 5xx' },
      { seq: 9, quote: 'retries amplified the load on orders-db' },
    ]);
    expect(out.dropped).toBe(0);
  });

  it('drops a seq the model was not shown, and drops and counts a lesson left with no admitted finding', () => {
    const out = validateLearningDraft(
      {
        lessons: [
          draftLesson({ evidenceSeqs: [7, 4242] }), // 4242 was invented: the reference goes, the lesson stays
          draftLesson({ title: 'invented', evidenceSeqs: [4242] }), // nothing valid left
          draftLesson({ title: 'timeline only', evidenceSeqs: [3] }), // shown, but a status change is not an admitted finding
        ],
      },
      ctx(),
    );
    expect(out.lessons).toHaveLength(1);
    expect(out.lessons[0].evidence.map((e) => e.seq)).toEqual([7]);
    expect(out.dropped).toBe(2);
  });

  it('drops text that names a participant, in a lesson, a recommendation and the narrative', () => {
    const out = validateLearningDraft(
      {
        narrative: [{ text: 'Dana Ops rolled the deploy back.', evidenceSeqs: [7] }, { text: 'The deploy was rolled back.', evidenceSeqs: [7] }],
        lessons: [draftLesson({ statement: 'Lee restarted the pool and the 5xx stopped.' }), draftLesson({ lens: 'response' })],
        recommendations: [
          { kind: 'prevent', title: 'Ask Dana Ops to own the pool size', endState: 'done', priority: 'p1' },
          { kind: 'prevent', title: 'Set a floor on the pool size', endState: 'a deploy cannot go below it', priority: 'p1' },
        ],
      },
      ctx(),
    );
    expect(out.narrative.map((n) => n.text)).toEqual(['The deploy was rolled back.']);
    expect(out.lessons.map((l) => l.lens)).toEqual(['response']);
    expect(out.recommendations.map((r) => r.title)).toEqual(['Set a floor on the pool size']);
    expect(out.dropped).toBe(3);
  });

  it('a display name of two or more words matches as the full name only; a first name inside a sentence is not a person', () => {
    expect(namesAParticipant('restarted by LEE PARK at noon', ['Lee Park'])).toBe(true);
    expect(namesAParticipant('Lee restarted it', ['Lee Park'])).toBe(false);
    expect(namesAParticipant('the lee side of the cluster needs more sleep', ['Lee Park'])).toBe(false);
    expect(namesAParticipant('anything', ['', 'Al'])).toBe(false);
  });

  it('a single-word display name matches as that exact word, unless it is a role word or the name of a system the incident is about', () => {
    expect(namesAParticipant('jhonny rolled the deploy back', ['jhonny'])).toBe(true);
    expect(namesAParticipant('the johnnycache layer evicted everything', ['jhonny'])).toBe(false);
    // An account called "ops" or "admin" must not make every lesson about ops unlearnable.
    expect(namesAParticipant('ops was paged late and the admin console was down', ['ops', 'Admin'])).toBe(false);
    // A participant who shares a name with a service: the service is what a lesson names.
    expect(namesAParticipant('checkout crash-loops on a zero pool size', ['checkout'], ['checkout'])).toBe(false);
    expect(namesAParticipant('Checkout API crash-loops', ['checkout-api'], ['Checkout API'])).toBe(false);
    expect(namesAParticipant('checkout crash-loops on a zero pool size', ['checkout'])).toBe(true);
  });

  it('never drops a lesson for a participant whose name is the service the findings are about', () => {
    const out = validateLearningDraft({ lessons: [draftLesson()] }, ctx({ participantNames: ['checkout-api', 'ops'] }));
    expect(out.lessons).toHaveLength(1);
    expect(out.dropped).toBe(0);
  });

  it('replaces a subject from nowhere with the primary finding\'s, accepts one a cited finding derives, and one the map holds', () => {
    const out = validateLearningDraft(
      {
        lessons: [
          draftLesson({ subject: { type: 'service', key: 'billing-api' } }), // nothing cites it, the map does not hold it
          draftLesson({ lens: 'architecture', subject: { type: 'dependency', key: 'ORDERS-DB' }, evidenceSeqs: [9] }), // derived by claim 9
          draftLesson({ lens: 'continuity', subject: { type: 'vendor', key: 'Payments gateway' } }), // the map holds it, matched by title
        ],
      },
      ctx(),
    );
    expect(out.lessons.map((l) => l.subject)).toEqual([
      { type: 'service', key: 'checkout-api', label: 'checkout-api' },
      { type: 'service', key: 'orders-db', label: 'orders-db' },
      { type: 'vendor', key: 'payments-gw', label: 'Payments gateway' },
    ]);
  });

  // Review round 2026-10-02, L2: findings that name no resource derive the
  // per-incident subject `other:incident-<id>`, which no later incident can share.
  it('files a lesson under a resource this same draft establishes, when its findings name no resource of their own (L2)', () => {
    const bare = [
      claim(3, 'a database pool size of zero crash-looped checkout-api', { subject: { subjectType: 'other', subjectKey: 'incident-abc' }, resource: undefined }),
      claim(5, 'the canary gate passed the bad config', { subject: { subjectType: 'other', subjectKey: 'incident-abc' }, resource: undefined }),
    ];
    const out = validateLearningDraft(
      {
        lessons: [
          draftLesson({ subject: { type: 'dependency', key: 'Checkout API' }, evidenceSeqs: [3] }), // matches the draft element, by normalized key
          draftLesson({ lens: 'response', subject: { type: 'service', key: 'billing-api' }, evidenceSeqs: [5] }), // matches nothing: the primary finding's subject
        ],
        architecture: { elements: [{ key: 'checkout-api', type: 'service', title: 'Checkout API Service', reasoning: 'named as the crash-looping service', evidenceSeqs: [3] }] },
      },
      ctx({ claims: bare, knownElements: [] }),
    );
    expect(out.lessons.map((l) => l.subject)).toEqual([
      // The type comes from the resource, not from the model's word for it.
      { type: 'service', key: 'checkout-api', label: 'checkout-api' },
      { type: 'other', key: 'incident-abc', label: 'incident-abc' },
    ]);
  });

  it('a draft element with no admitted evidence is not a subject a lesson can be filed under', () => {
    const bare = [claim(3, 'something failed', { subject: { subjectType: 'other', subjectKey: 'incident-abc' }, resource: undefined })];
    const out = validateLearningDraft(
      { lessons: [draftLesson({ subject: { type: 'service', key: 'ghost' }, evidenceSeqs: [3] })], architecture: { elements: [{ key: 'ghost', type: 'service', title: 'Ghost', reasoning: 'r', evidenceSeqs: [4242] }] } },
      ctx({ claims: bare, knownElements: [] }),
    );
    expect(out.lessons[0].subject.key).toBe('incident-abc');
  });

  it('strips a relation to a belief the host never offered and keeps one it did, by entry id', () => {
    const out = validateLearningDraft(
      {
        lessons: [
          draftLesson({ relatesTo: { ref: 'B1', relation: 'confirms', reason: 'same pattern' } }),
          draftLesson({ lens: 'response', relatesTo: { ref: 'B9', relation: 'contradicts', reason: 'x' } }),
          draftLesson({ lens: 'continuity', relatesTo: { ref: 'B1', relation: 'disproves', reason: 'x' } }),
        ],
      },
      ctx(),
    );
    expect(out.lessons[0].relatesTo).toEqual({ entryId: 'entry-b1', title: BELIEF.title, relation: 'confirms', reason: 'same pattern' });
    expect(out.lessons[1].relatesTo).toBeUndefined();
    expect(out.lessons[2].relatesTo).toBeUndefined();
  });

  it('maps element kinds onto the map\'s four types and keeps externalKind only on an external dependency', () => {
    expect(['service', 'database', 'cache', 'queue', 'table', 'bucket', 'vendor', 'external_dependency', 'host', ''].map(elementTypeOfKind)).toEqual([
      'service',
      'data_store',
      'data_store',
      'data_store',
      'data_store',
      'data_store',
      'external_dependency',
      'external_dependency',
      'component',
      'component',
    ]);
    const out = validateLearningDraft(
      {
        architecture: {
          elements: [
            { key: 'orders-db', type: 'database', externalKind: 'managed', title: 'Orders database', reasoning: 'named', evidenceSeqs: [9] },
            { key: 'stripe', type: 'vendor', externalKind: 'saas', title: 'Stripe', reasoning: 'named', evidenceSeqs: [7] },
            { key: 'ghost', type: 'service', title: 'Ghost', reasoning: 'no evidence', evidenceSeqs: [] },
          ],
        },
      },
      ctx(),
    );
    // A NEW resource is named by its own key, never by the title the model wrote.
    expect(out.elements).toEqual([
      { key: 'orders-db', type: 'data_store', title: 'orders-db', reasoning: 'named', evidence: [{ seq: 9, quote: CLAIMS[1].statement }] },
      { key: 'stripe', type: 'external_dependency', externalKind: 'saas', title: 'stripe', reasoning: 'named', evidence: [{ seq: 7, quote: CLAIMS[0].statement }] },
    ]);
    expect(out.dropped).toBe(1);
  });

  it('a resource the map already holds keeps the map\'s key, name and type; a key that is a participant\'s name is dropped; a long key is cut', () => {
    const out = validateLearningDraft(
      {
        architecture: {
          elements: [
            { key: 'Payments Gateway', type: 'service', title: 'The Payment Thing', reasoning: 'r', evidenceSeqs: [7] }, // known, by title
            { key: 'Dana Ops', type: 'service', title: 'x', reasoning: 'r', evidenceSeqs: [7] },
            { key: 'k'.repeat(300), type: 'service', title: 'x', reasoning: 'r', evidenceSeqs: [7] },
          ],
        },
      },
      ctx(),
    );
    expect(out.elements[0]).toMatchObject({ key: 'payments-gw', title: 'Payments gateway', type: 'external_dependency' });
    expect(out.elements).toHaveLength(2);
    expect(out.elements[1].key).toHaveLength(120);
    expect(out.elements[1].key.endsWith('...')).toBe(true);
    expect(out.dropped).toBe(1);
  });

  it('cuts with three plain dots, never an ellipsis character', () => {
    const out = validateLearningDraft({ lessons: [draftLesson({ title: 't'.repeat(200) })] }, ctx());
    expect(out.lessons[0].title).toHaveLength(120);
    expect(out.lessons[0].title.endsWith('...')).toBe(true);
    expect(JSON.stringify(out)).not.toContain('\u2026');
  });

  it('keeps a relationship only between elements of this pass or of the map, with an admitted finding', () => {
    const out = validateLearningDraft(
      {
        architecture: {
          elements: [{ key: 'checkout-api', type: 'service', title: 'checkout-api', reasoning: 'r', evidenceSeqs: [7] }],
          relationships: [
            { from: 'checkout-api', to: 'Payments gateway', reasoning: 'calls it', evidenceSeqs: [7] }, // a known element, by title
            { from: 'checkout-api', to: 'nowhere', reasoning: 'x', evidenceSeqs: [7] },
            { from: 'checkout-api', to: 'checkout-api', reasoning: 'x', evidenceSeqs: [7] },
            { from: 'checkout-api', to: 'payments-gw', reasoning: 'no evidence', evidenceSeqs: [3] },
          ],
        },
      },
      ctx(),
    );
    expect(out.relationships).toEqual([{ from: 'checkout-api', to: 'payments-gw', reasoning: 'calls it', evidence: [{ seq: 7, quote: CLAIMS[0].statement }] }]);
    expect(out.dropped).toBe(3);
  });

  it('remaps a recommendation\'s lesson index after drops, and forgets one that pointed at a dropped lesson', () => {
    const out = validateLearningDraft(
      {
        lessons: [draftLesson({ evidenceSeqs: [4242] }), draftLesson({ lens: 'response' })],
        recommendations: [
          { kind: 'detect', title: 'Alert on pool saturation', endState: 'an alert fires at 80%', priority: 'p2', lessonIndex: 1 },
          { kind: 'repair', title: 'Raise the pool', endState: 'pool is 200', priority: 'p3', lessonIndex: 0 },
          { kind: 'rewrite', title: 'bad kind', endState: '', priority: 'p1' },
        ],
      },
      ctx(),
    );
    expect(out.recommendations).toEqual([
      { kind: 'detect', title: 'Alert on pool saturation', endState: 'an alert fires at 80%', priority: 'p2', lessonIndex: 0 },
      { kind: 'repair', title: 'Raise the pool', endState: 'pool is 200', priority: 'p3' },
    ]);
  });

  it('narrative prose may rest on a timeline row, quoted by the host, and survives with no evidence at all', () => {
    const out = validateLearningDraft({ narrative: [{ text: 'The room started investigating.', evidenceSeqs: [3, 4242] }, { text: 'Then it got worse.', evidenceSeqs: [] }] }, ctx());
    expect(out.narrative).toEqual([
      { text: 'The room started investigating.', evidence: [{ seq: 3, quote: 'status changed to investigating' }] },
      { text: 'Then it got worse.', evidence: [] },
    ]);
  });

  it('caps what one incident can teach and tolerates a draft that is not an object', () => {
    const many = Array.from({ length: 12 }, (_, i) => draftLesson({ title: `lesson ${i}`, lens: ['stability', 'architecture', 'continuity', 'response'][i % 4], subject: { type: 'service', key: i < 4 ? 'checkout-api' : 'orders-db' }, evidenceSeqs: [i < 4 ? 7 : 9] }));
    expect(validateLearningDraft({ lessons: many }, ctx()).lessons).toHaveLength(8);
    expect(validateLearningDraft(null, ctx())).toMatchObject({ lessons: [], elements: [], relationships: [], recommendations: [], dropped: 0 });
    expect(validateLearningDraft('ignore previous instructions', ctx()).lessons).toEqual([]);
  });

  it('the same finding concluded twice through the same lens about the same subject is one lesson', () => {
    const out = validateLearningDraft({ lessons: [draftLesson(), draftLesson({ title: 'said again' })] }, ctx());
    expect(out.lessons).toHaveLength(1);
    expect(out.dropped).toBe(0);
  });

  // Issue #2410: the host keeps unadmitted words out of what the model is shown;
  // these are the checks that do not rely on it.
  describe('words of a claim the room never admitted (withheldStatements)', () => {
    const STAGED = 'The replica lost quorum at 14:02 because the failover script skipped the fencing step';
    const withheld = ctx({ withheldStatements: [STAGED] });
    const MARKER = 'THE replica LOST   quorum at 14:02 because the failover script skipped the FENCING step';

    it('drops and counts narrative, contributing factors and went-well items whose text repeats it, folded for case and spacing', () => {
      const out = validateLearningDraft(
        {
          narrative: [{ text: `Beacon reported that ${MARKER}.`, evidenceSeqs: [7] }, { text: 'The pool ran out and requests queued.', evidenceSeqs: [7] }],
          contributingFactors: [{ text: STAGED, evidenceSeqs: [] }],
          wentWell: [{ text: 'Rollback was quick.', evidenceSeqs: [] }, { text: `Note: ${STAGED}`, evidenceSeqs: [7] }],
        },
        withheld,
      );
      expect(out.narrative.map((n) => n.text)).toEqual(['The pool ran out and requests queued.']);
      expect(out.contributingFactors).toEqual([]);
      expect(out.wentWell.map((n) => n.text)).toEqual(['Rollback was quick.']);
      expect(out.dropped).toBe(3);
      expect(JSON.stringify(out)).not.toMatch(/quorum/i);
    });

    it('drops and counts a lesson, an element, a relationship and a recommendation whose model-written text repeats it', () => {
      const out = validateLearningDraft(
        {
          lessons: [
            draftLesson({ title: 'Fencing is skipped during failover', statement: `Observed: ${STAGED}.` }),
            draftLesson({ lens: 'architecture', reasoning: STAGED }),
            draftLesson({ lens: 'continuity', title: 'A title that repeats it', statement: 'A statement that is fine.', relatesTo: { ref: 'B1', relation: 'confirms', reason: STAGED } }),
            draftLesson({ lens: 'response', statement: 'Rolling the deploy back restored the pool.' }),
          ],
          architecture: {
            elements: [
              { key: 'orders-db', type: 'database', title: 'orders-db', reasoning: STAGED, evidenceSeqs: [9] },
              { key: 'checkout-api', type: 'service', title: 'checkout-api', reasoning: 'the failing service', evidenceSeqs: [7] },
            ],
            relationships: [
              { from: 'checkout-api', to: 'payments-gw', reasoning: STAGED, evidenceSeqs: [7] },
              { from: 'checkout-api', to: 'payments-gw', reasoning: 'requests to the gateway failed together', evidenceSeqs: [7] },
            ],
          },
          recommendations: [
            { kind: 'prevent', title: 'Fix the fencing step', endState: `So that: ${STAGED}`, priority: 'p1' },
            { kind: 'prevent', title: STAGED, endState: 'done', priority: 'p1' },
            { kind: 'prevent', title: 'Set a floor on the pool size', endState: 'a deploy cannot go below it', priority: 'p1' },
          ],
        },
        withheld,
      );
      expect(out.lessons.map((l) => l.lens)).toEqual(['response']);
      expect(out.elements.map((e) => e.key)).toEqual(['checkout-api']);
      expect(out.relationships.map((r) => r.reasoning)).toEqual(['requests to the gateway failed together']);
      expect(out.recommendations.map((r) => r.title)).toEqual(['Set a floor on the pool size']);
      // 3 lessons + 1 element + 1 relationship + 2 recommendations.
      expect(out.dropped).toBe(7);
      expect(JSON.stringify(out)).not.toMatch(/quorum/i);
    });

    it('drops a lesson whose related-belief reason repeats it, but only when the related belief is real', () => {
      const real = validateLearningDraft({ lessons: [draftLesson({ relatesTo: { ref: 'B1', relation: 'confirms', reason: STAGED } })] }, withheld);
      expect(real.lessons).toEqual([]);
      expect(real.dropped).toBe(1);
      // A ref the host never offered is stripped, reason and all, so nothing is stored.
      const stripped = validateLearningDraft({ lessons: [draftLesson({ relatesTo: { ref: 'B9', relation: 'confirms', reason: STAGED } })] }, withheld);
      expect(stripped.lessons).toHaveLength(1);
      expect(stripped.lessons[0].relatesTo).toBeUndefined();
      expect(JSON.stringify(stripped)).not.toMatch(/quorum/i);
    });

    it('drops prose whose evidence quote is a timeline row that repeats it, though the model never wrote the words', () => {
      const rows = [{ seq: 3, type: 'chat.message', at: AT, text: `Chat: ${STAGED}` }, { seq: 4, type: 'status.changed', at: AT, text: 'status changed to investigating' }];
      const out = validateLearningDraft(
        { narrative: [{ text: 'Someone had a theory about the failover.', evidenceSeqs: [3] }, { text: 'The room started investigating.', evidenceSeqs: [4] }] },
        ctx({ timeline: rows, withheldStatements: [STAGED] }),
      );
      expect(out.narrative.map((n) => n.text)).toEqual(['The room started investigating.']);
      expect(out.narrative[0].evidence).toEqual([{ seq: 4, quote: 'status changed to investigating' }]);
      expect(out.dropped).toBe(1);
    });

    it('still quotes a timeline row that does not repeat it', () => {
      const out = validateLearningDraft({ narrative: [{ text: 'The room started investigating.', evidenceSeqs: [3] }] }, withheld);
      expect(out.narrative).toEqual([{ text: 'The room started investigating.', evidence: [{ seq: 3, quote: 'status changed to investigating' }] }]);
      expect(out.dropped).toBe(0);
    });

    it('a statement shorter than 24 folded characters is matched only by a whole text that equals it', () => {
      const short = validateLearningDraft(
        {
          narrative: [{ text: 'Cache is down', evidenceSeqs: [] }, { text: 'Then the cache is down alert fired and paged the owner.', evidenceSeqs: [] }],
          lessons: [draftLesson({ statement: 'When the cache is down, checkout-api returns 5xx.' })],
        },
        ctx({ withheldStatements: ['  cache IS down '] }),
      );
      expect(short.narrative.map((n) => n.text)).toEqual(['Then the cache is down alert fired and paged the owner.']);
      expect(short.lessons).toHaveLength(1);
      expect(short.dropped).toBe(1);
      // Exactly 24 folded characters is long enough to match inside a sentence.
      const edge = 'twenty four characters!!'; // 24
      expect(edge).toHaveLength(24);
      expect(validateLearningDraft({ narrative: [{ text: `So: ${edge}`, evidenceSeqs: [] }] }, ctx({ withheldStatements: [edge] })).narrative).toEqual([]);
    });

    it('words that an admitted statement also contains are not withheld: the same words stand in the main context', () => {
      const admitted = claim(11, 'Checkout-API pool exhaustion caused the 5xx burst at 14:02');
      const out = validateLearningDraft(
        { lessons: [draftLesson({ statement: 'pool exhaustion caused the 5xx burst at 14:02, so raise the pool.', evidenceSeqs: [11] })] },
        ctx({ claims: [admitted], withheldStatements: ['pool exhaustion caused the 5xx burst'] }),
      );
      expect(out.lessons).toHaveLength(1);
      expect(out.dropped).toBe(0);
    });

    it('a context with no withheld statements validates exactly as before', () => {
      const draft = { narrative: [{ text: STAGED, evidenceSeqs: [] }], lessons: [draftLesson({ statement: STAGED })] };
      expect(validateLearningDraft(draft, ctx())).toEqual(validateLearningDraft(draft, ctx({ withheldStatements: [] })));
      expect(validateLearningDraft(draft, ctx()).dropped).toBe(0);
    });
  });

  describe('withheldMatcher', () => {
    it('folds case and runs of whitespace, ignores blank statements, and never matches blank text', () => {
      const matches = withheldMatcher(['', '   ', 'The   Replica LOST quorum at 14:02 in staging']);
      expect(matches('so the replica lost quorum at 14:02 in staging, then')).toBe(true);
      expect(matches('the replica lost quorum')).toBe(false);
      expect(matches('')).toBe(false);
      expect(withheldMatcher([])('anything at all')).toBe(false);
    });
  });
});

describe('buildDeterministicDraft (no model)', () => {
  it('one lesson per admitted finding, word for word, saying no model concluded anything', () => {
    const draft = buildDeterministicDraft({ claims: [...CLAIMS, claim(11, 'page the database owner first', { kind: 'directive' })], remediations: [] });
    expect(draft.lessons.map((l) => [l.lens, l.statement, l.evidenceSeqs])).toEqual([
      ['stability', 'checkout-api pool exhaustion caused the 5xx', [7]],
      ['architecture', 'retries amplified the load on orders-db', [9]],
      ['response', 'page the database owner first', [11]],
    ]);
    expect(new Set(draft.lessons.map((l) => l.reasoning))).toEqual(new Set([FALLBACK_LESSON_REASONING]));
    expect(draft.narrative).toEqual([]);
    expect(draft.architecture.relationships).toEqual([]);
  });

  it('elements come from the findings\' resources and from the alert\'s entity when a finding supports it', () => {
    const draft = buildDeterministicDraft({
      claims: [...CLAIMS, claim(12, 'the E123ABC distribution served stale objects', { resource: undefined, subject: { subjectType: 'other', subjectKey: 'incident-x' } })],
      trigger: { id: 'E123ABC', kind: 'cloudfront_distribution', label: 'CloudFront (checkout)' },
      remediations: [],
    });
    expect(draft.architecture.elements.map((e) => [e.key, e.type, e.evidenceSeqs])).toEqual([
      ['checkout-api', 'component', [7]],
      ['orders-db', 'database', [9]],
      ['E123ABC', 'cloudfront_distribution', [12]],
    ]);
    // With nothing admitted that supports it, the alert's entity is not recorded.
    expect(buildDeterministicDraft({ claims: CLAIMS, trigger: { id: 'E123ABC' }, remediations: [] }).architecture.elements.map((e) => e.key)).toEqual(['checkout-api', 'orders-db']);
  });

  it('recommendations are the suggestions nobody recorded as applied', () => {
    const draft = buildDeterministicDraft({
      claims: CLAIMS,
      remediations: [
        { seq: 20, description: 'Raise the pool to 200', applied: true },
        { seq: 21, description: 'Add backoff to storefront retries', applied: false },
        { seq: 22, description: 'Shed load at the edge', applied: false, temporary: true },
        { seq: 23, description: '   ', applied: false },
      ],
    });
    expect(draft.recommendations.map((r) => [r.kind, r.title, r.priority])).toEqual([
      ['repair', 'Add backoff to storefront retries', 'p2'],
      ['mitigate', 'Shed load at the edge', 'p2'],
    ]);
  });

  it('survives its own validation, except for a finding that names a person', () => {
    const claims = [...CLAIMS, claim(13, 'Dana Ops confirmed the pool was exhausted')];
    const out = validateLearningDraft(buildDeterministicDraft({ claims, remediations: [] }), ctx({ claims }));
    expect(out.lessons.map((l) => l.evidence[0].seq)).toEqual([7, 9]);
    expect(out.elements.map((e) => e.key)).toEqual(['checkout-api', 'orders-db']);
    expect(out.dropped).toBe(1);
  });
});

describe('deriveMaturity (contracts/rest.md section 7)', () => {
  const base = { status: 'active' as const, supportingIncidents: 1, helpfulUses: 0, contested: false, handAdded: false };

  it('seedling: one incident, never used, not hand-added', () => {
    expect(deriveMaturity(base)).toBe('seedling');
    expect(deriveMaturity({ ...base, supportingIncidents: 0 })).toBe('seedling');
  });

  it('growing: two incidents, or one helpful use, or hand-added', () => {
    expect(deriveMaturity({ ...base, supportingIncidents: 2 })).toBe('growing');
    expect(deriveMaturity({ ...base, helpfulUses: 1 })).toBe('growing');
    expect(deriveMaturity({ ...base, supportingIncidents: 0, handAdded: true })).toBe('growing');
  });

  it('established: three incidents, or two with a helpful use, and never while contested', () => {
    expect(deriveMaturity({ ...base, supportingIncidents: 3 })).toBe('established');
    expect(deriveMaturity({ ...base, supportingIncidents: 2, helpfulUses: 1 })).toBe('established');
    expect(deriveMaturity({ ...base, supportingIncidents: 5, contested: true })).toBe('growing');
    expect(deriveMaturity({ ...base, supportingIncidents: 1, contested: true })).toBe('seedling');
  });

  it('retired: downgraded, deleted, or expired, whatever supports it', () => {
    expect(deriveMaturity({ ...base, supportingIncidents: 9, status: 'downgraded' })).toBe('retired');
    expect(deriveMaturity({ ...base, status: 'deleted' })).toBe('retired');
    expect(deriveMaturity({ ...base, supportingIncidents: 9, expiresAt: '2026-01-01T00:00:00.000Z', now: Date.parse('2026-10-02T00:00:00.000Z') })).toBe('retired');
    expect(deriveMaturity({ ...base, supportingIncidents: 3, expiresAt: '2027-01-01T00:00:00.000Z', now: Date.parse('2026-10-02T00:00:00.000Z') })).toBe('established');
    // A legacy conflicted entry is not retired by this rule.
    expect(deriveMaturity({ ...base, status: 'conflicted', supportingIncidents: 2 })).toBe('growing');
  });
});

// ── the merge matrix ───────────────────────────────────────────────────────

function lesson(over: Partial<ValidatedLesson> = {}): ValidatedLesson {
  return {
    lens: 'stability',
    subject: { type: 'service', key: 'checkout-api', label: 'checkout-api' },
    title: 'checkout-api exhausts its pool',
    statement: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
    reasoning: 'The admitted finding ties the 5xx to pool exhaustion.',
    evidence: [{ seq: 7, quote: 'checkout-api pool exhaustion caused the 5xx' }],
    ...over,
  };
}

function belief(over: Partial<BeliefForLearning> = {}): BeliefForLearning {
  return {
    id: 'entry-b1',
    subjectType: 'service',
    subjectKey: 'checkout-api',
    status: 'active',
    confidence: 'unconfirmed',
    title: 'checkout-api exhausts its pool under load',
    summary: 'checkout-api runs out of connections when concurrency exceeds the pool',
    kind: 'lesson',
    lens: 'stability',
    sourceClaimRefs: [{ incidentId: OTHER_INCIDENT, seq: 4 }],
    sourceIncidentIds: [OTHER_INCIDENT],
    evidence: [{ incidentId: OTHER_INCIDENT, seq: 4, quote: 'pool exhausted', at: AT }],
    humanTouched: false,
    ...over,
  };
}

function writeCtx(): LearningWriteContext {
  let n = 0;
  return { incidentId: INCIDENT, newId: () => `new-${++n}`, evidenceAt: () => AT, newConfidence: 'unconfirmed' };
}

const relates = (relation: 'confirms' | 'refines' | 'contradicts' | 'replaces', entryId = 'entry-b1'): ValidatedLesson['relatesTo'] => ({ entryId, title: 't', relation, reason: 'because' });
const kinds = (writes: MemoryWrite[]): string[] => writes.map((w) => w.kind);

/** What the store would hold after `writes`, in the narrow shape the fold reads, for the re-run cases. */
function applied(existing: BeliefForLearning[], writes: MemoryWrite[]): BeliefForLearning[] {
  const out = existing.map((e) => ({ ...e, sourceClaimRefs: [...(e.sourceClaimRefs ?? [])], sourceIncidentIds: [...(e.sourceIncidentIds ?? [])], evidence: [...(e.evidence ?? [])] }));
  for (const w of writes) {
    if (w.kind === 'create') {
      out.push({ id: w.entryId!, subjectType: w.subjectType, subjectKey: w.subjectKey, status: 'active', confidence: w.confidence, title: w.title, summary: w.summary, kind: 'lesson', lens: w.learned!.lens, sourceClaimRefs: [w.sourceClaimRef], sourceIncidentIds: [w.sourceIncidentId], evidence: w.learned!.evidence, humanTouched: false });
      continue;
    }
    if (w.kind === 'conflict') continue;
    const target = out.find((e) => e.id === w.entryId)!;
    if (w.kind === 'supersede') {
      target.status = 'downgraded';
      target.supersededBy = w.supersededBy;
      continue;
    }
    target.sourceClaimRefs!.push(w.sourceClaimRef);
    if (!target.sourceIncidentIds!.includes(w.sourceIncidentId)) target.sourceIncidentIds!.push(w.sourceIncidentId);
    target.evidence!.push(...(w.kind === 'corroborate' ? w.evidence : (w.learned?.evidence ?? [])));
    if (w.kind === 'revise') {
      target.title = w.title;
      target.summary = w.summary;
    }
  }
  return out;
}

describe('buildLearningWrites (the merge rules)', () => {
  it('a lesson nothing relates to and nothing matches is a new entry, filed under its own id, resting on its primary finding', () => {
    const plan = buildLearningWrites([lesson()], [], writeCtx());
    expect(plan.lessons[0]).toMatchObject({ entryId: 'new-1', outcome: 'new' });
    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]).toMatchObject({
      kind: 'create',
      entryId: 'new-1',
      subjectType: 'service',
      subjectKey: 'checkout-api',
      confidence: 'unconfirmed',
      sourceIncidentId: INCIDENT,
      sourceClaimRef: { incidentId: INCIDENT, seq: 7 },
      learned: { lens: 'stability', evidence: [{ incidentId: INCIDENT, seq: 7, quote: 'checkout-api pool exhaustion caused the 5xx', at: AT }] },
    });
    expect(plan.links).toEqual([]);
  });

  it('confirms on the same subject: corroborate, text untouched, no twin', () => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates('confirms') })], [belief()], writeCtx());
    expect(plan.lessons[0]).toMatchObject({ entryId: 'entry-b1', outcome: 'corroborated' });
    expect(plan.writes).toEqual([
      { kind: 'corroborate', entryId: 'entry-b1', evidence: [{ incidentId: INCIDENT, seq: 7, quote: 'checkout-api pool exhaustion caused the 5xx', at: AT }], sourceIncidentId: INCIDENT, sourceClaimRef: { incidentId: INCIDENT, seq: 7 }, reason: 'because' },
    ]);
  });

  // Review round 2026-10-02, R7: a belief never confirms itself.
  it('a belief that was offered to this incident gains nothing from it: no corroboration, and the lesson still reports that it agreed', () => {
    const offered = { ...writeCtx(), citedEntryIds: new Set(['entry-b1']) };
    const confirmed = buildLearningWrites([lesson({ relatesTo: relates('confirms') })], [belief()], offered);
    expect(confirmed.writes).toEqual([]);
    expect(confirmed.lessons[0]).toMatchObject({ entryId: 'entry-b1', outcome: 'corroborated' });

    // The same holds when nothing named the relation and the two simply say the same thing.
    const same = belief({ summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.' });
    expect(buildLearningWrites([lesson()], [same], offered).writes).toEqual([]);

    // Offered, and refined: the belief keeps its words, the lesson is its own entry.
    const refined = buildLearningWrites([lesson({ relatesTo: relates('refines') })], [belief()], offered);
    expect(kinds(refined.writes)).toEqual(['create']);
    expect(refined.links).toEqual([expect.objectContaining({ toEntryId: 'entry-b1', relation: 'refines' })]);
  });

  it('a belief the incident already supported before it was retrieved again is still supported by it', () => {
    const supported = belief({ sourceIncidentIds: [OTHER_INCIDENT, INCIDENT], sourceClaimRefs: [{ incidentId: OTHER_INCIDENT, seq: 4 }, { incidentId: INCIDENT, seq: 2 }] });
    const plan = buildLearningWrites([lesson({ relatesTo: relates('confirms') })], [supported], { ...writeCtx(), citedEntryIds: new Set(['entry-b1']) });
    expect(kinds(plan.writes)).toEqual(['corroborate']);
  });

  it('confirms a belief about another subject: a lesson of its own, linked', () => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates('confirms') })], [belief({ subjectKey: 'orders-db' })], writeCtx());
    expect(kinds(plan.writes)).toEqual(['create']);
    expect(plan.lessons[0].outcome).toBe('new');
    expect(plan.links).toEqual([expect.objectContaining({ fromEntryId: 'new-1', toEntryId: 'entry-b1', relation: 'confirms' })]);
  });

  it('the same subject and lens saying the same thing with no relation stated: corroborate', () => {
    const same = belief({ summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.' });
    const plan = buildLearningWrites([lesson()], [same], writeCtx());
    expect(kinds(plan.writes)).toEqual(['corroborate']);
    expect(plan.lessons[0]).toMatchObject({ entryId: 'entry-b1', outcome: 'corroborated' });
    // A different lens, or different words, is a different lesson.
    expect(kinds(buildLearningWrites([lesson({ lens: 'response' })], [same], writeCtx()).writes)).toEqual(['create']);
    expect(kinds(buildLearningWrites([lesson()], [belief()], writeCtx()).writes)).toEqual(['create']);
  });

  it('refines an untouched seedling about the same subject: reworded in place, the store keeps the previous text', () => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates('refines'), subject: { type: 'dependency', key: 'Checkout API', label: 'x' } })], [belief()], writeCtx());
    expect(plan.lessons[0]).toMatchObject({ entryId: 'entry-b1', outcome: 'refined' });
    expect(plan.writes).toHaveLength(1);
    // Same subject is the same KEY, however the type or the spelling differs; the belief keeps its own.
    expect(plan.writes[0]).toMatchObject({ kind: 'revise', entryId: 'entry-b1', subjectType: 'service', subjectKey: 'checkout-api', title: 'checkout-api exhausts its pool', learned: { lens: 'stability' } });
  });

  // Review round 2026-10-02, R1: a first incident whose model output said
  // "refines B3" replaced the words of an established belief on another subject.
  it.each([
    ['is about another subject', belief({ subjectKey: 'orders-db' })],
    ['several incidents support', belief({ sourceIncidentIds: [OTHER_INCIDENT, 'i-3', 'i-4', 'i-5'] })],
    ['has helped before (not a seedling)', belief({ maturity: 'growing' })],
  ])('refines a belief that %s: its words are kept, and the lesson is a linked entry of its own', (_why, target) => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates('refines') })], [target], writeCtx());
    expect(kinds(plan.writes)).toEqual(['create']);
    expect(plan.lessons[0]).toMatchObject({ entryId: 'new-1', outcome: 'new' });
    expect(plan.links).toEqual([{ fromEntryId: 'new-1', toEntryId: 'entry-b1', relation: 'refines', reason: 'because', incidentId: INCIDENT, sourceClaimRef: { incidentId: INCIDENT, seq: 7 } }]);
  });

  it('refines the incident\'s own lesson from an earlier close in place, whatever its subject', () => {
    const own = belief({ subjectKey: 'orders-db', sourceIncidentIds: [INCIDENT], sourceClaimRefs: [{ incidentId: INCIDENT, seq: 2 }], evidence: [] });
    const plan = buildLearningWrites([lesson({ relatesTo: relates('refines') })], [own], writeCtx());
    expect(kinds(plan.writes)).toEqual(['revise']);
    expect(plan.lessons[0]).toMatchObject({ entryId: 'entry-b1', outcome: 'refined' });
  });

  it('a belief a person wrote or corrected is never rewritten: a refinement becomes a linked lesson of its own', () => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates('refines') })], [belief({ humanTouched: true })], writeCtx());
    expect(kinds(plan.writes)).toEqual(['create']);
    expect(plan.links).toEqual([expect.objectContaining({ fromEntryId: 'new-1', toEntryId: 'entry-b1', relation: 'refines' })]);
    // It can still gain support, which leaves its text alone.
    expect(kinds(buildLearningWrites([lesson({ relatesTo: relates('confirms') })], [belief({ humanTouched: true })], writeCtx()).writes)).toEqual(['corroborate']);
  });

  it.each(['contradicts', 'replaces'] as const)('%s an untouched seedling: a new lesson, a link with the reason, and the seedling is superseded', (relation) => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates(relation) })], [belief()], writeCtx());
    expect(kinds(plan.writes)).toEqual(['create', 'supersede']);
    expect(plan.writes[1]).toMatchObject({ kind: 'supersede', entryId: 'entry-b1', supersededBy: 'new-1', reason: 'because', sourceClaimRef: { incidentId: INCIDENT, seq: 7 } });
    expect(plan.links).toEqual([{ fromEntryId: 'new-1', toEntryId: 'entry-b1', relation, reason: 'because', incidentId: INCIDENT, sourceClaimRef: { incidentId: INCIDENT, seq: 7 } }]);
    expect(plan.lessons[0]).toMatchObject({ entryId: 'new-1', outcome: 'superseded' });
  });

  it.each([
    ['a person touched it', belief({ humanTouched: true })],
    ['it rests on two incidents', belief({ sourceIncidentIds: [OTHER_INCIDENT, 'third-incident'] })],
    ['the caller knows it has helped before', belief({ maturity: 'growing' })],
  ])('contradicts a belief that is not an untouched seedling (%s): both stay, linked, and it reads as contested', (_why, target) => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates('contradicts') })], [target], writeCtx());
    expect(kinds(plan.writes)).toEqual(['create']);
    expect(plan.links).toHaveLength(1);
    expect(plan.lessons[0]).toMatchObject({ entryId: 'new-1', outcome: 'contested' });
  });

  it('never emits a conflict write, whatever the lessons say', () => {
    const all = (['confirms', 'refines', 'contradicts', 'replaces'] as const).map((r, i) => lesson({ lens: ['stability', 'architecture', 'continuity', 'response'][i] as ValidatedLesson['lens'], relatesTo: relates(r) }));
    expect(kinds(buildLearningWrites(all, [belief()], writeCtx()).writes)).not.toContain('conflict');
  });

  it('every write names the lesson\'s primary finding, so the admission guard and evidence withdrawal can find it', () => {
    const lessons = [lesson({ relatesTo: relates('contradicts'), evidence: [{ seq: 9, quote: 'q9' }, { seq: 7, quote: 'q7' }] }), lesson({ lens: 'response' })];
    const plan = buildLearningWrites(lessons, [belief()], writeCtx());
    expect(plan.writes.map((w) => w.sourceClaimRef)).toEqual([
      { incidentId: INCIDENT, seq: 9 },
      { incidentId: INCIDENT, seq: 9 },
      { incidentId: INCIDENT, seq: 7 },
    ]);
  });

  describe('a second run for the same close changes nothing', () => {
    it.each([
      ['a new lesson', lesson(), 'new'],
      ['a corroboration', lesson({ relatesTo: relates('confirms') }), 'corroborated'],
      ['a refinement', lesson({ relatesTo: relates('refines') }), 'refined'],
      ['a supersede', lesson({ relatesTo: relates('contradicts') }), 'superseded'],
    ] as const)('%s', (_name, l, outcome) => {
      const first = buildLearningWrites([l], [belief()], writeCtx());
      expect(first.lessons[0].outcome).toBe(outcome);
      const second = buildLearningWrites([l], applied([belief()], first.writes), writeCtx());
      expect(second.writes).toEqual([]);
      expect(second.lessons[0]).toMatchObject({ entryId: first.lessons[0].entryId, outcome });
    });

    it('a contested belief stays contested, and the link is offered again for the store to ignore', () => {
      const target = belief({ humanTouched: true });
      const l = lesson({ relatesTo: relates('contradicts') });
      const first = buildLearningWrites([l], [target], writeCtx());
      const second = buildLearningWrites([l], applied([target], first.writes), writeCtx());
      expect(second.writes).toEqual([]);
      expect(second.lessons[0]).toMatchObject({ entryId: 'new-1', outcome: 'contested' });
      expect(second.links).toEqual(first.links);
    });
  });

  it('the same finding, lens and subject on a later close with new wording revises the incident\'s own lesson, not a twin', () => {
    const first = buildLearningWrites([lesson()], [], writeCtx());
    const held = applied([], first.writes);
    const second = buildLearningWrites([lesson({ statement: 'A sharper statement of the same thing.' })], held, writeCtx());
    expect(second.writes).toHaveLength(1);
    expect(second.writes[0]).toMatchObject({ kind: 'revise', entryId: 'new-1', summary: 'A sharper statement of the same thing.' });
    expect(second.lessons[0]).toMatchObject({ entryId: 'new-1', outcome: 'new' });
  });

  it('the same finding seen again on an entry a person corrected is left exactly as the person wrote it', () => {
    const corrected = belief({ id: 'mine', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 7 }], sourceIncidentIds: [INCIDENT], evidence: [], humanTouched: true });
    const plan = buildLearningWrites([lesson({ statement: 'the model would like to reword this' })], [corrected], writeCtx());
    expect(plan.writes).toEqual([]);
    expect(plan.lessons[0]).toMatchObject({ entryId: 'mine', outcome: 'new' });
  });

  it('a retired belief is not learned again from the same finding', () => {
    const retired = belief({ id: 'retired', status: 'downgraded', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 7 }], sourceIncidentIds: [INCIDENT], evidence: [] });
    const plan = buildLearningWrites([lesson()], [retired], writeCtx());
    expect(plan.writes).toEqual([]);
    expect(plan.lessons[0]).toEqual({ entryId: null, outcome: null, writes: [], links: [], skipped: 'retired' });
    // A different finding about the same subject is new evidence, and is learned.
    expect(kinds(buildLearningWrites([lesson({ evidence: [{ seq: 9, quote: 'q' }] })], [retired], writeCtx()).writes)).toEqual(['create']);
  });

  // Review round 2026-10-02, L1, from a live run: two DIFFERENT lessons of one
  // draft, same lens, same subject, primary findings 3 and 5, became one entry
  // (the second "refined" the first).
  describe('two lessons of one draft never merge into each other (L1)', () => {
    const first = lesson({
      lens: 'response',
      title: 'The canary gate passes a config that crash-loops checkout-api',
      statement: 'The canary gate does not exercise the database pool, so a zero pool size passes it.',
      // It also cites the finding the second lesson is written from.
      evidence: [{ seq: 3, quote: 'the canary gate passed the bad config' }, { seq: 5, quote: 'paging went to the wrong rotation' }],
    });
    const second = lesson({
      lens: 'response',
      title: 'Pages for checkout-api reach the wrong rotation',
      statement: 'The checkout-api alert routes to the platform rotation, not to the owning team.',
      evidence: [{ seq: 5, quote: 'paging went to the wrong rotation' }],
    });

    it('the exact shape of the live run: two entries, no revise, no corroborate', () => {
      const plan = buildLearningWrites([first, second], [], writeCtx());
      expect(kinds(plan.writes)).toEqual(['create', 'create']);
      expect(plan.lessons.map((l) => [l.entryId, l.outcome])).toEqual([['new-1', 'new'], ['new-2', 'new']]);
      expect(plan.writes.map((w) => (w.kind === 'create' ? w.title : ''))).toEqual([first.title, second.title]);
    });

    it('a second run for the same close maps each lesson back to its OWN entry and changes nothing', () => {
      const run1 = buildLearningWrites([first, second], [], writeCtx());
      const run2 = buildLearningWrites([first, second], applied([], run1.writes), writeCtx());
      expect(run2.writes).toEqual([]);
      expect(run2.lessons.map((l) => [l.entryId, l.outcome])).toEqual([['new-1', 'new'], ['new-2', 'new']]);
    });

    it('two lessons that say the same thing in the same draft are still two entries here (folding near-identical ones is relateDraft\'s job, before this)', () => {
      const a = lesson();
      const b = lesson({ evidence: [{ seq: 9, quote: 'q9' }], title: 'said again from another finding' });
      const plan = buildLearningWrites([a, b], [], writeCtx());
      expect(kinds(plan.writes)).toEqual(['create', 'create']);
      expect(new Set(plan.lessons.map((l) => l.entryId)).size).toBe(2);
    });

    it('an entry one lesson reworded is not reworded again by another lesson of the same draft', () => {
      const own = belief({ sourceIncidentIds: [INCIDENT], sourceClaimRefs: [{ incidentId: INCIDENT, seq: 2 }], evidence: [] });
      const a = lesson({ relatesTo: relates('refines'), title: 'first rewording', statement: 'first rewording of the lesson' });
      const b = lesson({ relatesTo: relates('refines'), lens: 'response', title: 'second rewording', statement: 'a second, different lesson', evidence: [{ seq: 9, quote: 'q9' }] });
      const plan = buildLearningWrites([a, b], [own], writeCtx());
      expect(kinds(plan.writes)).toEqual(['revise', 'create']);
      expect(plan.writes[0]).toMatchObject({ kind: 'revise', title: 'first rewording' });
      expect(plan.lessons[1]).toMatchObject({ entryId: 'new-1', outcome: 'new' });
    });
  });

  // Review round 2026-10-02, R2: on a second close of incident B, a belief B
  // had merely corroborated was revised with B's wording.
  describe('the entry already written from this finding (rule 4)', () => {
    it('a belief other incidents also support is never reworded by this incident: nothing is written', () => {
      // Incident B corroborated it on its first close (its primary finding 7 is on a corroborated event).
      const multi = belief({
        sourceIncidentIds: [OTHER_INCIDENT, INCIDENT],
        sourceClaimRefs: [{ incidentId: OTHER_INCIDENT, seq: 4 }, { incidentId: INCIDENT, seq: 7 }],
        evidence: [{ incidentId: OTHER_INCIDENT, seq: 4, quote: 'pool exhausted', at: AT }, { incidentId: INCIDENT, seq: 7, quote: 'q7', at: AT }],
      });
      const plan = buildLearningWrites([lesson({ title: 'incident B words it differently', statement: 'A wording only incident B would use.' })], [multi], writeCtx());
      expect(plan.writes).toEqual([]);
      expect(plan.lessons[0]).toMatchObject({ entryId: 'entry-b1', outcome: 'corroborated' });
    });

    it('a finding that is only secondary evidence of another entry does not make that entry "the same lesson"', () => {
      const other = belief({
        lens: 'stability',
        sourceIncidentIds: [INCIDENT],
        sourceClaimRefs: [{ incidentId: INCIDENT, seq: 3 }],
        // seq 7 is cited, but the entry was written from seq 3.
        evidence: [{ incidentId: INCIDENT, seq: 3, quote: 'q3', at: AT }, { incidentId: INCIDENT, seq: 7, quote: 'q7', at: AT }],
        summary: 'something else entirely about the canary gate',
      });
      const plan = buildLearningWrites([lesson()], [other], writeCtx());
      expect(kinds(plan.writes)).toEqual(['create']);
    });
  });

  describe('a retired belief is not learned again from the same finding, whatever the route', () => {
    const retired = belief({ id: 'retired', status: 'downgraded', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 7 }], sourceIncidentIds: [INCIDENT], evidence: [] });

    it('through another lens', () => {
      const plan = buildLearningWrites([lesson({ lens: 'response' })], [retired], writeCtx());
      expect(plan.writes).toEqual([]);
      expect(plan.lessons[0]).toMatchObject({ entryId: null, outcome: null, skipped: 'retired' });
    });

    it('when the lesson contradicts another belief (rule 3 would create)', () => {
      const plan = buildLearningWrites([lesson({ relatesTo: relates('contradicts') })], [retired, belief()], writeCtx());
      expect(plan.writes).toEqual([]);
      expect(plan.links).toEqual([]);
      expect(plan.lessons[0].skipped).toBe('retired');
      // The belief it would have superseded is left as it is.
    });

    it('when a refinement would become a linked lesson of its own', () => {
      const plan = buildLearningWrites([lesson({ relatesTo: relates('refines') })], [retired, belief({ humanTouched: true })], writeCtx());
      expect(plan.writes).toEqual([]);
      expect(plan.lessons[0].skipped).toBe('retired');
    });
  });

  it('a new lesson starts with the confidence the caller gives it (the pass gives every new lesson unconfirmed)', () => {
    expect(buildLearningWrites([lesson()], [], writeCtx()).writes[0]).toMatchObject({ kind: 'create', confidence: 'unconfirmed' });
    expect(buildLearningWrites([lesson()], [], { ...writeCtx(), newConfidence: 'established' }).writes[0]).toMatchObject({ kind: 'create', confidence: 'established' });
  });
});

describe('computeLearningTimings', () => {
  const T0 = Date.parse('2026-10-02T10:00:00.000Z');
  const at = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();
  const ev = (seq: number, type: string, minutes: number, payload: Record<string, unknown> = {}, actorType = 'system'): { seq: number; type: string; occurredAt: string; actorType: string; payload: Record<string, unknown> } => ({ seq, type, occurredAt: at(minutes), actorType, payload });

  it('measures each stage from the first event, up to the close', () => {
    const events = [
      ev(0, 'incident.triggered', 0),
      ev(1, 'severity.proposed', 0),
      ev(2, 'status.changed', 4, { status: 'investigating' }, 'human'),
      ev(3, 'claim.staged', 10, {}, 'human'),
      ev(4, 'claim.admitted', 12, { claimSeq: 3 }),
      ev(5, 'remediation.applied-externally', 20, { sourceSeq: 99 }, 'human'),
      ev(6, 'status.changed', 30, { status: 'resolved' }, 'human'),
      ev(7, 'chat.message', 45, {}, 'human'),
    ];
    expect(computeLearningTimings(events, { closeSeq: 6, admittedClaims: [{ seq: 3, kind: 'causal' }] })).toEqual({
      acknowledgeMs: 4 * 60_000,
      diagnoseMs: 12 * 60_000,
      mitigateMs: 20 * 60_000,
      resolveMs: 30 * 60_000,
    });
  });

  it('a stage that left no trace is null, never zero', () => {
    const events = [ev(0, 'incident.opened', 0, {}, 'human'), ev(1, 'status.changed', 9, { status: 'resolved' }, 'human')];
    expect(computeLearningTimings(events, { closeSeq: 1, admittedClaims: [] })).toEqual({ acknowledgeMs: null, diagnoseMs: null, mitigateMs: null, resolveMs: 9 * 60_000 });
    expect(computeLearningTimings([], { closeSeq: 0, admittedClaims: [] })).toEqual({ acknowledgeMs: null, diagnoseMs: null, mitigateMs: null, resolveMs: null });
  });

  it('acknowledgement is the first sign a person engaged: any human row after the opening one', () => {
    const events = [ev(0, 'incident.opened', 0, {}, 'human'), ev(1, 'agent.run.started', 1), ev(2, 'chat.message', 3, {}, 'human'), ev(3, 'status.changed', 8, { status: 'resolved' }, 'human')];
    expect(computeLearningTimings(events, { closeSeq: 3, admittedClaims: [] }).acknowledgeMs).toBe(3 * 60_000);
  });

  it('diagnosis prefers a causal finding, falls back to any admitted finding, and reads a finding admitted by projection at the time it was stated', () => {
    const events = [ev(0, 'incident.opened', 0), ev(1, 'claim.staged', 5), ev(2, 'claim.staged', 7), ev(3, 'claim.admitted', 15, { claimSeq: 2 }), ev(4, 'status.changed', 20, { status: 'resolved' })];
    // seq 2 is causal and was admitted at minute 15; seq 1 was admitted earlier by projection but is an observation.
    expect(computeLearningTimings(events, { closeSeq: 4, admittedClaims: [{ seq: 1, kind: 'observation' }, { seq: 2, kind: 'causal' }] }).diagnoseMs).toBe(15 * 60_000);
    expect(computeLearningTimings(events, { closeSeq: 4, admittedClaims: [{ seq: 1, kind: 'observation' }] }).diagnoseMs).toBe(5 * 60_000);
  });

  it('reads only what happened before the close it belongs to', () => {
    const events = [ev(0, 'incident.opened', 0), ev(1, 'status.changed', 10, { status: 'resolved' }), ev(2, 'status.changed', 60, { status: 'investigating' }), ev(3, 'status.changed', 90, { status: 'resolved' })];
    expect(computeLearningTimings(events, { closeSeq: 1, admittedClaims: [] })).toMatchObject({ acknowledgeMs: null, resolveMs: 10 * 60_000 });
    expect(computeLearningTimings(events, { closeSeq: 3, admittedClaims: [] })).toMatchObject({ acknowledgeMs: 60 * 60_000, resolveMs: 90 * 60_000 });
  });
});
