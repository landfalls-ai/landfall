// learning-review.store.ts: the stored result of one learning pass for one
// close of one incident (specs/20261002-second-brain-learning-cycle,
// `incident_learning_reviews`, migration 0070).
//
// TWO STATES, ON PURPOSE. A row is written as `drafted` the moment the draft
// has passed host validation, BEFORE any belief is written, and moved to
// `complete` after. A pass that crashes in between is finished from the SAME
// draft: a second model call would word the same lessons differently, and
// lessons are matched to what is already held by their finding, lens and
// subject, so a re-drafted pass could file twins beside the first run's
// entries. Keeping the draft is what makes "at most once per close" true of
// the content, not only of the marker on the timeline.
import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { LearningReview } from '@landfall/contracts';
import type { ValidatedLearningDraft } from '@landfall/org-memory';

/** The review as contracts/rest.md section 2 returns it, minus what the row's
 * own columns already say. */
export type StoredReviewBody = Pick<
  LearningReview,
  'narrative' | 'contributingFactors' | 'wentWell' | 'timings' | 'lessons' | 'architecture' | 'recommendations' | 'dropped'
>;

export interface StoredLearningReview {
  id: string;
  incidentId: string;
  closeSeq: number;
  status: 'drafted' | 'complete';
  generatedBy: 'model' | 'fallback';
  draft: ValidatedLearningDraft;
  review: StoredReviewBody | null;
  createdAt: Date;
}

function toStored(row: {
  id: string;
  incidentId: string;
  closeSeq: number;
  status: string;
  generatedBy: string;
  draft: unknown;
  review: unknown;
  createdAt: Date;
}): StoredLearningReview {
  const complete = row.status === 'complete';
  return {
    id: row.id,
    incidentId: row.incidentId,
    closeSeq: row.closeSeq,
    status: complete ? 'complete' : 'drafted',
    generatedBy: row.generatedBy === 'model' ? 'model' : 'fallback',
    draft: row.draft as ValidatedLearningDraft,
    review: complete ? (row.review as StoredReviewBody) : null,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class LearningReviewStore {
  constructor(private readonly prisma: PrismaService) {}

  async get(tenantId: string, incidentId: string, closeSeq: number): Promise<StoredLearningReview | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentLearningReview.findUnique({ where: { tenantId_incidentId_closeSeq: { tenantId, incidentId, closeSeq } } }),
    );
    return row ? toStored(row) : null;
  }

  /**
   * Every COMPLETE review of the tenant, ordered by incident and, within one
   * incident, newest close first (specs/20261002-second-brain-vault: the vault
   * renders one page per incident that has a review). A drafted row is a pass
   * still in flight and is not a review yet.
   */
  async listComplete(tenantId: string): Promise<StoredLearningReview[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentLearningReview.findMany({ where: { tenantId, status: 'complete' }, orderBy: [{ incidentId: 'asc' }, { closeSeq: 'desc' }] }),
    );
    return rows.map(toStored);
  }

  /**
   * Keep the validated draft for this close. When a row already exists (two
   * replicas, or a retry that lost a race), the EXISTING row is returned and
   * the caller continues from its draft, never from its own.
   */
  async saveDraft(
    tenantId: string,
    incidentId: string,
    closeSeq: number,
    generatedBy: 'model' | 'fallback',
    draft: ValidatedLearningDraft,
  ): Promise<StoredLearningReview> {
    try {
      const row = await withTenant(this.prisma, tenantId, (tx) =>
        tx.incidentLearningReview.create({
          data: { tenantId, incidentId, closeSeq, status: 'drafted', generatedBy, draft: draft as unknown as Prisma.InputJsonValue },
        }),
      );
      return toStored(row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await this.get(tenantId, incidentId, closeSeq);
        if (existing) return existing;
      }
      throw e;
    }
  }

  async complete(tenantId: string, id: string, review: StoredReviewBody): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentLearningReview.updateMany({
        where: { id, tenantId },
        data: { status: 'complete', review: review as unknown as Prisma.InputJsonValue },
      }),
    );
  }
}
