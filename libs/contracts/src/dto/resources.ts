// resources.ts — feature 20260921-112107 (contracts/resources-api.md): the
// organisation's page for one entity, read-only.
import { z } from 'zod';
import { EntityRefSchema } from '../entity';

export const IncidentRefSchema = z
  .object({
    id: z.string(),
    number: z.number().int().nonnegative(),
    displayId: z.string(),
    title: z.string(),
    status: z.string(),
    severity: z.string(),
    createdAt: z.string(),
  })
  .strict();
export type IncidentRef = z.infer<typeof IncidentRefSchema>;

export const ResourceWidgetRefSchema = z
  .object({ widgetId: z.string(), title: z.string(), type: z.string(), builtAt: z.string() })
  .strict();

export const ResourcePageViewSchema = z
  .object({
    entity: EntityRefSchema,
    key: z.string(),
    architecture: z
      .object({
        id: z.string(),
        elementType: z.string(),
        title: z.string(),
        summary: z.string().optional(),
        confidence: z.string(),
      })
      .strict()
      .nullable(),
    triggered: z.array(IncidentRefSchema),
    widgets: z.array(z.object({ incident: IncidentRefSchema, widgets: z.array(ResourceWidgetRefSchema) }).strict()),
    /** Distinct incidents per section, including those beyond the 50 shown. */
    totals: z.object({ triggered: z.number().int().nonnegative(), widgets: z.number().int().nonnegative() }).strict(),
  })
  .strict();
export type ResourcePageView = z.infer<typeof ResourcePageViewSchema>;

/** The most incidents a section lists; `totals` says how many exist. */
export const RESOURCE_PAGE_INCIDENT_CAP = 50;
