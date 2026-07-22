import { z } from 'zod';

/** A widget the agent (or a caller) asks the dashboard engine to produce (feature 003). */
export const WidgetIntentSchema = z.object({
  type: z.enum(['stat', 'chart', 'table', 'logView', 'timeline']),
  title: z.string().optional(),
  question: z.string(),
});
export type WidgetIntent = z.infer<typeof WidgetIntentSchema>;

/** Build (or extend) the per-incident dashboard: one or more widget intents. */
export const BuildDashboardSchema = z.object({
  widgets: z.array(WidgetIntentSchema).min(1),
});
export type BuildDashboard = z.infer<typeof BuildDashboardSchema>;
