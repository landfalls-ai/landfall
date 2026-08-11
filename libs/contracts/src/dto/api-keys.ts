// api-keys.ts — feature 103. contracts/api-keys.md.
import { z } from 'zod';

export const CreateApiKeySchema = z.object({
  /** Human-chosen label, e.g. "ci-nightly-report". Not unique. */
  name: z.string().trim().min(1).max(100),
  orgSlug: z.string().min(1).max(63),
});
export type CreateApiKey = z.infer<typeof CreateApiKeySchema>;

export const ApiKeySummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Last 4 characters only — never enough to reconstruct the key (FR-003/FR-004). */
  lastFour: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type ApiKeySummary = z.infer<typeof ApiKeySummarySchema>;

/** The ONLY response shape that ever carries the full key value (FR-003). */
export const CreatedApiKeySchema = ApiKeySummarySchema.extend({
  key: z.string(),
});
export type CreatedApiKey = z.infer<typeof CreatedApiKeySchema>;
