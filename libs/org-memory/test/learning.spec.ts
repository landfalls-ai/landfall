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
          { kind: 'prevent', title: 'Ask Dana to own the pool size', endState: 'done', priority: 'p1' },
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

  it('a first name only matches as a capitalized whole word', () => {
    expect(namesAParticipant('the service needs more sleep', ['Lee Park'])).toBe(false);
    expect(namesAParticipant('the lee side of the cluster', ['Lee Park'])).toBe(false);
    expect(namesAParticipant('Lee restarted it', ['Lee Park'])).toBe(true);
    expect(namesAParticipant('restarted by LEE PARK', ['Lee Park'])).toBe(true);
    expect(namesAParticipant('anything', ['', 'Al'])).toBe(false);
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
    expect(out.elements).toEqual([
      { key: 'orders-db', type: 'data_store', title: 'Orders database', reasoning: 'named', evidence: [{ seq: 9, quote: CLAIMS[1].statement }] },
      { key: 'stripe', type: 'external_dependency', externalKind: 'saas', title: 'Stripe', reasoning: 'named', evidence: [{ seq: 7, quote: CLAIMS[0].statement }] },
    ]);
    expect(out.dropped).toBe(1);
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
      { kind: 'corroborate', entryId: 'entry-b1', evidence: [{ incidentId: INCIDENT, seq: 7, quote: 'checkout-api pool exhaustion caused the 5xx', at: AT }], sourceIncidentId: INCIDENT, sourceClaimRef: { incidentId: INCIDENT, seq: 7 } },
    ]);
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

  it('refines: revise the belief in place under its own subject, the store keeps the previous text', () => {
    const plan = buildLearningWrites([lesson({ relatesTo: relates('refines'), subject: { type: 'service', key: 'checkout', label: 'checkout' } })], [belief()], writeCtx());
    expect(plan.lessons[0]).toMatchObject({ entryId: 'entry-b1', outcome: 'refined' });
    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]).toMatchObject({ kind: 'revise', entryId: 'entry-b1', subjectType: 'service', subjectKey: 'checkout-api', title: 'checkout-api exhausts its pool', learned: { lens: 'stability' } });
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

  it('two lessons in one batch that say the same thing about the same subject fold into one entry', () => {
    const a = lesson();
    const b = lesson({ evidence: [{ seq: 9, quote: 'q9' }], title: 'said again from another finding' });
    const plan = buildLearningWrites([a, b], [], writeCtx());
    expect(kinds(plan.writes)).toEqual(['create', 'corroborate']);
    expect(plan.lessons.map((l) => l.entryId)).toEqual(['new-1', 'new-1']);
  });

  it('a fallback lesson starts established: it is the admitted finding, word for word', () => {
    const plan = buildLearningWrites([lesson()], [], { ...writeCtx(), newConfidence: 'established' });
    expect(plan.writes[0]).toMatchObject({ kind: 'create', confidence: 'established' });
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
