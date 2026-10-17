// follow-ups.ts: specs/20261017-120818-jira-follow-ups (contracts/http.md,
// data-model.md). The request bodies of the follow-up routes, the view the list
// route returns, and the push result. Every `followup.*` event type is
// server-only (`SERVER_ONLY_EVENT_TYPES` in ./incidents.ts): they are written
// only by FollowUpsService, never through the generic append route.
import { z } from 'zod';

export const FOLLOW_UP_EVENT_TYPE_NAMES = [
  'followup.created',
  'followup.updated',
  'followup.candidate.dismissed',
  'followup.linked',
  'followup.external_status',
  'followup.external_unavailable',
] as const;

export const FollowUpStatusSchema = z.enum(['open', 'in-progress', 'done', 'dropped']);
export type FollowUpStatusDto = z.infer<typeof FollowUpStatusSchema>;

/** The description bound; the server also strips control characters and trims. */
const Description = z.string().min(1).max(2000);

export const CreateFollowUpSchema = z
  .object({
    description: Description,
    ownerUserId: z.string().uuid().optional(),
    source: z
      .object({
        kind: z.enum(['manual', 'suggestion', 'improvement']),
        ref: z.string().min(1).max(200).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CreateFollowUp = z.infer<typeof CreateFollowUpSchema>;

export const UpdateFollowUpSchema = z
  .object({
    description: Description.optional(),
    /** `null` clears the owner. */
    ownerUserId: z.string().uuid().nullable().optional(),
    status: FollowUpStatusSchema.optional(),
  })
  .strict()
  .refine((v) => v.description !== undefined || v.ownerUserId !== undefined || v.status !== undefined, {
    message: 'at least one of description, ownerUserId or status is required',
  });
export type UpdateFollowUp = z.infer<typeof UpdateFollowUpSchema>;

export const FollowUpChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created') }),
  z.object({ kind: z.literal('description') }),
  z.object({ kind: z.literal('owner'), ownerName: z.string().optional() }),
  z.object({ kind: z.literal('status'), status: FollowUpStatusSchema }),
  z.object({ kind: z.literal('linked'), issueKey: z.string() }),
  z.object({ kind: z.literal('external-status'), statusName: z.string(), statusCategory: z.enum(['new', 'indeterminate', 'done']) }),
  z.object({ kind: z.literal('external-unavailable'), reason: z.enum(['not-found', 'forbidden', 'unauthorized']) }),
]);

export const FollowUpViewSchema = z.object({
  followUpId: z.string(),
  description: z.string(),
  ownerName: z.string().optional(),
  /** Whether the owner is still a member of the organization (spec edge case). */
  ownerIsMember: z.boolean().optional(),
  status: FollowUpStatusSchema,
  source: z.object({ kind: z.enum(['manual', 'suggestion', 'improvement']), ref: z.string().optional() }),
  createdAt: z.string().optional(),
  createdBy: z.string(),
  link: z.object({ system: z.literal('jira'), issueKey: z.string(), issueUrl: z.string(), linkedBy: z.string() }).optional(),
  external: z
    .object({
      statusName: z.string().optional(),
      statusCategory: z.enum(['new', 'indeterminate', 'done']).optional(),
      checkedAt: z.string(),
      unavailable: z.enum(['not-found', 'forbidden', 'unauthorized']).optional(),
    })
    .optional(),
  /** An unfinished or failed push (review finding 11: reported, never resolved, by a read). */
  push: z.object({ state: z.enum(['in-progress', 'failed']), reason: z.string().optional() }).optional(),
  history: z.array(
    z.object({ seq: z.number(), at: z.string().optional(), by: z.string(), change: FollowUpChangeSchema }),
  ),
});
export type FollowUpViewDto = z.infer<typeof FollowUpViewSchema>;

export const FollowUpCandidateSchema = z.object({
  candidateKey: z.string(),
  text: z.string(),
  source: z.object({ kind: z.enum(['suggestion', 'improvement']), ref: z.string() }),
});
export type FollowUpCandidateDto = z.infer<typeof FollowUpCandidateSchema>;

export const FollowUpPushBlockedReasonSchema = z.enum(['not-connected', 'write-disabled', 'practice-room']);
export type FollowUpPushBlockedReason = z.infer<typeof FollowUpPushBlockedReasonSchema>;

export const FollowUpListSchema = z.object({
  followUps: z.array(FollowUpViewSchema),
  candidates: z.array(FollowUpCandidateSchema),
  jira: z.object({ connected: z.boolean(), writeEnabled: z.boolean(), projectKey: z.string().optional() }),
  pushAllowed: z.boolean(),
  pushBlockedReason: FollowUpPushBlockedReasonSchema.optional(),
});
export type FollowUpList = z.infer<typeof FollowUpListSchema>;

export const FollowUpPushResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('linked'), issueKey: z.string(), issueUrl: z.string() }),
  z.object({ status: z.literal('in-progress') }),
]);
export type FollowUpPushResult = z.infer<typeof FollowUpPushResultSchema>;

/** The error bodies of the push route (409 and 502). */
export const FollowUpPushErrorSchema = z.object({
  reason: z.string(),
});

/** One open follow-up of a related past incident (`related.suggested`, research R7). */
export const RelatedOpenFollowUpSchema = z.object({
  description: z.string(),
  ownerName: z.string().optional(),
  status: z.enum(['open', 'in-progress']),
  issueKey: z.string().optional(),
  issueUrl: z.string().optional(),
});
export type RelatedOpenFollowUp = z.infer<typeof RelatedOpenFollowUpSchema>;
