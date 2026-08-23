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
  /** Feature 20260823-105523 (SC-002): surfaced so a reviewer can see the
   * blended human+agent identity, incident, resource and action a proxied
   * call's `actorId` alone doesn't carry. Was silently dropped by the query
   * projection before this feature — every field it holds already existed
   * on the underlying `AuditLogEntry` row. */
  metadata: z.record(z.unknown()).optional(),
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;
