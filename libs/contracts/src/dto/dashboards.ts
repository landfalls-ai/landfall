import { z } from 'zod';
import { WIDGET_TYPES } from '@landfall/widget-catalog';

/** A widget the agent (or a caller) asks the dashboard engine to produce (feature 003).
 * Feature 20260904-130050: the type list comes from the widget catalog. */
export const WidgetIntentSchema = z.object({
  type: z.enum(WIDGET_TYPES),
  title: z.string().optional(),
  question: z.string(),
});
export type WidgetIntent = z.infer<typeof WidgetIntentSchema>;

/** Build (or extend) the per-incident dashboard: one or more widget intents. */
export const BuildDashboardSchema = z.object({
  widgets: z.array(WidgetIntentSchema).min(1),
});
export type BuildDashboard = z.infer<typeof BuildDashboardSchema>;

/** Feature 20260904-130050: a bounded time window (data-model.md TimeWindow). */
export const TimeWindowSchema = z.union([
  z.object({ lookback: z.string().min(2).max(8) }).strict(),
  z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) }).strict(),
]);
export type TimeWindowDto = z.infer<typeof TimeWindowSchema>;

export const MAX_BATCH_WIDGETS = 40;

/** The batched widget-data request (contracts/widget-data-api.md). */
export const WidgetsDataSchema = z
  .object({
    widgetIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_BATCH_WIDGETS),
    window: TimeWindowSchema.optional(),
    /**
     * Per-widget window overrides (specs/20260921-102919-widget-brush-zoom, research R3,
     * contracts/widget-data-windows.md). Every key MUST appear in `widgetIds` (the service
     * rejects a stray key with a 400 naming it); each value is parsed with the same rules as
     * `window`. A widget without an entry is rendered for `window` (or the incident window).
     */
    windows: z.record(z.string().min(1).max(200), TimeWindowSchema).optional(),
  })
  .strict();
export type WidgetsDataBody = z.infer<typeof WidgetsDataSchema>;
