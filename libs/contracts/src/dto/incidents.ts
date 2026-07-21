import { z } from 'zod';
import { ActorTypeSchema } from '../events';

/** Create an incident (empty ordered timeline). */
export const IncidentSchema = z.object({
  id: z.string().uuid().optional(),
  createdAt: z.string().datetime().optional(),
});
export type Incident = z.infer<typeof IncidentSchema>;

/** Append an event (optimistic concurrency via expectedSeq; append-only, FR-018). */
export const AppendEventSchema = z.object({
  type: z.string(),
  /** Next expected seq for optimistic concurrency (FR-018). */
  expectedSeq: z.number().int(),
  payload: z.record(z.string(), z.unknown()),
});
export type AppendEvent = z.infer<typeof AppendEventSchema>;

export const TimelineEventSchema = z.object({
  id: z.string().uuid().optional(),
  incidentId: z.string().uuid().optional(),
  seq: z.number().int().optional(),
  type: z.string().optional(),
  actorType: ActorTypeSchema.optional(),
  actorId: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  occurredAt: z.string().datetime().optional(),
});
export type TimelineEvent = z.infer<typeof TimelineEventSchema>;

/** Projection of the event stream (current, or as-of throughSeq). */
export const IncidentStateSchema = z.object({
  incidentId: z.string().uuid().optional(),
  throughSeq: z.number().int().optional(),
  state: z.record(z.string(), z.unknown()).optional(),
});
export type IncidentState = z.infer<typeof IncidentStateSchema>;
