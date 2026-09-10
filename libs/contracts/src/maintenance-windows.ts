// maintenance-windows.ts — specs/20260910-222116-maintenance-suppression-windows (epic #201,
// story #230). Shared zod schemas + inferred types for the maintenance/suppression-windows
// feature, consumed by core-api (validation) and apps/web (typed API client).
//
// S1 (senior design review): the original draft used `z.discriminatedUnion(...)` with a
// `.refine()`'d member and `.and(...)` chains, which does not compile under this repo's pinned
// zod@^3.23.0 (`.partial().extend()` has no meaning on a `ZodIntersection`, and Zod 3's
// `discriminatedUnion` requires plain `ZodObject` members, not a `ZodEffects`-wrapped one). The
// fix: one flat `z.object`, every conditionally-required field `.optional()`, with every
// cross-field rule (FR-003/FR-011) enforced by a single `.superRefine()`.
import { z } from 'zod';

/** One flat object — every field that is only required for ONE `recurrenceKind` is `.optional()`
 * here and enforced by `superRefineWindow` below instead of by per-branch shape. */
export const MaintenanceWindowBaseSchema = z.object({
  name: z.string().min(1).max(255),
  scopeSource: z.string().min(1).optional(),
  scopeServiceId: z.string().min(1).optional(),
  recurrenceKind: z.enum(['one_off', 'recurring']),
  oneOffStartAt: z.string().datetime().optional(),
  oneOffEndAt: z.string().datetime().optional(),
  recurringDaysOfWeekUtc: z.array(z.number().int().min(0).max(6)).optional(),
  recurringStartMinuteUtc: z.number().int().min(0).max(1439).optional(),
  recurringDurationMinutes: z.number().int().min(1).max(1440).optional(),
});

export type MaintenanceWindowBase = z.infer<typeof MaintenanceWindowBaseSchema>;

/**
 * FR-003/FR-011's kind-dependent validation rules, all in one place so a create and an
 * (already-merged) update validate identically (`MaintenanceWindowsService.update()` re-runs this
 * against the merged object, not just the raw patch).
 */
export function superRefineWindow(v: MaintenanceWindowBase, ctx: z.RefinementCtx): void {
  // FR-003: a window must scope to at least one dimension — "a filter narrows, never
  // blanket-silences everything."
  if (v.scopeSource === undefined && v.scopeServiceId === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A window must scope to at least a source or a service/entity identifier',
      path: ['scopeSource'],
    });
  }

  if (v.recurrenceKind === 'one_off') {
    if (v.oneOffStartAt === undefined || v.oneOffEndAt === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'oneOffStartAt and oneOffEndAt are required for a one-off window',
        path: ['oneOffStartAt'],
      });
    } else if (new Date(v.oneOffEndAt) <= new Date(v.oneOffStartAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'oneOffEndAt must be after oneOffStartAt',
        path: ['oneOffEndAt'],
      });
    }
    if (
      v.recurringDaysOfWeekUtc !== undefined ||
      v.recurringStartMinuteUtc !== undefined ||
      v.recurringDurationMinutes !== undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'recurring* fields must not be set for a one_off window',
        path: ['recurrenceKind'],
      });
    }
  } else {
    if (
      !v.recurringDaysOfWeekUtc ||
      v.recurringDaysOfWeekUtc.length === 0 ||
      v.recurringStartMinuteUtc === undefined ||
      v.recurringDurationMinutes === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'recurringDaysOfWeekUtc (non-empty), recurringStartMinuteUtc and recurringDurationMinutes are required for a recurring window',
        path: ['recurringDaysOfWeekUtc'],
      });
    }
    if (v.oneOffStartAt !== undefined || v.oneOffEndAt !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'oneOff* fields must not be set for a recurring window',
        path: ['recurrenceKind'],
      });
    }
  }
}

export const MaintenanceWindowCreateSchema = MaintenanceWindowBaseSchema.superRefine(superRefineWindow);
export type MaintenanceWindowCreate = z.infer<typeof MaintenanceWindowCreateSchema>;

/** Update: every base field optional, PLUS `enabled`. The controller validates the raw patch
 * shape with this schema for basic type-safety; `MaintenanceWindowsService.update()` re-runs
 * `superRefineWindow` against the MERGED (existing ∪ patch) object, since a patch that only
 * changes `name` must still validate against whatever recurrence/scope the window already has. */
export const MaintenanceWindowUpdateSchema = MaintenanceWindowBaseSchema.partial().extend({
  enabled: z.boolean().optional(),
});
export type MaintenanceWindowUpdate = z.infer<typeof MaintenanceWindowUpdateSchema>;

/** View: base fields + server-computed/audit fields. */
export type MaintenanceWindowView = MaintenanceWindowCreate & {
  id: string;
  enabled: boolean;
  /** Computed server-side via `isWindowActiveAt(window, now)` at response time (US1 AC3). */
  active: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
};

/** `GET /o/:slug/maintenance-windows/active` — minimal shape for the dashboard banner. */
export interface ActiveWindowSummary {
  id: string;
  name: string;
  scopeSource?: string;
  scopeServiceId?: string;
}

export interface ActiveWindowsResponse {
  windows: ActiveWindowSummary[];
}

/** `GET /o/:slug/maintenance-windows/suppressed` (admin-gated, S3) — one row of suppression
 * history. */
export interface SuppressedTriggerView {
  id: string;
  matchedWindowIds: string[];
  source: string;
  entityKind: string;
  entityId: string;
  rawSummary: string;
  occurredAt: string;
  createdAt: string;
}

export interface SuppressedTriggersPage {
  items: SuppressedTriggerView[];
  nextCursor: string | null;
}
