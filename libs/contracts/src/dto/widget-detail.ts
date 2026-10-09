// widget-detail.ts — specs/20260921-092354-widget-menu-info-view
// (contracts/widget-detail-api.md, data-model.md §1). The read projection
// `GET /o/:slug/incidents/:incidentId/widgets/:widgetId/detail` returns: one
// widget's build record folded from its `agent.widget.*` timeline events. Never
// carries `data` (the batched widgets/data endpoint owns it) and never a
// `sourceSeqs` (the build service records none; the client has it on the VM).
import { z } from 'zod';
import { WIDGET_TYPES } from '@landfall/widget-catalog';
import { TimeWindowSchema } from './dashboards';
import { EntityRefSchema } from '../entity';

/** The path-param shape the detail route accepts; anything else is a 400. */
export const WIDGET_ID_PARAM = /^[A-Za-z0-9_.:-]{1,128}$/;

export const WIDGET_EXECUTOR_KINDS = ['inprocess', 'sandbox-worker', 'memory'] as const;
export type WidgetExecutorKind = (typeof WIDGET_EXECUTOR_KINDS)[number];

/** What the agent asked for, as signed into `agent.widget.validated.build.scope`. */
export const WidgetDetailQuerySchema = z
  .object({
    source: z.string(),
    operation: z.string(),
    resource: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
    connection: z.string().optional(),
    account: z.string().optional(),
    window: TimeWindowSchema.optional(),
    groupBy: z.string().optional(),
  })
  .strict();

export const WidgetDetailSchema = z
  .object({
    widgetId: z.string().regex(WIDGET_ID_PARAM),
    type: z.enum(WIDGET_TYPES),
    title: z.string(),
    rationale: z.string().optional(),
    query: WidgetDetailQuerySchema.optional(),
    window: TimeWindowSchema.optional(),
    moduleId: z.string().optional(),
    sha256: z.string().optional(),
    executor: z.object({ kind: z.enum(WIDGET_EXECUTOR_KINDS) }).strict(),
    seqs: z
      .object({
        requested: z.number().int().nonnegative().optional(),
        validated: z.number().int().nonnegative().optional(),
        executed: z.number().int().nonnegative().optional(),
        failed: z.number().int().nonnegative().optional(),
      })
      .strict(),
    requestedAt: z.string().optional(),
    validatedAt: z.string().optional(),
    executedAt: z.string().optional(),
    firstRender: z
      .object({
        status: z.enum(['rendered', 'no-data', 'failed']),
        fetchedAt: z.string(),
        window: z.object({ from: z.string(), to: z.string() }).strict().optional(),
        provenance: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .optional(),
    failure: z.object({ stage: z.string(), error: z.string() }).strict().optional(),
    /** 20260921-112107: the entity the read was about, derived at build (research R2). */
    entity: EntityRefSchema.optional(),
  })
  .strict();

export type WidgetDetail = z.infer<typeof WidgetDetailSchema>;
export type WidgetDetailQuery = z.infer<typeof WidgetDetailQuerySchema>;
