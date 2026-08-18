import { z } from 'zod';

/** Feature 054 (Org Memory), Story 6 admin correction — contracts/admin-api.md. */
export const CorrectMemoryEntrySchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    summary: z.string().min(1).max(4000).optional(),
  })
  .strict();
export type CorrectMemoryEntry = z.infer<typeof CorrectMemoryEntrySchema>;

/** Grandbo epic (Story 3, manual contribution) —
 * contracts/grandbo-admin-api.md. Same bounds as `CorrectMemoryEntrySchema`
 * for title/summary; subjectType reuses 054's existing fixed enum. */
export const CreateMemoryEntrySchema = z
  .object({
    subjectType: z.enum(['service', 'dependency', 'alert_pattern', 'vendor', 'runbook', 'other']),
    subjectKey: z.string().min(1).max(200),
    title: z.string().min(1).max(200),
    summary: z.string().min(1).max(4000),
  })
  .strict();
export type CreateMemoryEntry = z.infer<typeof CreateMemoryEntrySchema>;
