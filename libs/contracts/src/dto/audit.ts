import { z } from 'zod';

/** Audit outcome (default-deny recorded, FR-023). */
export const AuditOutcomeSchema = z.enum(['allowed', 'denied']);
export type AuditOutcome = z.infer<typeof AuditOutcomeSchema>;

/** Immutable audit log entry (FR-030, FR-031). */
export const AuditLogEntrySchema = z.object({
  id: z.string().uuid().optional(),
  actorType: z.string().optional(),
  actorId: z.string().optional(),
  action: z.string().optional(),
  targetType: z.string().optional(),
  targetId: z.string().optional(),
  outcome: AuditOutcomeSchema.optional(),
  occurredAt: z.string().datetime().optional(),
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;
