// learning.spec.ts: specs/20261002-second-brain-learning-cycle. The shapes in
// contracts/rest.md, pinned: the model draft (the SAME fixture the engine's
// own schema is tested against in libs/diagnosis-agent/test/learning.test.mjs,
// so the two copies cannot drift), `memory.learned`, the improvement patch and
// the retire body.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LEARNING_LIMITS,
  LearningDraftSchema,
  LearningReviewSchema,
  LearningStatusResponseSchema,
  MemoryLearnedPayloadSchema,
  PatchImprovementSchema,
  RelatedSuggestedPayloadSchema,
  RetireMemoryEntrySchema,
  SERVER_ONLY_EVENT_TYPES,
  ROOM_EVENT_TYPES,
} from '../src';

const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'learning-draft.json'), 'utf8'));

describe('LearningDraftSchema (model output before host validation)', () => {
  it('accepts the shared fixture', () => {
    const parsed = LearningDraftSchema.parse(fixture);
    expect(parsed.lessons).toHaveLength(2);
    expect(parsed.lessons[0].relatesTo).toEqual({ ref: 'B1', relation: 'confirms', reason: expect.any(String) });
    expect(parsed.architecture.elements[1]).toMatchObject({ key: 'orders-db', type: 'database', externalKind: 'managed' });
    expect(parsed.recommendations[0]).toMatchObject({ kind: 'prevent', priority: 'p1', lessonIndex: 0 });
  });

  it('fills every section a model left out with an empty one', () => {
    expect(LearningDraftSchema.parse({})).toEqual({
      narrative: [],
      contributingFactors: [],
      wentWell: [],
      lessons: [],
      architecture: { elements: [], relationships: [] },
      recommendations: [],
    });
  });

  it('refuses a lesson with an unknown lens, with no evidence, or more lessons than one incident may teach', () => {
    const lesson = fixture.lessons[0];
    expect(LearningDraftSchema.safeParse({ lessons: [{ ...lesson, lens: 'security' }] }).success).toBe(false);
    expect(LearningDraftSchema.safeParse({ lessons: [{ ...lesson, evidenceSeqs: [] }] }).success).toBe(false);
    expect(LearningDraftSchema.safeParse({ lessons: new Array(LEARNING_LIMITS.lessons + 1).fill(lesson) }).success).toBe(false);
  });

  it('refuses an unknown relation and an unknown recommendation kind', () => {
    const lesson = { ...fixture.lessons[0], relatesTo: { ref: 'B1', relation: 'supports', reason: '' } };
    expect(LearningDraftSchema.safeParse({ lessons: [lesson] }).success).toBe(false);
    expect(LearningDraftSchema.safeParse({ recommendations: [{ ...fixture.recommendations[0], kind: 'rewrite' }] }).success).toBe(false);
  });
});

describe('memory.learned', () => {
  const valid = {
    closeSeq: 41,
    reviewId: 'r-1',
    generatedBy: 'fallback',
    lessons: [{ entryId: 'e-1', title: 'pool exhaustion', lens: 'stability', outcome: 'corroborated' }],
    architecture: { elements: 1, relationships: 0 },
    improvements: 2,
  };

  it('accepts the documented shape', () => {
    expect(MemoryLearnedPayloadSchema.parse(valid)).toEqual(valid);
  });

  it('refuses more than eight lessons and a lesson without an entry', () => {
    expect(MemoryLearnedPayloadSchema.safeParse({ ...valid, lessons: new Array(9).fill(valid.lessons[0]) }).success).toBe(false);
    expect(MemoryLearnedPayloadSchema.safeParse({ ...valid, lessons: [{ ...valid.lessons[0], entryId: '' }] }).success).toBe(false);
  });

  it('is a server-only type and not one of the twelve room types', () => {
    expect(SERVER_ONLY_EVENT_TYPES).toContain('memory.learned');
    expect(ROOM_EVENT_TYPES as readonly string[]).not.toContain('memory.learned');
  });
});

describe('related.suggested beliefs', () => {
  const belief = { entryId: 'e-1', title: 't', summary: 's', maturity: 'growing', corroborations: 2 };
  it('accepts up to three beliefs beside the candidates, and a row without the field', () => {
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [], beliefs: [belief, belief, belief] }).success).toBe(true);
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [] }).success).toBe(true);
  });
  it('refuses a fourth belief and an unknown maturity', () => {
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [], beliefs: new Array(4).fill(belief) }).success).toBe(false);
    expect(RelatedSuggestedPayloadSchema.safeParse({ candidates: [], beliefs: [{ ...belief, maturity: 'proven' }] }).success).toBe(false);
  });
});

describe('PatchImprovementSchema', () => {
  it('accepts each field alone and null for the owner and the link', () => {
    expect(PatchImprovementSchema.safeParse({ status: 'done' }).success).toBe(true);
    expect(PatchImprovementSchema.safeParse({ ownerName: null, linkUrl: null, priority: 'p3' }).success).toBe(true);
    expect(PatchImprovementSchema.safeParse({ linkUrl: 'https://tracker.example/ISSUE-1' }).success).toBe(true);
  });
  it('refuses a link that is not http or https, an unknown status and an unknown key', () => {
    expect(PatchImprovementSchema.safeParse({ linkUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(PatchImprovementSchema.safeParse({ linkUrl: 'not a url' }).success).toBe(false);
    expect(PatchImprovementSchema.safeParse({ status: 'started' }).success).toBe(false);
    expect(PatchImprovementSchema.safeParse({ title: 'renamed' }).success).toBe(false);
  });
});

describe('RetireMemoryEntrySchema', () => {
  it('requires a reason of 1 to 500 characters', () => {
    expect(RetireMemoryEntrySchema.safeParse({ reason: 'superseded by the pool rework' }).success).toBe(true);
    expect(RetireMemoryEntrySchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(RetireMemoryEntrySchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(RetireMemoryEntrySchema.safeParse({}).success).toBe(false);
  });
});

describe('LearningStatusResponseSchema', () => {
  it('accepts an optional reason beside an empty status, and a response without one', () => {
    for (const reason of ['demo', 'disabled', 'before-feature', 'nothing-admitted']) {
      expect(LearningStatusResponseSchema.safeParse({ status: 'empty', reason }).success).toBe(true);
    }
    expect(LearningStatusResponseSchema.safeParse({ status: 'empty' }).success).toBe(true);
    expect(LearningStatusResponseSchema.safeParse({ status: 'pending' }).success).toBe(true);
    expect(LearningStatusResponseSchema.safeParse({ status: 'empty', reason: 'unknown' }).success).toBe(false);
  });

  it('keeps the four statuses of the contract', () => {
    expect(LearningStatusResponseSchema.shape.status.options).toEqual(['none', 'pending', 'complete', 'empty']);
  });
});

describe('LearningReviewSchema', () => {
  it('accepts a review with a lesson whose entry could not be written', () => {
    const review = {
      id: 'r-1',
      incidentId: 'i-1',
      incidentDisplayId: 'Acme 12',
      closeSeq: 41,
      generatedBy: 'model',
      createdAt: '2026-10-02T10:00:00.000Z',
      narrative: [{ text: 'n', evidence: [{ seq: 7, quote: 'q' }] }],
      contributingFactors: [],
      wentWell: [],
      timings: { acknowledgeMs: 1000, diagnoseMs: null, mitigateMs: null, resolveMs: 5000 },
      lessons: [
        {
          entryId: null,
          lens: 'response',
          title: 't',
          statement: 's',
          reasoning: 'r',
          subject: { type: 'service', key: 'checkout-api', label: 'checkout-api' },
          outcome: 'new',
          evidence: [{ seq: 7, quote: 'q' }],
        },
      ],
      architecture: { elements: [], relationships: [] },
      recommendations: [{ improvementId: null, kind: 'detect', title: 't', endState: 'e', priority: 'p2' }],
      dropped: 1,
    };
    expect(LearningReviewSchema.parse(review)).toEqual(review);
  });
});
