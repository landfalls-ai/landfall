// heartbeats.ts — specs/066-tenant-heartbeats (epic #199, story #224). Shared zod schemas +
// inferred types for the heartbeat registration/ping feature, consumed by core-api (validation)
// and apps/web (typed API client) — mirrors maintenance-windows.ts's shape.
import { z } from 'zod';

/** FR-001/FR-012: name non-empty and bounded (mirrors IntegrationConfig.label's convention —
 * no DB-level length cap beyond a reasonable API-layer bound); interval/grace positive integers. */
export const HeartbeatCreateSchema = z.object({
  name: z.string().min(1).max(255),
  expectedIntervalSeconds: z.number().int().positive(),
  graceSeconds: z.number().int().min(0),
});
export type HeartbeatCreate = z.infer<typeof HeartbeatCreateSchema>;

/** Update: interval/grace only — `name` is immutable after creation (renaming is delete+recreate,
 * contracts/heartbeats.md). */
export const HeartbeatUpdateSchema = z.object({
  expectedIntervalSeconds: z.number().int().positive().optional(),
  graceSeconds: z.number().int().min(0).optional(),
});
export type HeartbeatUpdate = z.infer<typeof HeartbeatUpdateSchema>;

/** View: base fields + server-computed/audit fields. */
export interface HeartbeatView {
  id: string;
  name: string;
  expectedIntervalSeconds: number;
  graceSeconds: number;
  /** ISO timestamp, or `null` until the first successful ping (spec.md US1 Scenario 1). */
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}
