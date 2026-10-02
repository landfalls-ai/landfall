// learning.ts: specs/20261002-second-brain-learning-cycle (contracts/rest.md).
//
// The shapes the learning pass shares between the model, the host and the
// interface: what the model drafts (section 6), what the host stores as the
// review of one close (section 2), the one timeline event the pass appends
// (section 5) and a tracked improvement (section 4).
//
// The model's draft is validated here only for SHAPE. Whether a cited finding
// was shown to the model, whether it is admitted, and every quote are decided
// by the host afterwards (`validateLearningDraft` in `@landfall/org-memory`):
// a draft that parses is still untrusted text.
//
// `libs/diagnosis-agent/src/learning.mjs` carries its own copy of the draft
// schema because the engine is an ESM package that cannot import this one.
// `test/fixtures/learning-draft.json` is parsed by both suites so the two
// cannot drift apart silently.
import { z } from 'zod';

// ── Shared vocabulary ──────────────────────────────────────────────────────

export const LEARNING_LENSES = ['architecture', 'stability', 'continuity', 'response'] as const;
export const LensSchema = z.enum(LEARNING_LENSES);
export type Lens = z.infer<typeof LensSchema>;

export const MATURITIES = ['seedling', 'growing', 'established', 'retired'] as const;
export const MaturitySchema = z.enum(MATURITIES);
export type Maturity = z.infer<typeof MaturitySchema>;

export const BELIEF_RELATIONS = ['confirms', 'refines', 'contradicts', 'replaces'] as const;
export const RelationSchema = z.enum(BELIEF_RELATIONS);
export type Relation = z.infer<typeof RelationSchema>;

export const LESSON_OUTCOMES = ['new', 'corroborated', 'refined', 'contested', 'superseded'] as const;
export const LessonOutcomeSchema = z.enum(LESSON_OUTCOMES);
export type LessonOutcome = z.infer<typeof LessonOutcomeSchema>;

export const USE_OUTCOMES = ['helped', 'did_not_apply', 'wrong'] as const;
export const UseOutcomeSchema = z.enum(USE_OUTCOMES);
export type UseOutcome = z.infer<typeof UseOutcomeSchema>;

export const IMPROVEMENT_KINDS = ['investigate', 'mitigate', 'repair', 'detect', 'prevent'] as const;
export const ImprovementKindSchema = z.enum(IMPROVEMENT_KINDS);
export type ImprovementKind = z.infer<typeof ImprovementKindSchema>;

export const IMPROVEMENT_STATUSES = ['open', 'done', 'dismissed'] as const;
export const ImprovementStatusSchema = z.enum(IMPROVEMENT_STATUSES);
export type ImprovementStatus = z.infer<typeof ImprovementStatusSchema>;

export const PRIORITIES = ['p1', 'p2', 'p3'] as const;
export const PrioritySchema = z.enum(PRIORITIES);
export type Priority = z.infer<typeof PrioritySchema>;

/** A finding a statement rests on. The quote is copied by the host from the
 * admitted claim, never written by the model. */
export const EvidenceRefSchema = z.object({
  seq: z.number().int().nonnegative(),
  quote: z.string(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;

// ── Model output, before host validation (contracts/rest.md section 6) ─────

/** The caps on what one incident can teach (research.md G, rule 11). */
export const LEARNING_LIMITS = {
  narrative: 8,
  contributingFactors: 6,
  wentWell: 5,
  lessons: 8,
  elements: 12,
  relationships: 12,
  recommendations: 6,
  evidenceSeqsPerLesson: 6,
  titleChars: 120,
  statementChars: 600,
  reasoningChars: 400,
} as const;

const EvidenceSeqs = z.array(z.number().int().nonnegative());

const DraftProseItemSchema = z.object({
  text: z.string().min(1),
  evidenceSeqs: EvidenceSeqs.default([]),
});

export const LearningDraftLessonSchema = z.object({
  lens: LensSchema,
  subject: z.object({ type: z.string().min(1), key: z.string().min(1) }),
  title: z.string().min(1).max(LEARNING_LIMITS.titleChars),
  statement: z.string().min(1).max(LEARNING_LIMITS.statementChars),
  reasoning: z.string().min(1).max(LEARNING_LIMITS.reasoningChars),
  evidenceSeqs: EvidenceSeqs.min(1).max(LEARNING_LIMITS.evidenceSeqsPerLesson),
  relatesTo: z
    .object({ ref: z.string().min(1), relation: RelationSchema, reason: z.string() })
    .optional(),
});
export type LearningDraftLesson = z.infer<typeof LearningDraftLessonSchema>;

export const LearningDraftElementSchema = z.object({
  key: z.string().min(1),
  /** Open on purpose: the host maps it onto the map's four element types. */
  type: z.string().min(1),
  externalKind: z.enum(['managed', 'saas']).optional(),
  title: z.string().min(1),
  reasoning: z.string().default(''),
  evidenceSeqs: EvidenceSeqs.default([]),
});
export type LearningDraftElement = z.infer<typeof LearningDraftElementSchema>;

export const LearningDraftRelationshipSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  reasoning: z.string().default(''),
  evidenceSeqs: EvidenceSeqs.default([]),
});
export type LearningDraftRelationship = z.infer<typeof LearningDraftRelationshipSchema>;

export const LearningDraftRecommendationSchema = z.object({
  kind: ImprovementKindSchema,
  title: z.string().min(1),
  endState: z.string().default(''),
  priority: PrioritySchema,
  lessonIndex: z.number().int().nonnegative().optional(),
  evidenceSeqs: EvidenceSeqs.default([]),
});
export type LearningDraftRecommendation = z.infer<typeof LearningDraftRecommendationSchema>;

export const LearningDraftSchema = z.object({
  narrative: z.array(DraftProseItemSchema).max(LEARNING_LIMITS.narrative).default([]),
  contributingFactors: z.array(DraftProseItemSchema).max(LEARNING_LIMITS.contributingFactors).default([]),
  wentWell: z.array(DraftProseItemSchema).max(LEARNING_LIMITS.wentWell).default([]),
  lessons: z.array(LearningDraftLessonSchema).max(LEARNING_LIMITS.lessons).default([]),
  architecture: z
    .object({
      elements: z.array(LearningDraftElementSchema).max(LEARNING_LIMITS.elements).default([]),
      relationships: z.array(LearningDraftRelationshipSchema).max(LEARNING_LIMITS.relationships).default([]),
    })
    .default({ elements: [], relationships: [] }),
  recommendations: z.array(LearningDraftRecommendationSchema).max(LEARNING_LIMITS.recommendations).default([]),
});
export type LearningDraft = z.infer<typeof LearningDraftSchema>;

// ── The stored review of one close (contracts/rest.md section 2) ───────────

const ReviewProseItemSchema = z.object({ text: z.string(), evidence: z.array(EvidenceRefSchema) });

export const LearningReviewLessonSchema = z.object({
  entryId: z.string().nullable(),
  lens: LensSchema,
  title: z.string(),
  statement: z.string(),
  reasoning: z.string(),
  subject: z.object({ type: z.string(), key: z.string(), label: z.string() }),
  outcome: LessonOutcomeSchema,
  evidence: z.array(EvidenceRefSchema),
  relatesTo: z
    .object({ entryId: z.string(), title: z.string(), relation: RelationSchema, reason: z.string() })
    .optional(),
});
export type LearningReviewLesson = z.infer<typeof LearningReviewLessonSchema>;

export const LearningTimingsSchema = z.object({
  acknowledgeMs: z.number().nullable(),
  diagnoseMs: z.number().nullable(),
  mitigateMs: z.number().nullable(),
  resolveMs: z.number().nullable(),
});
export type LearningTimings = z.infer<typeof LearningTimingsSchema>;

export const LearningReviewSchema = z.object({
  id: z.string(),
  incidentId: z.string(),
  incidentDisplayId: z.string().nullable(),
  closeSeq: z.number().int(),
  generatedBy: z.enum(['model', 'fallback']),
  createdAt: z.string(),
  narrative: z.array(ReviewProseItemSchema),
  contributingFactors: z.array(ReviewProseItemSchema),
  wentWell: z.array(ReviewProseItemSchema),
  timings: LearningTimingsSchema,
  lessons: z.array(LearningReviewLessonSchema),
  architecture: z.object({
    elements: z.array(
      z.object({
        elementId: z.string().nullable(),
        key: z.string(),
        type: z.string(),
        title: z.string(),
        reasoning: z.string(),
        isNew: z.boolean(),
        evidence: z.array(EvidenceRefSchema),
      }),
    ),
    relationships: z.array(
      z.object({
        relationshipId: z.string().nullable(),
        fromTitle: z.string(),
        toTitle: z.string(),
        reasoning: z.string(),
        isNew: z.boolean(),
        evidence: z.array(EvidenceRefSchema),
      }),
    ),
  }),
  recommendations: z.array(
    z.object({
      improvementId: z.string().nullable(),
      kind: ImprovementKindSchema,
      title: z.string(),
      endState: z.string(),
      priority: PrioritySchema,
    }),
  ),
  /** Drafted items dropped for lack of valid evidence. */
  dropped: z.number().int().nonnegative(),
});
export type LearningReview = z.infer<typeof LearningReviewSchema>;

export const LEARNING_STATUSES = ['none', 'pending', 'complete', 'empty'] as const;
/** Why a close has no review, beside `status: 'empty'` (optional: absent when
 * the pass did not say). `demo`: a demo or practice room, which is never
 * learned from. `disabled`: learning is switched off for the deployment.
 * `before-feature`: the incident was closed before the learning cycle
 * existed. `nothing-admitted`: nothing was in the main context at close. */
export const LEARNING_EMPTY_REASONS = ['demo', 'disabled', 'before-feature', 'nothing-admitted'] as const;
export const LearningEmptyReasonSchema = z.enum(LEARNING_EMPTY_REASONS);
export type LearningEmptyReason = z.infer<typeof LearningEmptyReasonSchema>;
export const LearningStatusResponseSchema = z.object({
  status: z.enum(LEARNING_STATUSES),
  reason: LearningEmptyReasonSchema.optional(),
  review: LearningReviewSchema.optional(),
});
export type LearningStatusResponse = z.infer<typeof LearningStatusResponseSchema>;

// ── `memory.learned` (contracts/rest.md section 5) ─────────────────────────

/** One per close, written only by Landfall (`SERVER_ONLY_EVENT_TYPES`). */
export const MemoryLearnedPayloadSchema = z.object({
  closeSeq: z.number().int().nonnegative(),
  reviewId: z.string().min(1),
  generatedBy: z.enum(['model', 'fallback']),
  lessons: z
    .array(z.object({ entryId: z.string().min(1), title: z.string(), lens: LensSchema, outcome: LessonOutcomeSchema }))
    .max(LEARNING_LIMITS.lessons),
  /** Counts of NEW assumptions, not of everything the incident touched. */
  architecture: z.object({ elements: z.number().int().nonnegative(), relationships: z.number().int().nonnegative() }),
  improvements: z.number().int().nonnegative(),
});
export type MemoryLearnedPayload = z.infer<typeof MemoryLearnedPayloadSchema>;

// ── Improvements (contracts/rest.md section 4) ─────────────────────────────

export const ImprovementSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: ImprovementKindSchema,
  endState: z.string(),
  priority: PrioritySchema,
  status: ImprovementStatusSchema,
  ownerName: z.string().nullable(),
  linkUrl: z.string().nullable(),
  sourceIncidentId: z.string(),
  sourceIncidentDisplayId: z.string().nullable(),
  sourceEntryId: z.string().nullable(),
  sourceEntryTitle: z.string().nullable(),
  createdAt: z.string(),
  statusChangedAt: z.string().nullable(),
  statusChangedBy: z.string().nullable(),
});
export type Improvement = z.infer<typeof ImprovementSchema>;

/** Only http and https: the link is rendered as an anchor in the list, and a
 * `javascript:` or `data:` URL must never get that far. */
const HttpUrl = z
  .string()
  .max(2000)
  .refine(
    (s) => {
      try {
        const u = new URL(s);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'linkUrl must be an http or https URL' },
  );

export const PatchImprovementSchema = z
  .object({
    status: ImprovementStatusSchema.optional(),
    ownerName: z.string().trim().min(1).max(120).nullable().optional(),
    priority: PrioritySchema.optional(),
    linkUrl: HttpUrl.nullable().optional(),
  })
  .strict();
export type PatchImprovement = z.infer<typeof PatchImprovementSchema>;

export const ImprovementStatusFilterSchema = z.enum([...IMPROVEMENT_STATUSES, 'all']);
export type ImprovementStatusFilter = z.infer<typeof ImprovementStatusFilterSchema>;

// ── Retiring a belief (contracts/rest.md section 1) ────────────────────────

export const RetireMemoryEntrySchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
export type RetireMemoryEntry = z.infer<typeof RetireMemoryEntrySchema>;
