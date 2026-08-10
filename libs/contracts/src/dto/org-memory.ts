import { z } from 'zod';

/** Feature 054 (Org Memory), Story 6 admin correction — contracts/admin-api.md. */
export const CorrectMemoryEntrySchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    summary: z.string().min(1).max(4000).optional(),
  })
  .strict();
export type CorrectMemoryEntry = z.infer<typeof CorrectMemoryEntrySchema>;
